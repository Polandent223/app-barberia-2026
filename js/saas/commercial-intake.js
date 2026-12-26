/* Invitation-only commercial intake. No automatic account creation. */
import {firestore,auth,onAuthStateChanged} from "../firebase/firebase-core.js";
import {doc,collection,getDocFromServer,getDocsFromServer,setDoc,runTransaction,serverTimestamp,Timestamp} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
const $=id=>document.getElementById(id),tr=s=>window.SambrixLanguage?.t(s)||s;
const admin=()=>!!auth.currentUser&&window.SaaS?.session?.role==="superadmin",uid=()=>auth.currentUser?.uid||"";
const validToken=x=>/^[a-f0-9]{32}$/.test(x||"");
const categories=["Barbería","Salón de belleza","Uñas","Spa","Estética","Clínica","Taller","Consultorio","Otro"];
const states=["Pendiente","En revisión","Aprobada","Rechazada"];
const inviteRef=id=>doc(firestore,"commercial_invites",id),appRef=id=>doc(firestore,"commercial_applications",id);
function el(tag,text="",cls=""){const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;}
function ui(tag,text="",cls=""){const n=el(tag,text,cls);n.dataset.uiLabel="";return n;}
function data(tag,text=""){const n=el(tag,text);n.dataset.noTranslate="";return n;}
function btn(text,fn){const b=ui("button",text,"btn secondary");b.type="button";b.addEventListener("click",fn);return b;}
function field(label,n){const l=el("label","","cloud-field");l.append(ui("span",label),n);return l;}
function select(rows){const n=el("select");for(const [v,l,custom] of rows){const o=custom?data("option",l):ui("option",l);o.value=v;n.append(o);}return n;}
function input(type,max){const n=el("input");n.type=type;n.maxLength=max;n.required=true;return n;}
function dialog(title){const d=el("dialog","","cloud-support-dialog"),h=el("div","","cloud-dialog-head"),body=el("div","","cloud-dialog-body");h.append(ui("h2",title),btn("Cerrar",()=>d.close()));d.append(h,body);document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();return {d,body};}
async function busy(b,f,feedback){if(b.disabled)return;b.disabled=true;try{await f();}catch(e){console.warn("[SAMBRIX intake]",e?.code||"error");if(feedback?.isConnected)feedback.textContent="No se pudo completar. Revisa permisos y conexión.";}finally{b.disabled=false;}}
function validForm(v){return v.businessName.length>=2&&v.ownerName.length>=2&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)&&v.phone.length>=7&&v.phone.length<=30&&categories.includes(v.category)&&!!v.planId;}
function inviteUrl(id){const u=new URL("/",location.origin);u.searchParams.set("presentacion","1");u.searchParams.set("solicitud",id);return u.href;}
async function publicForm(id){
 const {d,body}=dialog("Solicitar activación de SAMBRIX"),status=ui("p","Consultando invitación…","cloud-message");status.setAttribute("role","status");body.append(status);
 if(!validToken(id)){const code=input("text",32);body.append(field("Código de invitación",code),btn("Consultar",()=>{const v=code.value.trim().toLowerCase();if(!validToken(v)){status.textContent="Código de invitación inválido.";return;}d.close();publicForm(v);}));status.textContent="Para registrar tu empresa, pide una invitación a SAMBRIX o a quien te recomendó. Si ya tienes un código, ingrésalo aquí.";return;}
 let invite;try{await auth.authStateReady();const s=await getDocFromServer(inviteRef(id));invite=s.exists()?s.data():null;}catch(e){if(!d.open)return;console.warn("[SAMBRIX invite read]",e?.code||"error");status.textContent="No se pudo verificar la invitación. Revisa la conexión o solicita un enlace nuevo.";body.append(btn("Volver a consultar",()=>{d.close();publicForm(id);}));return;}
 if(!d.open)return;
 if(!invite?.enabled||!invite.expiresAt?.toMillis||invite.expiresAt.toMillis()<=Date.now()){status.textContent="Invitación no disponible o vencida.";return;}
 const plans=Object.entries(invite.plans||{}).filter(([k,p])=>k&&typeof p?.name==="string"&&Number.isFinite(p.price)&&p.price>=0);
 if(!plans.length){status.textContent="No hay planes disponibles.";return;}
 status.textContent="Completa tus datos. La solicitud no crea una cuenta ni genera un cobro.";
 const form=el("form"),name=input("text",120),owner=input("text",120),mail=input("email",180),phone=input("tel",30),cat=select(categories.map(v=>[v,v])),plan=select(plans.map(([k,p])=>[k,p.name+" · $"+p.price.toFixed(2)+" USD",true])),note=el("textarea");note.maxLength=500;
 name.autocomplete="organization";owner.autocomplete="name";mail.autocomplete="email";phone.autocomplete="tel";
 const consent=el("input");consent.type="checkbox";consent.required=true;
 const send=ui("button","Enviar solicitud","btn primary");send.type="submit";
 form.append(field("Nombre del negocio",name),field("Nombre del propietario",owner),field("Correo",mail),field("Teléfono",phone),field("Categoría",cat),field("Plan solicitado",plan),field("Comentario",note),field("Acepto que SAMBRIX use mis datos para responder esta solicitud.",consent),send);
 form.addEventListener("submit",e=>{e.preventDefault();busy(send,async()=>{const v={businessName:name.value.trim(),ownerName:owner.value.trim(),email:mail.value.trim().toLowerCase(),phone:phone.value.trim(),category:cat.value,planId:plan.value,note:note.value.trim()};if(!validForm(v)||!consent.checked){status.textContent="Revisa los datos del negocio y del propietario.";return;}
 await setDoc(appRef(id),{...v,status:"Pendiente",createdAt:serverTimestamp()});if(!d.open)return;form.remove();status.textContent="Solicitud recibida. SAMBRIX se pondrá en contacto contigo.";},status);});
 body.append(form);
}
let root,list,feedback,loadGen=0;
function clear(){loadGen++;if(root){root.hidden=true;list.replaceChildren();feedback.textContent="";}}
async function copy(url,parent){try{await navigator.clipboard.writeText(url);feedback.textContent="Enlace copiado.";}catch{const f=el("input");f.value=url;f.readOnly=true;parent.append(f);f.select();}}
async function refresh(){
 if(!admin())return;const actor=uid(),g=++loadGen;root.hidden=false;list.replaceChildren();feedback.textContent="Consultando solicitudes en Firebase…";
 try{const [a,i]=await Promise.all([getDocsFromServer(collection(firestore,"commercial_applications")),getDocsFromServer(collection(firestore,"commercial_invites"))]);if(!admin()||uid()!==actor||loadGen!==g)return;
 const used=new Set(a.docs.map(x=>x.id)),items=a.docs.map(x=>({id:x.id,...x.data()})).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
 const invites=i.docs.filter(x=>!used.has(x.id)&&x.data().enabled&&x.data().expiresAt?.toMillis()>Date.now());
 feedback.textContent="Solicitudes comerciales";
 for(const r of items){const card=el("article","","cloud-ticket"),h=el("div","","cloud-ticket-head");h.append(data("strong",r.businessName),ui("span",r.status,"cloud-status"));card.append(h,data("p",r.ownerName+" · "+r.email+" · "+r.phone),ui("p",r.category),data("p",r.planId));if(r.note)card.append(data("p",r.note));const actions=el("div","","cloud-actions");actions.append(btn("Revisar solicitud",()=>review(r)));if(r.status==="Aprobada")actions.append(btn("Preparar alta",()=>prepare(r)));card.append(actions);list.append(card);}
 if(!items.length)list.append(ui("p","No hay solicitudes comerciales."));
 list.append(ui("h3","Invitaciones disponibles"));
 for(const x of invites){const row=el("div","","cloud-company-row"),url=inviteUrl(x.id);const revoke=btn("Revocar invitación",()=>{if(!admin()||uid()!==actor||!confirm(tr("¿Revocar esta invitación?")))return;busy(revoke,async()=>{await runTransaction(firestore,async tx=>{const s=await tx.get(inviteRef(x.id));if(!admin()||uid()!==actor||!s.exists())throw Error("session");tx.update(inviteRef(x.id),{enabled:false});});await refresh();},feedback);});row.append(data("small",x.data().expiresAt.toDate().toLocaleString()),btn("Copiar invitación",()=>copy(url,row)),revoke);list.append(row);}
 if(!invites.length)list.append(ui("p","No hay invitaciones disponibles."));
 }catch{if(admin()&&uid()===actor&&loadGen===g)feedback.textContent="No se pudieron verificar las solicitudes. Revisa conexión y reglas de Firebase.";}
}
async function issue(b){const actor=uid();await busy(b,async()=>{if(!admin())return;const snap=await getDocFromServer(doc(firestore,"platform","business_catalog"));if(!admin()||uid()!==actor||!snap.exists())return;
 const plans=Object.fromEntries((snap.data().plans||[]).filter(p=>p.active!==false&&typeof p.id==="string"&&typeof p.name==="string"&&Number.isFinite(Number(p.price))&&Number(p.price)>=0).slice(0,20).map(p=>[p.id,{name:p.name,price:Number(p.price)}]));if(!Object.keys(plans).length){feedback.textContent="No hay planes disponibles.";return;}
 if(!confirm(tr("¿Crear una invitación válida durante siete días?")))return;
 const id=crypto.randomUUID().replace(/-/g,"");await setDoc(inviteRef(id),{enabled:true,expiresAt:Timestamp.fromMillis(Date.now()+7*86400000),plans});if(!admin()||uid()!==actor)return;
 await refresh();const {body}=dialog("Invitación comercial creada"),f=el("input");f.readOnly=true;f.value=inviteUrl(id);body.append(ui("p","Comparte este enlace únicamente con la empresa interesada."),f,btn("Copiar invitación",()=>copy(f.value,body)));},feedback);}
