/* Owner-only subscription workspace. All commercial reads use server-confirmed snapshots. */
import {auth,firestore} from "../firebase/firebase-core.js";
import {doc,collection,getDocFromServer,getDocsFromServer,addDoc,serverTimestamp,onSnapshot} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {billingPolicy,commercialState,daysToDue,todayLocal,cents} from "./commercial-core.js?v=2.0.6";
import {planName,money} from "./subscription-core.js?v=1";
import {receiptCard,receiptActions} from "./subscription-receipt.js?v=2";
const S=()=>window.SaaS;
const el=(tag,text="",cls="")=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const btn=(t,fn,cls="secondary")=>{const b=el("button",t,"btn "+cls);b.type="button";b.onclick=fn;return b;};
function ctx(){const s=S()?.session,id=String(s?.businessId||""),uid=auth.currentUser?.uid;return s?.role==="owner"&&id&&uid?{id,uid,key:id+":"+uid}:null;}
const current=c=>ctx()?.key===c.key;
const dateLabel=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)?d.split("-").reverse().join("/"):"Sin fecha verificada";
function value(parent,title,text){const n=el("div","","cloud-value");const v=el("strong",text);if(title==="Empresa")v.dataset.noTranslate="";n.append(el("span",title),v);parent.append(n);}
function dueText(d){return d===null?"Fecha pendiente":d===0?"Vence hoy":d<0?"Venció hace "+Math.abs(d)+" días":"Vence en "+d+" días";}
function price(p){try{return money(cents(p.price))+" / mes";}catch{return "Consultar mensualidad";}}
export async function open(){
 const c=ctx();if(!c||document.getElementById("ownerSubscriptionDialog"))return;
 const dialog=el("dialog","","cloud-support-dialog subscription-dialog");dialog.id="ownerSubscriptionDialog";
 const header=el("div","","cloud-dialog-head"),body=el("div","","cloud-dialog-body"),status=el("p","Consultando suscripción en Firebase…","cloud-message");
 header.append(el("h2","Mi suscripción"),btn("Cerrar",()=>dialog.close()));dialog.append(header,body);body.append(status);document.body.append(dialog);dialog.showModal();
 const alive=()=>dialog.open&&current(c);
 const watcher=setInterval(()=>{if(!current(c)&&dialog.open)dialog.close();},300);
 dialog.addEventListener("close",()=>{clearInterval(watcher);body.replaceChildren();dialog.remove();},{once:true});
 const companyRef=doc(firestore,"businesses",c.id),termsRef=doc(firestore,"platform","subscription_terms"),receiptRef=collection(firestore,"businesses",c.id,"subscription_receipts");
 let loadVersion=0,submitting=false;
 async function load(){
  if(!alive()||submitting)return;const version=++loadVersion;body.replaceChildren(status);status.textContent="Consultando suscripción en Firebase…";
  const [company,terms,receipts]=await Promise.allSettled([getDocFromServer(companyRef),getDocFromServer(termsRef),getDocsFromServer(receiptRef)]);
  if(!alive()||version!==loadVersion)return;
  if(company.status!=="fulfilled"||!company.value.exists()){status.textContent="No se pudo verificar la empresa. Contacta a SAMBRIX.";return;}
  const b=company.value.data();if(b.id&&b.id!==c.id){status.textContent="No se pudo verificar la identidad de la empresa.";return;}
  const t=terms.status==="fulfilled"&&terms.value.exists()?terms.value.data():null,plans=Array.isArray(t?.plans)?t.plans:[],p=plans.find(x=>x.id===b.planId),days=daysToDue(b.nextPayment,todayLocal());
  status.textContent="Suscripción consultada en Firebase.";
  const refresh=btn("Actualizar",load),overview=el("div","","cloud-values");
  value(overview,"Empresa",b.name||c.id);value(overview,"Plan",p?planName(p):({"plan-basic":"Básico","plan-pro":"Pro","plan-premium":"Premium"}[b.planId]||b.planId||"Pendiente"));value(overview,"Mensualidad",p?price(p):"Pendiente de publicación");value(overview,"Vencimiento",dateLabel(b.nextPayment));
  body.append(refresh,overview,el("p",dueText(days)+(t?" · "+commercialState(b,todayLocal(),billingPolicy(t.policy)):""),"subscription-notice"));
  if(!t)body.append(el("p",terms.status==="rejected"?(terms.reason?.code==="permission-denied"?"No tienes acceso a las condiciones publicadas. SAMBRIX debe verificar los permisos de Firebase.":"No se pudo consultar las condiciones. Intenta actualizar."):"SAMBRIX aún no ha publicado las condiciones de renovación.","muted"));
  else{
   body.append(el("h3","Renovación"),el("p","Período de gracia: "+billingPolicy(t.policy).graceDays+" día(s)."),el("p","Métodos habilitados: "+(Array.isArray(t.methods)?t.methods.join(" · "):"Consultar")));
   if(t.instructions)body.append(el("p",String(t.instructions),"subscription-notice"));
  }
  const payForm=el("section","","panel");
  payForm.append(el("h3","Quiero pagar mi mensualidad"),el("p","Notifica a SAMBRIX que deseas renovar tu suscripción. Te responderemos por Soporte y avisos con las instrucciones. No es una confirmación de pago.","muted"));
  const payNote=el("textarea");payNote.maxLength=500;payNote.placeholder="Comentario o método de pago preferido (opcional)";payNote.setAttribute("aria-label","Comentario para renovar");
  const payStatus=el("p","","cloud-message");payStatus.setAttribute("role","status");
  const payRequest=btn("Notificar que quiero pagar",async()=>{
   if(!alive()||version!==loadVersion||submitting||payRequest.disabled)return;
   if(!confirm(window.SambrixLanguage?.t("¿Notificar a SAMBRIX que deseas pagar tu mensualidad?")||("¿Notificar a SAMBRIX que deseas pagar tu mensualidad?")))return;
   submitting=true;payRequest.disabled=true;refresh.disabled=true;
   try{
    const fresh=await getDocFromServer(companyRef);
    if(!alive()||!fresh.exists()||fresh.data().planId!==b.planId||fresh.data().nextPayment!==b.nextPayment)throw Error("La suscripción cambió. Actualiza primero.");
    await addDoc(collection(firestore,"support_cases"),{businessId:c.id,subject:"Solicitud de pago de mensualidad",description:"Deseo renovar mi mensualidad. Plan actual: "+(p?planName(p):b.planId||"Sin plan")+" · Vencimiento: "+dateLabel(b.nextPayment)+" · Comentario: "+(payNote.value.trim()||"Sin comentario"),priority:"Normal",status:"Abierto",createdBy:c.uid,createdAt:serverTimestamp()});
    if(alive())payForm.replaceChildren(el("h3","Solicitud de pago enviada"),el("p","SAMBRIX recibió tu solicitud. Consulta la respuesta en Soporte y avisos. Tu mensualidad aún no está registrada como pagada."));
   }catch(e){if(alive()){payStatus.textContent=e.code==="permission-denied"?"Firebase no autorizó la solicitud. Contacta a SAMBRIX.":e.message||"No se pudo enviar la solicitud.";payRequest.disabled=false;}}
   finally{submitting=false;if(alive())refresh.disabled=false;}
  },"primary");payForm.append(payNote,payRequest,payStatus);body.append(payForm);
  const form=el("section","","panel");form.append(el("h3","Solicitar cambio de plan"),el("p","La solicitud llega al equipo SAMBRIX. No modifica tu plan ni genera un cobro automáticamente.","muted"));
  const select=el("select");select.setAttribute("aria-label","Plan solicitado");
  for(const plan of plans.filter(x=>x.id!==b.planId)){const o=el("option",planName(plan)+" · "+price(plan));o.value=plan.id;select.append(o);}
  const note=el("textarea");note.maxLength=500;note.placeholder="Explica por qué deseas cambiar de plan (obligatorio)";note.setAttribute("aria-label","Comentario");
  const planStatus=el("p","","cloud-message");planStatus.setAttribute("role","status");
  const request=btn("Enviar solicitud",async()=>{
   if(!alive()||version!==loadVersion||submitting||request.disabled)return;const target=plans.find(x=>x.id===select.value&&x.id!==b.planId);if(!target)return;
   if(note.value.trim().length<3){planStatus.textContent="Escribe el motivo del cambio (mínimo 3 caracteres).";note.focus();return;}
   if(!confirm(window.SambrixLanguage?.t("¿Enviar solicitud de cambio a "+planName(target)+"?")||("¿Enviar solicitud de cambio a "+planName(target)+"?")))return;
   submitting=true;request.disabled=true;refresh.disabled=true;
   try{const [fresh,freshTerms]=await Promise.all([getDocFromServer(companyRef),getDocFromServer(termsRef)]);if(!alive()||!fresh.exists()||fresh.data().planId!==b.planId)throw Error("El plan cambió. Actualiza.");
    const livePlans=freshTerms.exists()?freshTerms.data().plans:null;const liveTarget=Array.isArray(livePlans)?livePlans.find(x=>x.id===target.id):null;
    if(!liveTarget||String(liveTarget.price)!==String(target.price)||planName(liveTarget)!==planName(target))throw Error("Las condiciones del plan cambiaron. Actualiza antes de enviar.");
    await addDoc(collection(firestore,"support_cases"),{businessId:c.id,subject:"Solicitud de cambio de plan",description:"Plan actual: "+(p?planName(p):b.planId)+". Plan solicitado: "+planName(target)+". "+note.value.trim(),priority:"Normal",status:"Abierto",createdBy:c.uid,createdAt:serverTimestamp()});
    if(alive()){form.replaceChildren(el("p","Solicitud registrada en Firebase. Puedes consultar la respuesta en Soporte y avisos."));}
   }catch(e){if(alive()){window.App?.toast?.(e.message||"No se pudo registrar la solicitud.");request.disabled=false;planStatus.textContent=e.code==="permission-denied"?"Firebase no autorizó la solicitud. Contacta a SAMBRIX.":e.message||"No se pudo enviar.";}}finally{submitting=false;if(alive())refresh.disabled=false;}
  },"primary");request.disabled=!select.options.length;if(select.options.length)form.append(select,note,request,planStatus);else form.append(el("p",t?"No hay otros planes disponibles.":"Los planes aún no están disponibles. Puedes solicitar ayuda en Soporte y avisos.","muted"));body.append(form,el("h3","Historial de mensualidades"));
  const list=el("div","","stack");body.append(list);
  if(receipts.status!=="fulfilled"){list.append(el("p",receipts.reason?.code==="permission-denied"?"Firebase no autorizó el acceso a tus comprobantes. Contacta a SAMBRIX.":"No se pudo consultar el historial. Intenta actualizar.","muted"));return;}
  const rows=receipts.value.docs.map(x=>({id:x.id,...x.data()})).filter(x=>x.businessId===c.id).sort((a,b)=>String(b.paidAt).localeCompare(String(a.paidAt)));
  if(!rows.length)list.append(el("p","No hay comprobantes publicados para esta empresa.","muted"));
  for(const r of rows){const card=el("article","","cloud-ticket");card.append(el("strong",money(r.amountCents)),el("p",dateLabel(r.paidAt)+" · "+r.method+" · "+r.months+" mes(es)"),btn("Ver comprobante",()=>{if(!alive())return;body.replaceChildren(btn("Volver a mi suscripción",load),receiptCard(r),receiptActions(r,alive));}));list.append(card);}
 }
 await load();
}
let key="",stop=null,termsStop=null,company=null,terms=null;
function updateNotice(){
 const c=ctx(),verified=company&&c?.key===key?company:null,d=verified?daysToDue(verified.nextPayment,todayLocal()):null;
 const b=document.querySelector("[data-owner-subscription]");
 if(b){b.hidden=!c;const label="Mi suscripción"+(d!==null&&d<=5?" · "+dueText(d):"");const localized=window.SambrixLanguage?.t(label)||label;if(b.textContent!==localized)b.textContent=localized;}
 const main=document.querySelector("#adminApp > main");
 let banner=document.getElementById("subscriptionRenewalBanner");
 const visible=Boolean(c&&verified&&d!==null&&d<=5);
 if(!visible){if(banner){banner.remove();}return;}
 if(!main)return;
 if(!banner){
  banner=el("section","","subscription-renewal-banner");banner.id="subscriptionRenewalBanner";
  banner.style.cssText="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;margin:0 0 16px;border:1px solid;border-radius:12px;box-sizing:border-box";
  const copy=el("div");copy.style.cssText="flex:1 1 230px;min-width:0";
  const title=el("strong");title.dataset.renewalTitle="";title.style.cssText="display:block;font-size:1rem";
  const detail=el("p");detail.dataset.renewalDetail="";detail.style.cssText="margin:5px 0 0;font-size:.88rem;line-height:1.45";
  copy.setAttribute("role","status");copy.setAttribute("aria-live","polite");copy.append(title,detail);
  const action=btn("Ver suscripción y métodos de pago",()=>{if(ctx())open();});
  action.style.cssText="max-width:100%;white-space:normal";
  banner.append(copy,action);main.prepend(banner);
 }
 const title=d<0?"Mensualidad vencida":d===0?"Tu suscripción vence hoy":d===1?"Tu suscripción vence mañana":"Tu suscripción vence en "+d+" días";
 const detail="Fecha de pago: "+dateLabel(verified.nextPayment)+". "+(d<0?"Regulariza tu mensualidad para mantener el servicio al día.":"Recuerda renovar tu mensualidad a tiempo.");
 const titleNode=banner.querySelector("[data-renewal-title]"),detailNode=banner.querySelector("[data-renewal-detail]");
 if(titleNode.textContent!==title)titleNode.textContent=title;
 if(detailNode.textContent!==detail)detailNode.textContent=detail;
 banner.style.background=d<0?"#fff1f2":"#fff7df";
 banner.style.borderColor=d<0?"#fda4af":"#e7bd61";
 banner.style.color=d<0?"#881337":"#69420c";
}
function watch(){
 const c=ctx();if((c?.key||"")===key){updateNotice();return;}
 stop?.();termsStop?.();stop=null;termsStop=null;key=c?.key||"";company=null;terms=null;updateNotice();if(!c)return;
 stop=onSnapshot(doc(firestore,"businesses",c.id),{includeMetadataChanges:true},s=>{if(current(c)&&!s.metadata.fromCache&&!s.metadata.hasPendingWrites){company=s.exists()?s.data():null;updateNotice();}},()=>{if(current(c)){company=null;updateNotice();}});
 termsStop=onSnapshot(doc(firestore,"platform","subscription_terms"),{includeMetadataChanges:true},s=>{if(current(c)&&!s.metadata.fromCache&&!s.metadata.hasPendingWrites){terms=s.exists()?s.data():null;updateNotice();}},()=>{if(current(c)){terms=null;updateNotice();}});
}
setInterval(watch,1200);window.SambrixSubscription={open};
