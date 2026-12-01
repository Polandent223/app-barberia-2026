/* Read-only onboarding verification and server-side catalog preflight. */
import {firestore,auth,onAuthStateChanged} from "../firebase/firebase-core.js";
import {doc,collection,getDocFromServer,getDocsFromServer} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
const $=id=>document.getElementById(id);
const tr=s=>window.SambrixLanguage?.t(s)||s;
const admin=()=>Boolean(auth.currentUser&&window.SaaS?.session?.role==="superadmin");
const uid=()=>auth.currentUser?.uid||"";
const email=v=>String(v||"").trim().toLowerCase();
const stateParts=["config","crm","schedule","finance","inventory","staff","attendance","history"];
const catalog=()=>getDocFromServer(doc(firestore,"platform","business_catalog"));
let generation=0,checking=false,root,picker,result,refreshButton;
const fieldIds=["obBusinessName","obBusinessType","obBusinessPhone","obBusinessCity","obOwnerName","obOwnerEmail","obOwnerPhone","obOwnerPassword","obOwnerPasswordConfirm","obCountry","obTimezone","obBranchName","obBranchCity","obBranchAddress","obBrandName","obBrandTagline","obBrandColor"];
const formState=()=>JSON.stringify([window.SaaS?.onboarding?.step,window.SaaS?.onboarding?.planId,...fieldIds.map(id=>$(id)?.value||"")]);
function node(tag,label="",cls=""){const n=document.createElement(tag);if(cls)n.className=cls;if(label)n.textContent=label;return n;}
function ui(tag,label,cls=""){const n=node(tag,label,cls);n.dataset.uiLabel="";return n;}
function button(label,fn){const n=ui("button",label,"btn secondary");n.type="button";n.addEventListener("click",fn);return n;}
function show(label){result.replaceChildren(ui("p",label,"cloud-message"));}
function current(actor,g){return admin()&&uid()===actor&&generation===g&&root?.isConnected;}
function preflight(data,ownerEmail,planId){
 if(!Array.isArray(data?.businesses)||!Array.isArray(data?.plans))return "No se pudo verificar el catálogo de empresas y planes.";
 if(data.businesses.some(b=>email(b.ownerEmail)===email(ownerEmail)))return "Ya existe una empresa registrada con ese correo.";
 const plan=data.plans.find(p=>p.id===planId&&p.active!==false);
 if(!plan||!Number.isFinite(Number(plan.price))||Number(plan.price)<0)return "El plan seleccionado no está disponible. Actualiza los planes.";
 return "";
}
function installGuard(){
 const S=window.SaaS;if(typeof S?.createFromOnboarding!=="function")return;
 const original=S.createFromOnboarding;
 S.createFromOnboarding=async function(){
  if(checking)return;
  if(!admin()){alert(tr("Solo el superadministrador puede crear empresas."));return;}
  const b=$("obCreateBtn");if(!b||b.disabled)return;
  const actor=uid(),initial=formState(),ownerEmail=email($("obOwnerEmail")?.value),planId=S.onboarding?.planId;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)||!$("obBusinessName")?.value.trim()||!$("obOwnerName")?.value.trim()||String($("obOwnerPassword")?.value||"").length<8||$("obOwnerPassword")?.value!==$("obOwnerPasswordConfirm")?.value){alert(tr("Revisa los datos del negocio y del propietario."));return;}
  checking=true;b.disabled=true;
  try{
   const snap=await catalog();if(!admin()||uid()!==actor||initial!==formState()||$("onboardingModal")?.classList.contains("hidden"))return;
   const issue=preflight(snap.exists()?snap.data():null,ownerEmail,planId);if(issue){alert(tr(issue));return;}
   // The original wizard has its own disabled-button guard.
   b.disabled=false;await original.apply(this,arguments);
  }catch(e){console.warn("[SAMBRIX onboarding preflight]",e?.code||"unknown");if(admin()&&uid()===actor)alert(tr("No se pudo verificar el alta en Firebase. Revisa la conexión antes de reintentar."));}
  finally{checking=false;b.disabled=false;}
 };
}
function checkRow(label,ok,unknown=false){const row=node("div","","cloud-company-row");row.append(ui("span",label),ui("strong",unknown?"No verificado":ok?"Verificado":"Requiere revisión","cloud-status"));return row;}
async function load(){
 if(!admin())return;const actor=uid(),g=++generation;refreshButton.disabled=true;const old=picker.value;picker.replaceChildren();show("Consultando catálogo en Firebase…");
 try{const snap=await catalog();if(!current(actor,g))return;if(!snap.exists()||!Array.isArray(snap.data().businesses)){show("No se pudo verificar el catálogo de empresas y planes.");return;}
 const rows=snap.data().businesses.filter(b=>b.id&&b.id!==window.SaaS?.portal?._demoBusinessId);
 for(const b of rows){const o=node("option",b.name||b.id);o.value=b.id;o.dataset.noTranslate="";picker.append(o);}
 if(rows.some(b=>b.id===old))picker.value=old;
 show(rows.length?"Selecciona una empresa y verifica su preparación.":"No hay empresas registradas.");
 }catch{if(current(actor,g))show("No se pudo consultar Firebase.");}finally{if(current(actor,g))refreshButton.disabled=false;}
}
async function verify(){
 if(!admin()||!picker.value)return;const actor=uid(),g=++generation,id=picker.value;refreshButton.disabled=true;show("Verificando preparación de la empresa…");
 try{
  const calls=[catalog(),getDocFromServer(doc(firestore,"businesses",id)),getDocsFromServer(collection(firestore,"businesses",id,"members")),...stateParts.map(part=>getDocFromServer(doc(firestore,"businesses",id,"state",part)))];
  const [cat,biz,members,...parts]=await Promise.allSettled(calls);
  if(!current(actor,g)||picker.value!==id)return;
  const data=cat.status==="fulfilled"&&cat.value.exists()?cat.value.data():null;
  const b=data?.businesses?.find(x=>x.id===id),meta=biz.status==="fulfilled"&&biz.value.exists()?biz.value.data():null;
  const owners=members.status==="fulfilled"?members.value.docs.filter(d=>{const v=d.data();return v.role==="owner"&&v.active===true&&v.businessId===id&&v.uid===d.id&&email(v.email)===email(meta?.ownerEmail)&&email(v.email)!=="";}):[];
  let profileOk=false,profileUnknown=members.status!=="fulfilled"||biz.status!=="fulfilled";
  if(owners.length===1){try{const p=await getDocFromServer(doc(firestore,"platform_users",owners[0].id));const v=p.exists()?p.data():null;profileOk=!!v&&v.active===true&&v.role==="business_user"&&v.businessId===id&&v.uid===owners[0].id&&email(v.email)===email(meta?.ownerEmail);}catch{profileUnknown=true;}}
  if(!current(actor,g)||picker.value!==id)return;
  const checks=[
   ["Registro en catálogo central",!!b,cat.status!=="fulfilled"],
   ["Documento de empresa",!!meta,biz.status!=="fulfilled"],
   ["Plan y vencimiento coincidentes",!!b&&!!meta&&!!data?.plans?.some(p=>p.id===meta.planId&&p.active!==false)&&b.planId===meta.planId&&b.nextPayment===meta.nextPayment&&/^\d{4}-\d{2}-\d{2}$/.test(meta.nextPayment||""),cat.status!=="fulfilled"||biz.status!=="fulfilled"],
   ["Propietario activo y vinculado",owners.length===1&&profileOk,profileUnknown],
   ["Acceso comercial habilitado",!!meta&&["Activo","Prueba"].includes(meta.status)&&meta.accessSuspended!==true&&meta.commercialHold!==true,biz.status!=="fulfilled"],
   ["Datos operativos inicializados",parts.every(r=>r.status==="fulfilled"&&r.value.exists()),parts.some(r=>r.status!=="fulfilled")]
  ];
  result.replaceChildren();const heading=node("h3",b?.name||meta?.name||id);heading.dataset.noTranslate="";result.append(heading);
  for(const row of checks)result.append(checkRow(...row));
  result.append(ui("p",checks.every(x=>x[1]&&!x[2])?"Preparación técnica verificada. Falta comprobar el inicio de sesión del propietario.":"Hay requisitos pendientes. No entregues el acceso sin revisarlos.","cloud-message"));
  result.append(ui("p","Esta revisión no modifica registros, no confirma pagos y no comprueba la contraseña del propietario.","muted"));
 }catch{if(current(actor,g))show("No se pudo consultar Firebase.");}finally{if(current(actor,g))refreshButton.disabled=false;}
}
function boot(){
 if(root||!$("saasOnboarding")||!window.SaaS)return;
 root=node("section","","panel");root.id="cloudOnboardingVerification";root.hidden=true;
 picker=node("select");picker.setAttribute("aria-label","Empresa");picker.addEventListener("change",()=>{generation++;refreshButton.disabled=false;show("Selecciona una empresa y verifica su preparación.");});
 result=node("div","","cloud-stack");refreshButton=button("Actualizar empresas",load);
 const actions=node("div","","cloud-actions");actions.append(refreshButton,button("Verificar preparación",verify));
 root.append(ui("h3","Verificación de alta en Firebase"),ui("p","Comprueba los requisitos antes de entregar el acceso a una empresa.","muted"),picker,actions,result);
 $("saasOnboarding").append(root);
 const refresh=()=>{const visible=admin()&&$("saasOnboarding").classList.contains("active");if(visible&&root.hidden){root.hidden=false;load();}else if(!visible&&!root.hidden){generation++;root.hidden=true;picker.replaceChildren();result.replaceChildren();refreshButton.disabled=false;}};
 new MutationObserver(refresh).observe($("saasOnboarding"),{attributes:true,attributeFilter:["class"]});
 new MutationObserver(refresh).observe(document.body,{attributes:true,attributeFilter:["data-sambrix-role"]});
 onAuthStateChanged(auth,()=>{generation++;root.hidden=true;picker.replaceChildren();result.replaceChildren();refreshButton.disabled=false;refresh();});
 installGuard();refresh();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