function review(r){if(!admin())return;const actor=uid(),{d,body}=dialog("Revisar solicitud"),status=select(states.map(x=>[x,x])),note=el("textarea"),msg=ui("p","","cloud-message");status.value=r.status;note.value=r.reviewNote||"";note.maxLength=1000;body.append(data("h3",r.businessName),data("p",r.ownerName+" · "+r.email),field("Estado",status),field("Observación",note),ui("p","Aprobar no crea la cuenta ni registra un pago."),msg);
 const save=btn("Guardar",()=>busy(save,async()=>{if(!admin()||uid()!==actor||!d.open)return;await runTransaction(firestore,async tx=>{const s=await tx.get(appRef(r.id));if(!admin()||uid()!==actor||!s.exists()||s.data().status!==r.status||(s.data().reviewedAt?.toMillis?.()||0)!==(r.reviewedAt?.toMillis?.()||0))throw Error("stale");tx.update(appRef(r.id),{status:status.value,reviewNote:note.value.trim(),reviewedAt:serverTimestamp(),reviewedBy:actor});});d.close();await refresh();},msg));body.append(save);}
async function prepare(r){if(!admin()||r.status!=="Aprobada")return;const actor=uid();try{const s=await getDocFromServer(appRef(r.id));if(!admin()||uid()!==actor||!s.exists()||s.data().status!=="Aprobada")return;const v=s.data(),S=window.SaaS;const cat=await getDocFromServer(doc(firestore,"platform","business_catalog"));if(!admin()||uid()!==actor)return;if(!cat.exists()||!cat.data().plans?.some(p=>p.id===v.planId&&p.active!==false)||!S.db.plans.some(p=>p.id===v.planId&&p.active!==false)){feedback.textContent="El plan seleccionado no está disponible. Actualiza los planes.";return;}S.openOnboarding?.();for(const [key,val] of [["obBusinessName",v.businessName],["obBusinessType",v.category],["obBusinessPhone",v.phone],["obOwnerName",v.ownerName],["obOwnerEmail",v.email],["obOwnerPhone",v.phone]])if($(key))$(key).value=val;if(S.db.plans.some(p=>p.id===v.planId&&p.active!==false))S.selectOnboardingPlan?.(v.planId);}catch{feedback.textContent="No se pudo consultar Firebase.";}}
function boot(){if(root||!$("saasOnboarding"))return;
 root=el("section","","panel");root.id="commercialIntakeRoot";root.hidden=true;feedback=ui("p","","cloud-message");list=el("div","","cloud-stack");const create=btn("Crear invitación comercial",()=>issue(create));root.append(ui("h3","Solicitudes comerciales"),ui("p","Invitaciones individuales de un solo uso. La empresa no obtiene acceso hasta que completes su alta."),create,btn("Actualizar",refresh),feedback,list);$("saasOnboarding").append(root);
 $("portalApplyBtn")?.addEventListener("click",()=>publicForm(new URLSearchParams(location.search).get("solicitud")||""));
 const check=()=>{if(admin()&&$("saasOnboarding").classList.contains("active")){if(root.hidden)refresh();}else if(!root.hidden)clear();};
 new MutationObserver(check).observe($("saasOnboarding"),{attributes:true,attributeFilter:["class"]});new MutationObserver(check).observe(document.body,{attributes:true,attributeFilter:["data-sambrix-role"]});onAuthStateChanged(auth,()=>{clear();check();});
 const token=new URLSearchParams(location.search).get("solicitud");if(validToken(token))publicForm(token);else if(new URLSearchParams(location.search).get("registro")==="1"&&window.SambrixAppScope==="public")publicForm("");check();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
