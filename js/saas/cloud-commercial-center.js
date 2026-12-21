/* SAMBRIX 2: authoritative commercial ledger and verified subscription changes. */
import {auth,firestore,onAuthStateChanged} from "../firebase/firebase-core.js";
import {doc,collection,getDocFromServer,getDocsFromServer,query,where,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {cents,validDay,todayLocal,renewalDate,paymentAmount,commercialState,billingPolicy,daysToDue,eligibleForCollectionHold,monthlyLedger} from "./commercial-core.js?v=2.0.6";
import {customerReceipt,customerTerms,planName,PAYMENT_METHODS} from "./subscription-core.js?v=1";
import {receiptCard,receiptActions} from "./subscription-receipt.js?v=3";
const termsRef=()=>doc(firestore,"platform","subscription_terms");
let customerSettings=null;
const admin=()=>!!auth.currentUser&&window.SaaS?.session?.role==="superadmin";
const uid=()=>auth.currentUser?.uid||"";
const catalog=()=>doc(firestore,"platform","business_catalog");
const policyRef=()=>doc(firestore,"platform","commercial_policy");
const contactRef=id=>doc(firestore,"platform","commercial_contact_"+id);
let policy=billingPolicy(),policyVerified=false,contacts=new Map();
const companyRef=id=>doc(firestore,"businesses",id);
const METHODS=PAYMENT_METHODS;
const enabledMethods=()=>customerTerms([],policy,customerSettings||{}).methods;
const $=id=>document.getElementById(id);
const el=(tag,text="",cls="")=>{const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x;};
const button=(label,fn,cls="secondary")=>{const x=el("button",label,"btn "+cls);x.type="button";x.addEventListener("click",fn);return x;};
const input=(type,value="",max=120)=>{const x=el("input");x.type=type;x.value=value;x.maxLength=max;return x;};
const select=(values,value="")=>{const x=el("select");for(const [v,label] of values)x.append(new Option(label,v));x.value=value||values[0]?.[0]||"";return x;};
const field=(label,x)=>{const n=el("label","","cloud-field");n.append(el("span",label),x);return n;};
const money=c=>new Intl.NumberFormat("es",{style:"currency",currency:"USD"}).format(c/100);
const toast=s=>window.App?.toast?.(window.SambrixLanguage?.t(s)||s);
let root,planRoot,dialog,body,rows=[],plans=[],selected="",version=0,loading=false,actionBusy=false,filter,search,status,table,plansList,ledger;
const commercialPages=new Set(["billingOperationsCenter","saasSubscriptions","billingCenter","renewalAlertsCenter","invoicesCenter","accountStatementsCenter","discountsCenter"]);
const normalize=s=>String(s||"").normalize("NFKC").trim().toUpperCase().replace(/\s+/g," ");
function scoped(actor,g){return admin()&&uid()===actor&&version===g;}
function assertSession(actor){if(!admin()||uid()!==actor)throw Error("La sesión cambió. Vuelve a entrar.");}
function announce(s,bad=false){status.textContent=s;status.classList.toggle("error",bad);}
function validCatalog(s){if(!s.exists())throw Error("El catálogo comercial todavía no está inicializado.");const d=s.data();if(!Array.isArray(d.plans)||!Array.isArray(d.businesses))throw Error("Catálogo comercial inválido.");return d;}
function mergedBusiness(d,actual,id){
  const listed=d.businesses.find(b=>b.id===id);
  if(!listed||!actual.exists())throw Error("La empresa no está verificada en Firebase.");
  const data=actual.data();
  if(data.id&&data.id!==id)throw Error("Identidad de empresa inválida.");
  // Older company documents omitted nextPayment; catalog is only a fallback before the first managed change.
  return {...listed,...data,id,planId:data.commercialManaged===true?data.planId:(data.planId||listed.planId),nextPayment:data.commercialManaged===true?(data.nextPayment||""):(data.nextPayment||listed.nextPayment||"")};
}
function patchCatalog(d,id,patch){return d.businesses.map(b=>b.id===id?{...b,...patch}:b);}
function auditRecord(action,id,actor,reason){return {action,businessId:id,actorUid:actor,reason,createdAt:serverTimestamp()};}
async function hash(text){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));return Array.from(new Uint8Array(d),b=>b.toString(16).padStart(2,"0")).join("");}
async function run(btn,fn){if(actionBusy||!admin())return;actionBusy=true;if(btn)btn.disabled=true;try{await fn();}catch(e){console.warn("[SAMBRIX commercial]",e);toast(e?.code==="permission-denied"?"Firebase no autorizó el cambio. Revisa las reglas.":String(e.message||"No se pudo completar."));}finally{actionBusy=false;if(btn)btn.disabled=false;}}
function showDialog(title){body.replaceChildren(el("h2",title),button("Cerrar",()=>{if(!actionBusy)dialog.close();}));if(!dialog.open)dialog.showModal();}
function currentPlan(id){return plans.find(p=>p.id===id);}
const cancelled=b=>String(b?.status||"").toLowerCase()==="cancelada";
const accountState=(b,today)=>cancelled(b)?"Cancelada":commercialState(b,today,policy);
function dueWithinFive(b,today){if(cancelled(b))return false;const d=daysToDue(b.nextPayment,today);return d!==null&&d>=0&&d<=5&&commercialState(b,today,policy)!=="Bloqueada";}
function renderFinancialSummary(today){
 const target=$("commercialFinancialSummary");if(!target)return;target.replaceChildren();
 let projected=0,pending=0,active=0,trial=0,blocked=0,unknown=0,cancellations=0;
 for(const b of rows){if(cancelled(b)){cancellations++;continue;}const state=commercialState(b,today,policy),status=String(b.status||"").toLowerCase();if(state==="Bloqueada"){blocked++;continue;}if(status==="prueba"){trial++;continue;}if(!["activo","vencido"].includes(status)){unknown++;continue;}active++;const p=currentPlan(b.planId),d=daysToDue(b.nextPayment,today);try{if(!p)throw Error("Plan pendiente");const amount=cents(p.price);projected+=amount;if(d!==null&&d<=0)pending+=amount;if(d===null)unknown++;}catch{unknown++;}}
 for(const [label,value] of [["Mensualidad recurrente estimada",money(projected)],["Pendiente estimado al día de hoy",money(pending)],["Empresas activas / vencidas",String(active)],["En prueba",String(trial)],["Bloqueadas",String(blocked)],["Canceladas",String(cancellations)],["Registros por revisar",String(unknown)]]){const box=el("div","","cloud-value");box.append(el("span",label),el("strong",value));target.append(box);}
}
function render(){
  if(!admin()||!table)return;table.replaceChildren();
  const q=normalize(search.value),today=todayLocal();
  const shown=rows.filter(b=>(!q||normalize([b.name,b.owner,b.ownerEmail,b.id].join(" ")).includes(q))&&(!filter.value||(filter.value==="next-five"?dueWithinFive(b,today):accountState(b,today)===filter.value))).sort((a,b)=>(daysToDue(a.nextPayment,today)??Infinity)-(daysToDue(b.nextPayment,today)??Infinity));
  renderFinancialSummary(today);const cards=$("commercialCounts");cards.replaceChildren();
  for(const [label,count] of [["Al día",rows.filter(b=>commercialState(b,today,policy)==="Al día").length],["Por vencer",rows.filter(b=>commercialState(b,today,policy)==="Por vencer").length],["En gracia",rows.filter(b=>commercialState(b,today,policy)==="En gracia").length],["Vencidas",rows.filter(b=>commercialState(b,today,policy)==="Vencida").length],["Bloqueadas",rows.filter(b=>accountState(b,today)==="Bloqueada").length],["Canceladas",rows.filter(cancelled).length]]){const box=el("div","","cloud-value");box.append(el("span",label),el("strong",String(count)));cards.append(box);}
  const urgent=button("Vencen en 0–5 días · "+rows.filter(b=>dueWithinFive(b,today)).length,()=>{filter.value="next-five";search.value="";render();},"primary");urgent.setAttribute("aria-pressed",String(filter.value==="next-five"));cards.append(urgent);
  for(const b of shown){const card=el("article","","cloud-ticket"),h=el("div","","cloud-ticket-head");const companyName=el("strong",b.name||b.id);companyName.dataset.noTranslate="";h.append(companyName,el("span",accountState(b,today),"cloud-status"));const p=currentPlan(b.planId);card.append(h,el("p",(p?planName(p):"Sin plan")+" · "+(p?money(cents(p.price))+"/mes":"Precio pendiente")+" · Vence: "+(b.nextPayment||"Sin fecha")));
    const days=daysToDue(b.nextPayment,today),contact=contacts.get(b.id);if(days!==null)card.append(el("small",days<0?Math.abs(days)+" días desde vencimiento":days===0?"Vence hoy":"Vence en "+days+" días"));if(contact?.dueDate===b.nextPayment)card.append(el("small","Seguimiento: "+contact.method+" · "+(contact.contactedAt?.toDate?.().toLocaleString("es")||"Registrado")));
    const a=el("div","","cloud-actions");a.append(button("Historial / comprobantes",()=>history(b.id)),button("Historial administrativo",()=>companyTimeline(b.id)));if(cancelled(b)){a.append(button("Registrar renovación para recuperar",()=>paymentForm(b.id)),button("Recuperar empresa",()=>cancellationForm(b.id,true)));card.append(a);table.append(card);continue;}a.prepend(button("Registrar cobro",()=>paymentForm(b.id),"primary"),button("Cambiar plan",()=>planForm(b.id)),button("Cambiar vencimiento",()=>dueDateForm(b.id)));if(!b.accessSuspended&&!b.commercialHold&&["activo","prueba","vencido"].includes(String(b.status).toLowerCase()))a.append(button("Cancelar suscripción",()=>cancellationForm(b.id,false)));if(days!==null&&days<=policy.firstAlertDays)a.append(button("Recordatorio / seguimiento",()=>reminderForm(b.id)));if(policyVerified&&(eligibleForCollectionHold(b,today,policy)||b.commercialHold===true&&b.accessSuspended===true))a.append(button(b.commercialHold===true?"Revisar reactivación":"Suspender por impago",()=>holdForm(b.id)));card.append(a);table.append(card);}
  if(!shown.length)table.append(el("p","Sin empresas para este filtro."));
  plansList.replaceChildren();
  for(const p of plans){const row=el("div","","cloud-company-row"),copy=el("div");copy.append(el("strong",planName(p)),el("small",money(cents(p.price))+"/mes · "+(p.active===false?"Inactivo":"Disponible")));row.append(copy,button("Editar mensualidad",()=>priceForm(p.id)));plansList.append(row);}
}
async function refresh(){
  if(!admin()||loading)return;loading=true;const actor=uid(),g=++version;rows=[];plans=[];table.replaceChildren();plansList.replaceChildren();$("commercialCounts").replaceChildren();$("commercialFinancialSummary").replaceChildren();$("commercialRealIncome").textContent="Ingresos registrados: consultando…";announce("Consultando catálogo y empresas en Firebase…");
  try{
    const d=validCatalog(await getDocFromServer(catalog()));
    const result=await Promise.allSettled(d.businesses.filter(b=>b.id&&b.id!==window.SaaS?.portal?._demoBusinessId).map(async b=>mergedBusiness(d,await getDocFromServer(companyRef(b.id)),b.id)));
    if(!scoped(actor,g))return;
    plans=d.plans;rows=result.filter(r=>r.status==="fulfilled").map(r=>r.value);
    policyVerified=false;contacts=new Map();const [pol,terms,...follow]=await Promise.allSettled([getDocFromServer(policyRef()),getDocFromServer(termsRef()),...rows.map(b=>getDocFromServer(contactRef(b.id)))]);if(!scoped(actor,g))return;
    if(pol.status==="fulfilled"){policy=billingPolicy(pol.value.data());policyVerified=true;}else policy=billingPolicy();customerSettings=terms.status==="fulfilled"&&terms.value.exists()?terms.value.data():null;
    follow.forEach((r,i)=>{if(r.status==="fulfilled"&&r.value.exists())contacts.set(rows[i].id,r.value.data());});render();
    const failures=result.filter(r=>r.status==="rejected").length;const m=todayLocal().slice(0,7);try{const payments=await getDocsFromServer(query(collection(firestore,"commercial_payments"),where("paidAt",">=",m+"-01"),where("paidAt","<=",m+"-31")));if(scoped(actor,g)){const total=monthlyLedger(payments.docs.map(x=>x.data()),m);$("commercialRealIncome").textContent="Ingresos registrados · "+m+": "+money(total.totalCents)+" · "+total.count+" pago(s)";}}catch{if(scoped(actor,g))$("commercialRealIncome").textContent="Ingresos registrados: no se pudieron verificar.";}if(!scoped(actor,g))return;announce(failures?failures+" empresas sin verificar. No se permite cobrarles hasta corregir su registro.":policyVerified?"Datos comerciales verificados en Firebase.":"No se verificó la política de cobro. Suspensiones deshabilitadas.");
  }catch(e){if(scoped(actor,g))announce(String(e.message||"No se pudo consultar Firebase."),true);}finally{loading=false;}
}
async function paymentForm(id){
  if(!admin())return;const b=rows.find(x=>x.id===id),p=currentPlan(b?.planId);if(!b||!p){toast("Primero verifica empresa y plan.");return;}if(cents(p.price)<=0){toast("Este plan no tiene una mensualidad cobrable.");return;}
  const actor=uid();showDialog("Registrar mensualidad · "+b.name);
  const months=select(Array.from({length:12},(_,i)=>[String(i+1),String(i+1)+" mes(es)"]),"1"),paid=input("date",todayLocal()),method=select(enabledMethods().map(x=>[x,x])),ref=input("text","",120),note=input("text","",500),amount=el("strong"),due=el("p");
  ref.placeholder="Referencia única o número de recibo";
  const preview=()=>{try{amount.textContent=money(paymentAmount(p.price,Number(months.value)));due.textContent="Nuevo vencimiento estimado: "+renewalDate(b.nextPayment,todayLocal(),Number(months.value));}catch(e){due.textContent=e.message;}};
  months.addEventListener("change",preview);preview();body.append(field("Período pagado",months),field("Fecha real del pago",paid),field("Método",method),field("Referencia",ref),field("Observación",note),amount,due,el("p","Registra únicamente pagos que ya comprobaste. No realiza un cargo bancario."));
  const save=button("Confirmar pago recibido",()=>run(save,async()=>{
    assertSession(actor);const today=todayLocal(),period=Number(months.value),paymentDate=paid.value,methodValue=method.value,reference=normalize(ref.value),notes=note.value.trim();
    if(!validDay(paymentDate)||paymentDate>today||reference.length<3||reference.length>120||!METHODS.includes(methodValue)||notes.length>500)throw Error("Revisa fecha, método y referencia.");
    const expected=paymentAmount(p.price,period);
    if(!confirm(window.SambrixLanguage?.t("¿Confirmar recepción de "+money(expected)+" para "+b.name+"?")||("¿Confirmar recepción de "+money(expected)+" para "+b.name+"?")))return;
    const paymentId=await hash(methodValue+"\n"+reference),receipt=doc(firestore,"commercial_payments",paymentId),event=doc(collection(firestore,"commercial_events"));
    let result;
    await runTransaction(firestore,async tx=>{
      assertSession(actor);const [cs,bs,prior,ts]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id)),tx.get(receipt),tx.get(termsRef())]);const data=validCatalog(cs),current=mergedBusiness(data,bs,id);
      if(prior.exists()){const v=prior.data();if(v.businessId===id&&v.amountCents===expected&&v.months===period&&v.method===methodValue&&v.reference===reference&&v.paidAt===paymentDate){result={existing:true,next:v.nextDue};return;}throw Error("Esta referencia ya fue registrada. Revisa el historial.");}
      if(!customerTerms([],policy,ts.data()||{}).methods.includes(methodValue))throw Error("El método de pago ya no está habilitado.");
      if(cancelled(current)!==cancelled(b)||current.planId!==p.id||current.nextPayment!==b.nextPayment)throw Error("El plan o vencimiento cambió. Actualiza y vuelve a revisar.");
      const active=data.plans.find(x=>x.id===current.planId);if(!active||paymentAmount(active.price,period)!==expected)throw Error("La mensualidad cambió. Actualiza antes de cobrar.");
      const next=renewalDate(current.nextPayment,today,period),patch={planId:current.planId,nextPayment:next,commercialManaged:true};
      if(!cancelled(current)&&(!current.accessSuspended||current.commercialHold===true)&&/^(prueba|vencido)$/i.test(current.status||""))patch.status="Activo";
      tx.update(companyRef(id),{...patch,commercialUpdatedAt:serverTimestamp()});
      tx.update(catalog(),{businesses:patchCatalog(data,id,patch),updatedAt:serverTimestamp()});
      tx.set(receipt,{businessId:id,businessName:String(current.name||id).slice(0,180),planId:p.id,planName:planName(active).slice(0,180),amountCents:expected,currency:"USD",months:period,paidAt:paymentDate,previousDue:current.nextPayment||"",nextDue:next,method:methodValue,reference,note:notes,createdBy:actor,createdAt:serverTimestamp()});
      tx.set(event,auditRecord("PAYMENT",id,actor,"Pago "+paymentId));result={existing:false,next};
    });
    if(!admin()||uid()!==actor)return;let shared=false;try{await publishReceipt(id,paymentId,actor);shared=true;}catch(e){console.warn("Comprobante para propietario pendiente",e);}if(!admin()||uid()!==actor)return;await refresh();if(!admin()||uid()!==actor)return;dialog.close();toast((result.existing?"Ese pago ya estaba registrado. No se duplicó.":"Pago registrado. Vence: "+result.next)+(shared?"":" · Comprobante del propietario pendiente de publicación."));
  }),"primary");body.append(save);
}
function dueDateForm(id){
 const b=rows.find(x=>x.id===id);if(!admin()||!b||cancelled(b))return;
 const actor=uid();showDialog("Cambiar vencimiento · "+b.name);
 const date=input("date",validDay(b.nextPayment)?b.nextPayment:todayLocal()),reason=input("text","Prueba de aviso de renovación",400);
 const preset=button("Vence en 5 días",()=>{const d=new Date(todayLocal()+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+5);date.value=d.toISOString().slice(0,10);});
 body.append(el("p","Fecha actual: "+(b.nextPayment||"Sin fecha")),field("Nueva fecha de vencimiento",date),preset,field("Motivo obligatorio",reason),el("p","Ajuste administrativo. No registra ingresos, no genera comprobantes y no modifica el plan ni desbloquea el acceso. Utiliza únicamente empresas ficticias para pruebas."));
 const save=button("Guardar vencimiento",()=>run(save,async()=>{
  assertSession(actor);const next=date.value,why=reason.value.trim();
  if(!validDay(next)||next===b.nextPayment||why.length<3||why.length>400)throw Error("Selecciona una fecha diferente y escribe el motivo.");
  if(!confirm(window.SambrixLanguage?.t("¿Cambiar vencimiento de "+b.name+" a "+next+" sin registrar un pago?")||("¿Cambiar vencimiento de "+b.name+" a "+next+" sin registrar un pago?")))return;
  const audit=doc(collection(firestore,"support_access_events"));
  await runTransaction(firestore,async tx=>{
   assertSession(actor);const [cs,bs]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id))]),data=validCatalog(cs),current=mergedBusiness(data,bs,id);
   if(cancelled(current)||current.nextPayment!==b.nextPayment||current.planId!==b.planId||current.status!==b.status)throw Error("La empresa cambió. Actualiza primero.");
   const patch={nextPayment:next,planId:current.planId,commercialManaged:true};
   tx.update(companyRef(id),{...patch,commercialUpdatedAt:serverTimestamp()});
   tx.update(catalog(),{businesses:patchCatalog(data,id,patch),updatedAt:serverTimestamp()});
   tx.set(audit,{businessId:id,action:"CONSULT",reason:"Ajuste de vencimiento: "+(current.nextPayment||"Sin fecha")+" → "+next+" · "+why,caseId:"",actorUid:actor,createdAt:serverTimestamp()});
  });
  if(admin()&&uid()===actor){dialog.close();toast("Vencimiento actualizado sin registrar pago.");await refresh();}
 }),"primary");body.append(save);
}
function planForm(id){
  const b=rows.find(x=>x.id===id);if(!admin()||!b||cancelled(b))return;const actor=uid();showDialog("Cambiar plan · "+b.name);
  const p=select(plans.filter(x=>x.active!==false).map(x=>[x.id,planName(x)+" · "+money(cents(x.price))+"/mes"]),b.planId);
  const reason=input("text","",500);body.append(field("Nuevo plan",p),field("Motivo",reason),el("p","No genera cobros, no modifica la fecha de vencimiento ni retira bloqueos administrativos."));
  const save=button("Guardar plan",()=>run(save,async()=>{
    assertSession(actor);const why=reason.value.trim(),target=p.value;if(why.length<3||target===b.planId)throw Error("Selecciona otro plan y escribe un motivo.");
    if(!confirm(window.SambrixLanguage?.t("¿Cambiar el plan de "+b.name+"?")||("¿Cambiar el plan de "+b.name+"?")))return;
    const event=doc(collection(firestore,"commercial_events"));
    await runTransaction(firestore,async tx=>{
      assertSession(actor);const [cs,bs]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id))]),data=validCatalog(cs),current=mergedBusiness(data,bs,id);
      if(cancelled(current)||current.planId!==b.planId||current.nextPayment!==b.nextPayment)throw Error("La cuenta cambió. Actualiza primero.");
      if(!data.plans.some(x=>x.id===target&&x.active!==false))throw Error("Plan no disponible.");
      const patch={planId:target,nextPayment:current.nextPayment||"",commercialManaged:true};
      tx.update(companyRef(id),{...patch,commercialUpdatedAt:serverTimestamp()});tx.update(catalog(),{businesses:patchCatalog(data,id,patch),updatedAt:serverTimestamp()});
      tx.set(event,auditRecord("PLAN_CHANGE",id,actor,b.planId+" → "+target+" · "+why));
    });
    if(uid()===actor){dialog.close();toast("Plan actualizado en Firebase.");await refresh();}
  }),"primary");body.append(save);
}
function priceForm(id){
  const p=currentPlan(id);if(!admin()||!p)return;const actor=uid();showDialog("Mensualidad · "+planName(p));
  const price=input("text",String(p.price)),reason=input("text","",400);body.append(field("Precio mensual USD",price),field("Motivo",reason),el("p","El nuevo precio se aplica a cobros futuros. No modifica pagos registrados ni los módulos incluidos."));
  const save=button("Guardar precio",()=>run(save,async()=>{
    assertSession(actor);const value=cents(price.value),why=reason.value.trim();if(why.length<3)throw Error("Escribe un motivo.");if(!confirm(window.SambrixLanguage?.t("¿Cambiar mensualidad a "+money(value)+"?")||("¿Cambiar mensualidad a "+money(value)+"?")))return;
    const event=doc(collection(firestore,"commercial_events"));
    await runTransaction(firestore,async tx=>{assertSession(actor);const [cs,ps,ts]=await Promise.all([tx.get(catalog()),tx.get(policyRef()),tx.get(termsRef())]),data=validCatalog(cs),current=data.plans.find(x=>x.id===id);
      if(!current||cents(current.price)!==cents(p.price))throw Error("El plan cambió. Actualiza primero.");
      const nextPlans=data.plans.map(x=>x.id===id?{...x,price:value/100}:x);tx.update(catalog(),{plans:nextPlans,commercialPlansManaged:true,updatedAt:serverTimestamp()});tx.set(termsRef(),customerTerms(nextPlans,billingPolicy(ps.data()),ts.data()||{}));
      tx.set(event,auditRecord("PRICE_CHANGE","",actor,id+" · "+money(value)+" · "+why));});
    if(uid()===actor){dialog.close();toast("Mensualidad actualizada.");await refresh();}
  }),"primary");body.append(save);
}
async function companyTimeline(id){
 if(!admin())return;const actor=uid(),b=rows.find(x=>x.id===id);if(!b)return;
 showDialog("Historial administrativo · "+b.name);
 const target=el("div","Consultando historial en Firebase…","stack");body.append(button("Ver comprobantes",()=>history(id)),target);
 const sources=[["Pagos","commercial_payments"],["Cambios comerciales","commercial_events"],["Acceso y soporte","support_access_events"],["Solicitudes de soporte","support_cases"]];
 const results=await Promise.allSettled(sources.map(([,name])=>getDocsFromServer(query(collection(firestore,name),where("businessId","==",id)))));
 if(!admin()||uid()!==actor||!dialog.open||!target.isConnected)return;
 const events=[],failed=[];
 const labels={PLAN_CHANGE:"Cambio de plan",ACCESS_SUSPEND:"Suspensión de acceso",ACCESS_RESTORE:"Reactivación de acceso",CONSULT:"Consulta de soporte",CASE_UPDATE:"Actualización de caso",RESET_REQUEST:"Solicitud de restablecimiento",BACKUP_CREATE:"Respaldo creado",BACKUP_REVIEW:"Revisión de respaldo",BACKUP_EXPORT:"Exportación de respaldo"};
 results.forEach((r,i)=>{if(r.status!=="fulfilled"){failed.push(sources[i][0]);return;}for(const doc of r.value.docs){const v=doc.data();if(v.businessId!==id)continue;if(i===1&&v.action==="PAYMENT")continue;
 const stamp=v.createdAt?.toMillis?.()||0;
 const title=i===2&&String(v.reason||"").startsWith("Ajuste de vencimiento: ")?"Ajuste de vencimiento":i===2&&String(v.reason||"").startsWith("Cancelación voluntaria: ")?"Cancelación voluntaria":i===2&&String(v.reason||"").startsWith("Recuperación de empresa cancelada: ")?"Recuperación de empresa":i===0?"Mensualidad registrada":i===3?"Solicitud: "+String(v.subject||"Sin asunto"):(labels[v.action]||String(v.action||"Evento"));
 const detail=i===0?money(v.amountCents)+" · Pago: "+v.paidAt+" · Nuevo vencimiento: "+v.nextDue:i===3?String(v.status||"")+" · "+String(v.description||""):String(v.reason||"");
 events.push({stamp,title,detail});
 }});
 target.replaceChildren(el("p","Historial de eventos registrados. Las suspensiones no equivalen a cancelaciones voluntarias.","muted"));
 if(failed.length)target.append(el("p","No se pudieron verificar: "+failed.join(", "),"cloud-message error"));
 if(!events.length)target.append(el("p",failed.length?"No hay eventos disponibles en las fuentes consultadas.":"No existen eventos registrados para esta empresa."));
 for(const e of events.sort((a,b)=>b.stamp-a.stamp)){const card=el("article","","cloud-ticket");card.append(el("strong",e.title),el("small",e.stamp?new Date(e.stamp).toLocaleString("es",{timeZone:"America/Caracas"}):"Fecha no verificada"),el("p",e.detail));target.append(card);}
}
async function history(id){
  if(!admin())return;const actor=uid(),b=rows.find(x=>x.id===id);if(!b)return;showDialog("Historial · "+b.name);
  const target=el("div","Consultando pagos…");body.append(target);
  try{const data=await getDocsFromServer(query(collection(firestore,"commercial_payments"),where("businessId","==",id)));if(uid()!==actor||!admin()||!target.isConnected)return;
    const entries=data.docs.map(s=>({id:s.id,...s.data()})).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));target.replaceChildren();
    for(const p of entries){const row=el("article","","cloud-ticket");row.append(el("strong",money(p.amountCents)),el("p",p.paidAt+" · "+p.method+" · "+p.reference),el("small","Período: "+p.months+" mes(es) · Vencimiento: "+p.nextDue),button("Ver comprobante interno",()=>receiptView(p)));target.append(row);}
    if(!entries.length)target.append(el("p","No hay pagos nuevos registrados en el libro central. Los registros anteriores requieren conciliación."));else{const publish=button("Publicar historial para propietario",()=>run(publish,async()=>{assertSession(actor);let count=0;for(const p of entries){assertSession(actor);await publishReceipt(id,p.id,actor);count++;}toast(count+" comprobante(s) disponibles para el propietario.");}));target.prepend(publish); }
  }catch(e){if(target.isConnected)target.textContent="No fue posible consultar el historial.";}
}
function receiptView(p){
  if(!admin())return;showDialog("Comprobante interno de pago");
  const actor=uid();body.append(receiptCard(p),receiptActions(p,()=>admin()&&uid()===actor&&dialog.open));
}
async function publishReceipt(id,paymentId,actor){
 assertSession(actor);const source=doc(firestore,"commercial_payments",paymentId),dest=doc(firestore,"businesses",id,"subscription_receipts",paymentId);
 await runTransaction(firestore,async tx=>{assertSession(actor);const [s,d]=await Promise.all([tx.get(source),tx.get(dest)]);if(!s.exists()||s.data().businessId!==id)throw Error("El pago no pertenece a esta empresa.");const copy=customerReceipt(s.data());if(d.exists()){if(Object.keys(copy).some(k=>d.data()[k]!==copy[k]))throw Error("Comprobante publicado no coincide. Contacta soporte.");return;}tx.set(dest,copy);});
}
function paymentSettings(){
 if(!admin())return;const actor=uid();showDialog("Métodos de pago y renovación");
 const chosen=new Map(),existing=enabledMethods(),instructions=el("textarea");instructions.maxLength=1000;instructions.rows=4;instructions.value=customerSettings?.instructions||"";
 body.append(el("p","Los propietarios podrán consultar los métodos habilitados. No se procesan cobros ni se solicitan claves bancarias."));
 for(const method of METHODS){const x=input("checkbox");x.checked=existing.includes(method);chosen.set(method,x);body.append(field(method,x));}
 body.append(field("Instrucciones para renovar",instructions),el("p","Publica únicamente información de cobro destinada a clientes. No escribas contraseñas, PIN ni claves privadas."));
 const save=button("Guardar y publicar condiciones",()=>run(save,async()=>{assertSession(actor);const methods=METHODS.filter(m=>chosen.get(m).checked);if(!methods.length)throw Error("Habilita al menos un método.");if(!confirm(window.SambrixLanguage?.t("¿Publicar estas condiciones a los propietarios?")||("¿Publicar estas condiciones a los propietarios?")))return;
 await runTransaction(firestore,async tx=>{assertSession(actor);const [cs,ps]=await Promise.all([tx.get(catalog()),tx.get(policyRef())]);const data=validCatalog(cs);tx.set(termsRef(),customerTerms(data.plans,billingPolicy(ps.data()),{methods,instructions:instructions.value}));});if(uid()===actor){dialog.close();toast("Condiciones publicadas.");await refresh();}}),"primary");body.append(save);
}
function policyForm(){
 if(!admin()||!policyVerified){toast("Actualiza primero la política desde Firebase.");return;}
 const actor=uid(),previous={...policy};showDialog("Política de cobro");
 const number=(value,min,max)=>{const x=input("number",String(value));x.min=String(min);x.max=String(max);x.step="1";x.required=true;return x;};
 const grace=number(policy.graceDays,0,30),first=number(policy.firstAlertDays,1,90),priority=number(policy.priorityDays,1,30),reason=input("text","",500);
 body.append(field("Días de gracia después del vencimiento",grace),field("Primer aviso (días antes)",first),field("Aviso prioritario (días antes)",priority),field("Motivo",reason),el("p","Se aplica a la revisión comercial. No activa bloqueos automáticos ni modifica vencimientos."));
 const save=button("Guardar política",()=>run(save,async()=>{assertSession(actor);if(![grace,first,priority].every(x=>x.checkValidity())||Number(priority.value)>Number(first.value)||reason.value.trim().length<3)throw Error("Revisa los plazos y el motivo.");const next=billingPolicy({graceDays:Number(grace.value),firstAlertDays:Number(first.value),priorityDays:Number(priority.value)});const ev=doc(firestore,"platform","commercial_policy_event_"+crypto.randomUUID());
 await runTransaction(firestore,async tx=>{assertSession(actor);const [s,cs,ts]=await Promise.all([tx.get(policyRef()),tx.get(catalog()),tx.get(termsRef())]);if(JSON.stringify(billingPolicy(s.data()))!==JSON.stringify(previous))throw Error("La política cambió. Actualiza.");tx.set(policyRef(),{...next,updatedAt:serverTimestamp(),updatedBy:actor},{merge:true});tx.set(termsRef(),customerTerms(validCatalog(cs).plans,next,ts.data()||{}));tx.set(ev,{previous,next,reason:reason.value.trim(),actorUid:actor,createdAt:serverTimestamp()});});dialog.close();toast("Política guardada en Firebase.");await refresh();}),"primary");body.append(save);
}
function reminderForm(id){
 const b=rows.find(x=>x.id===id);if(!admin()||!b||!validDay(b.nextPayment))return;const actor=uid();showDialog("Recordatorio · "+b.name);
 const message="Hola, "+b.name+". Te recordamos que el vencimiento de tu suscripción SAMBRIX es el "+b.nextPayment+". Por favor, comunícate con nosotros para verificar tu renovación. Gracias.";
 const copy=el("textarea");copy.value=message;copy.readOnly=true;const method=select([["WhatsApp","WhatsApp"],["Llamada","Llamada"],["Correo","Correo"],["Otro","Otro"]]),note=input("text","",500);
 body.append(copy,button("Copiar mensaje",async()=>{try{await navigator.clipboard.writeText(message);toast("Mensaje copiado.");}catch{copy.select();}}),el("p","Envía el aviso por tu canal habitual. SAMBRIX no lo envía automáticamente."),field("Canal utilizado",method),field("Observación del contacto",note));
 const save=button("Registrar contacto realizado",()=>run(save,async()=>{assertSession(actor);if(!confirm(window.SambrixLanguage?.t("¿Confirmas que ya contactaste a la empresa?")||("¿Confirmas que ya contactaste a la empresa?")))return;const ev=doc(firestore,"platform","commercial_contact_event_"+crypto.randomUUID());await runTransaction(firestore,async tx=>{assertSession(actor);const [cs,bs]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id))]);const current=mergedBusiness(validCatalog(cs),bs,id);if(current.nextPayment!==b.nextPayment)throw Error("El vencimiento cambió. Actualiza.");const record={businessId:id,dueDate:b.nextPayment,method:method.value,note:note.value.trim(),actorUid:actor,contactedAt:serverTimestamp()};tx.set(contactRef(id),record);tx.set(ev,record);});dialog.close();toast("Contacto registrado en Firebase.");await refresh();}),"primary");body.append(save);
}
function cancellationForm(id,restore){
 const b=rows.find(x=>x.id===id);if(!admin()||!b||cancelled(b)!==restore)return;
 const actor=uid();showDialog((restore?"Recuperar empresa · ":"Cancelar suscripción · ")+b.name);
 const reason=input("text","",400);
 body.append(el("p",restore?"Recupera el acceso conservando todos los registros. Solo se permite con vencimiento vigente; si está vencido, utiliza Registrar renovación para recuperar.":"Registra una cancelación voluntaria confirmada por la empresa. Se bloqueará el acceso y las nuevas reservas, sin eliminar los datos ni generar cobros."),field("Motivo obligatorio",reason));
 const save=button(restore?"Confirmar recuperación":"Confirmar cancelación",()=>run(save,async()=>{
  assertSession(actor);const why=reason.value.trim();if(why.length<3||why.length>400)throw Error("Escribe un motivo válido.");
  if(!confirm(window.SambrixLanguage?.t((restore?"¿Recuperar ":"¿Cancelar voluntariamente ")+b.name+"?")||((restore?"¿Recuperar ":"¿Cancelar voluntariamente ")+b.name+"?")))return;
  const pub=doc(firestore,"public_businesses",id),audit=doc(collection(firestore,"support_access_events"));
  await runTransaction(firestore,async tx=>{
   assertSession(actor);const [cs,bs,ps]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id)),tx.get(pub)]),data=validCatalog(cs),current=mergedBusiness(data,bs,id);
   if(current.status!==b.status||current.nextPayment!==b.nextPayment||cancelled(current)!==restore)throw Error("La empresa cambió. Actualiza.");
   if(restore){if(current.accessSuspended!==true||current.commercialHold!==true||!validDay(current.nextPayment)||current.nextPayment<todayLocal())throw Error("Requiere conciliación del vencimiento antes de recuperar.");}
   else if(current.accessSuspended===true||current.commercialHold===true||!["activo","prueba","vencido"].includes(String(current.status).toLowerCase()))throw Error("Resuelve primero cualquier bloqueo previo.");
   const patch={status:restore?"Activo":"Cancelada",accessSuspended:!restore,commercialHold:!restore,commercialManaged:true,planId:current.planId,nextPayment:current.nextPayment||""};
   tx.update(companyRef(id),{...patch,accessChangedAt:serverTimestamp(),accessChangedBy:actor});
   tx.update(catalog(),{businesses:patchCatalog(data,id,patch),updatedAt:serverTimestamp()});
   if(ps.exists())tx.update(pub,{status:restore?"Activo":"Suspendido",serverUpdatedAt:serverTimestamp()});
   tx.set(audit,{businessId:id,action:restore?"ACCESS_RESTORE":"ACCESS_SUSPEND",reason:(restore?"Recuperación de empresa cancelada: ":"Cancelación voluntaria: ")+why,caseId:"",actorUid:actor,createdAt:serverTimestamp()});
  });dialog.close();toast(restore?"Empresa recuperada.":"Cancelación registrada. Datos conservados.");await refresh();
 }),"primary");body.append(save);
}
function holdForm(id){
 const b=rows.find(x=>x.id===id);if(!admin()||!b||!policyVerified||cancelled(b))return;const actor=uid(),restore=b.commercialHold===true&&b.accessSuspended===true;showDialog((restore?"Reactivar suscripción · ":"Suspender por impago · ")+b.name);
 const reason=input("text","",500);body.append(el("p",restore?"Solo se retira el bloqueo comercial cuando el vencimiento está al día. No se modifica el historial.":"Se verificará el vencimiento y la política vigente antes de bloquear el acceso. No se elimina información."),field("Motivo",reason));
 const save=button(restore?"Confirmar reactivación":"Confirmar suspensión",()=>run(save,async()=>{assertSession(actor);const why=reason.value.trim();if(why.length<3)throw Error("Escribe un motivo.");if(!confirm(window.SambrixLanguage?.t("¿Confirmar el cambio de acceso de "+b.name+"?")||("¿Confirmar el cambio de acceso de "+b.name+"?")))return;const audit=doc(collection(firestore,"support_access_events")),pub=doc(firestore,"public_businesses",id);
 await runTransaction(firestore,async tx=>{assertSession(actor);const [cs,bs,ps,publicSnap]=await Promise.all([tx.get(catalog()),tx.get(companyRef(id)),tx.get(policyRef()),tx.get(pub)]);const data=validCatalog(cs),current=mergedBusiness(data,bs,id),p=billingPolicy(ps.data()),today=todayLocal();if(current.nextPayment!==b.nextPayment||JSON.stringify(p)!==JSON.stringify(policy))throw Error("El vencimiento o política cambió. Actualiza.");
 if(restore){if(current.commercialHold!==true||current.accessSuspended!==true||daysToDue(current.nextPayment,today)===null||daysToDue(current.nextPayment,today)<0||!["activo","prueba"].includes(String(current.status).toLowerCase()))throw Error("No se puede reactivar: verifica el pago y el estado administrativo.");}else if(!eligibleForCollectionHold(current,today,p))throw Error("La empresa no es elegible para suspensión por impago.");
 const patch={accessSuspended:!restore,commercialHold:!restore,commercialManaged:true,planId:current.planId,nextPayment:current.nextPayment,status:current.status};
 tx.update(companyRef(id),{...patch,accessChangedBy:actor,accessChangedAt:serverTimestamp()});tx.update(catalog(),{businesses:patchCatalog(data,id,patch),updatedAt:serverTimestamp()});
 if(publicSnap.exists()&&(!restore||publicSnap.data().status==="Suspendido"))tx.update(pub,{status:restore?current.status:"Suspendido",serverUpdatedAt:serverTimestamp()});
 tx.set(audit,{businessId:id,action:restore?"ACCESS_RESTORE":"ACCESS_SUSPEND",reason:"Cobranza: "+why.slice(0,480),caseId:"",actorUid:actor,createdAt:serverTimestamp()});
 });dialog.close();toast(restore?"Acceso comercial restablecido.":"Acceso suspendido por impago.");await refresh();}),"primary");body.append(save);
}
function growthForm(){
 if(!admin())return;const actor=uid();showDialog("Evolución comercial de SAMBRIX");
 const range=select([["6","Últimos 6 meses"],["12","Últimos 12 meses"]],"6"),out=el("div","","stack");
 const load=button("Consultar evolución",()=>run(load,async()=>{
  assertSession(actor);out.textContent="Consultando registros en Firebase…";
  const now=todayLocal(),[year,month]=now.split("-").map(Number),n=Number(range.value);
  const months=Array.from({length:n},(_,i)=>new Date(Date.UTC(year,month-1-n+1+i,1)).toISOString().slice(0,7));
  const data=validCatalog(await getDocFromServer(catalog()));
  const [payments,...verified]=await Promise.all([getDocsFromServer(query(collection(firestore,"commercial_payments"),where("paidAt",">=",months[0]+"-01"),where("paidAt","<=",now))),...data.businesses.filter(b=>b.id&&b.id!==window.SaaS?.portal?._demoBusinessId).map(async b=>{try{return mergedBusiness(data,await getDocFromServer(companyRef(b.id)),b.id);}catch{return null;}})]);
  if(!admin()||uid()!==actor||!dialog.open||!out.isConnected)return;
  const entries=payments.docs.map(x=>x.data()),companies=verified.filter(Boolean);
  const registrationDay=b=>{try{const v=b.createdAt,d=typeof v==="string"?new Date(v):v?.toDate?.();if(!d||!Number.isFinite(d.getTime()))return "";return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Caracas",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);}catch{return "";}};
  const records=months.map(m=>({month:m,...monthlyLedger(entries,m),newCompanies:companies.filter(b=>{const d=registrationDay(b);return validDay(d)&&d<=now&&d.startsWith(m+"-");}).length}));
  const max=Math.max(1,...records.map(r=>r.totalCents)),maxCompanies=Math.max(1,...records.map(r=>r.newCompanies));
  out.replaceChildren(el("p","Ingresos registrados en USD · altas de empresas conservadas en el catálogo. El mes actual es parcial.","muted"));
  for(const r of records){const card=el("article","","cloud-ticket");card.append(el("strong",r.month),el("p","Ingresos: "+money(r.totalCents)+" · "+r.count+" pago(s)"));
   const bar=el("div");bar.style.cssText="height:10px;border-radius:5px;background:#dce5ed;overflow:hidden";const fill=el("div");fill.style.cssText="height:100%;background:#247c9c;width:"+(100*r.totalCents/max)+"%";bar.append(fill);bar.setAttribute("aria-hidden","true");card.append(bar,el("p","Empresas registradas: "+r.newCompanies));
   const bar2=el("div");bar2.style.cssText="height:10px;border-radius:5px;background:#dce5ed;overflow:hidden";const fill2=el("div");fill2.style.cssText="height:100%;background:#4b9577;width:"+(100*r.newCompanies/maxCompanies)+"%";bar2.append(fill2);bar2.setAttribute("aria-hidden","true");card.append(bar2);out.append(card);}
  out.append(el("p","Empresas sin fecha válida: "+companies.filter(b=>!validDay(registrationDay(b))).length+" · Empresas no verificadas: "+(verified.length-companies.length)+". Las cancelaciones y las altas de empresas eliminadas no se pueden reconstruir con estos registros.","muted"));
 }),"primary");
 body.append(field("Período",range),load,out);
}
function ledgerForm(){
 if(!admin())return;const actor=uid();showDialog("Ingresos reales de SAMBRIX");const month=input("month",todayLocal().slice(0,7)),out=el("div");const load=button("Consultar mes",()=>run(load,async()=>{assertSession(actor);const m=month.value;if(!validDay(m+"-01"))throw Error("Mes inválido.");out.textContent="Consultando pagos confirmados…";const s=await getDocsFromServer(query(collection(firestore,"commercial_payments"),where("paidAt",">=",m+"-01"),where("paidAt","<=",m+"-31")));if(!admin()||uid()!==actor||!out.isConnected)return;const entries=s.docs.map(x=>x.data()),tot=monthlyLedger(entries,m);out.replaceChildren(el("h3",money(tot.totalCents)),el("p",tot.count+" pagos registrados · "+m));for(const [method,value] of Object.entries(tot.byMethod))out.append(el("p",method+": "+money(value)));for(const x of entries.sort((a,b)=>b.paidAt.localeCompare(a.paidAt)))out.append(el("p",x.paidAt+" · "+x.businessName+" · "+money(x.amountCents)+" · "+x.method));}),"primary");body.append(field("Mes del pago",month),load,el("p","Ingresos efectivamente registrados, no facturación proyectada. Excluye registros locales antiguos sin conciliar."),out);
}
function open(id="",action=""){
  if(!admin())return;window.App?.go?.("billingOperationsCenter");if(!id)return;
  if(rows.some(b=>b.id===id)){if(action==="plan")planForm(id);else paymentForm(id);}else toast("Actualiza y selecciona la empresa verificada.");
}
function boot(){
  const page=$("billingOperationsCenter"),planPage=$("saasPlans");if(root||!page||!planPage)return;
  root=el("div","","cloud-support");root.id="commercialRoot";root.append(el("h2","Cobros y suscripciones"),el("p","Registro central de mensualidades. Los pagos antiguos del navegador no se migran ni se contabilizan automáticamente."));
  const controls=el("div","","cloud-actions");controls.append(button("Actualizar",refresh),button("Planes y mensualidades",()=>window.App?.go?.("saasPlans")),button("Política de cobro",policyForm),button("Ingresos registrados",ledgerForm),button("Evolución comercial",growthForm),button("Métodos de pago",paymentSettings));root.append(controls,el("p","El propietario recibe un aviso dentro del panel desde cinco días antes del vencimiento. Los contactos externos se registran manualmente. Este centro no activa suspensiones automáticas.","muted"));
  status=el("p","Pendiente de consultar Firebase.","cloud-message");status.setAttribute("role","status");const counts=el("div","","cloud-values");counts.id="commercialCounts";
  search=input("search");search.placeholder="Buscar empresa";search.addEventListener("input",render);
  filter=select([["","Todos"],["next-five","Vencen en los próximos 5 días"],...["Al día","Por vencer","En gracia","Vencida","Bloqueada","Cancelada","Prueba","Fecha pendiente"].map(x=>[x,x])]);filter.addEventListener("change",render);
  const financial=el("div","","cloud-values");financial.id="commercialFinancialSummary";const income=el("p","Ingresos registrados: pendiente de consulta.","cloud-message");income.id="commercialRealIncome";root.append(el("h3","Resumen financiero"),income,financial,el("p","Estimaciones sobre empresas verificadas: excluyen pruebas, bloqueadas y canceladas. Pendiente representa una mensualidad por empresa con vencimiento hasta hoy, no deuda acumulada. Los ingresos registrados corresponden al libro central.","muted"));table=el("div");root.append(status,counts,search,filter,table);page.prepend(root);
  planRoot=el("div","","cloud-support");planRoot.id="commercialPlanRoot";planRoot.append(el("h2","Planes y mensualidades"),el("p","Conserva los planes y permisos existentes. El cambio de precio queda auditado."),button("Actualizar",refresh));plansList=el("div");planRoot.append(plansList);planPage.prepend(planRoot);
  dialog=el("dialog","","cloud-support-dialog");dialog.id="commercialDialog";body=el("div","","cloud-dialog-body");dialog.append(body);document.body.append(dialog);dialog.addEventListener("close",()=>{if(!dialog.open)body.replaceChildren();});dialog.addEventListener("cancel",e=>{if(actionBusy)e.preventDefault();});
  window.SambrixCommercial={open};
  const S=window.SaaS;
  // Retain historical local records, but do not allow legacy commercial writers to create new ones.
  S.renewBusiness=id=>open(id);S.openPlanChange=id=>open(id,"plan");S.openBillingPayment=id=>open(typeof id==="string"?id:"");
  S.registerBillingPayment=()=>open();S.createBillingPayment=()=>open();S.savePlanChange=()=>open();S.editPlan=id=>priceForm(id);
  for(const fn of ["createDiscount","applyDiscount","toggleDiscount","createInvoice","updateInvoiceStatus","saveBillingPolicy","markRenewalContacted","saveRenewalAlertPolicy","refreshBillingStates"]){S[fn]=()=>toast("Función anterior en revisión. Usa Cobros y suscripciones.");}
  $("addPlanBtn")?.addEventListener("click",e=>{e.stopImmediatePropagation();e.preventDefault();toast("La creación de planes con permisos propios queda pendiente de validación.");},true);
  const oldGo=window.App?.go;if(oldGo)window.App.go=function(id,...args){return oldGo.call(this,admin()&&commercialPages.has(id)?"billingOperationsCenter":id,...args);};
  let last="";const check=()=>{if(!admin())return;const active=document.querySelector("#adminApp .page.active")?.id||"";if(active===last)return;last=active;if(active==="billingOperationsCenter"||active==="saasPlans")refresh();};
  const observer=new MutationObserver(check);observer.observe(page,{attributes:true,attributeFilter:["class"]});observer.observe(planPage,{attributes:true,attributeFilter:["class"]});
  onAuthStateChanged(auth,()=>{version++;rows=[];plans=[];policyVerified=false;customerSettings=null;contacts=new Map();table.replaceChildren();plansList.replaceChildren();$("commercialCounts").replaceChildren();$("commercialFinancialSummary").replaceChildren();$("commercialRealIncome").textContent="Ingresos registrados: pendiente de consulta.";if(dialog.open)dialog.close();last="";check();});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
