/* Atomic public booking resolution, using cloud state rather than the browser's copy. */
import {auth,firestore} from "../firebase/firebase-core.js";
import {doc,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {safePublicIdentity} from "./client-identity-core.js?v=1";
import {available,durationOf} from "./client-booking-core.js?v=2.0.8";
const S=()=>window.SaaS,A=()=>window.App;
const permitted=()=>["owner","admin","manager","reception"].includes(S()?.session?.role)&&!!auth.currentUser&&S()?.pageAllowed?.("bookingInbox");
const tenant=()=>String(S()?.session?.businessId||"");
const stateRef=(id,name)=>doc(firestore,"businesses",id,"state",name);
const publicRef=(id,name,key)=>doc(firestore,"public_businesses",id,name,key);
const toast=s=>A()?.toast?.(s);
const clone=x=>JSON.parse(JSON.stringify(x));
let running=false;
function check(id,actor){if(!permitted()||tenant()!==id||auth.currentUser?.uid!==actor)throw Error("La sesión o empresa cambió.");}
function state(s,id){if(!s.exists()||s.data().businessId!==id||!s.data().payload)throw Error("El módulo operativo no está inicializado o tiene identidad incorrecta.");return clone(s.data().payload);}
function writeState(tx,ref,s,payload,id,actor){tx.update(ref,{businessId:id,payload,updatedAt:serverTimestamp(),updatedBy:auth.currentUser?.email||"",updatedByUid:actor,syncRevision:Number(s.data().syncRevision||0)+1});}
function slotMatches(s,requestId,uid,changeId=""){return s?.exists()&&s.data().bookingRequestId===requestId&&s.data().clientUid===uid&&(!changeId||s.data().changeRequestId===changeId);}
function availability(config,staff,schedule,ignore=""){
  const b=config.business||{},people=Array.isArray(config.barbers)?config.barbers:[];
  return {timezone:b.timezone||"",businessHours:{open:b.open,close:b.close},services:config.services||[],barbers:people.map(p=>({...p,schedule:(staff.employees||[]).find(e=>e.barberId===p.id)?.schedule||p.schedule})),busy:(schedule.appointments||[]).filter(a=>a.id!==ignore)};
}
async function resolve(requestId,kind,approve,reason="",automatic=false){
  if(running||!permitted())return false;const id=tenant(),actor=auth.currentUser.uid,cloud=window.SaaSCloudProduction;
  if(!id||!cloud?.isTenantReady?.(id)){if(!automatic)toast("Primero verifica la sincronización del negocio.");return false;}
  running=true;let dialog=null;if(!automatic){dialog=document.createElement("dialog");dialog.className="cloud-support-dialog";const p=document.createElement("p");p.textContent="Verificando y guardando la solicitud en Firebase…";dialog.append(p);document.body.append(dialog);dialog.addEventListener("cancel",e=>e.preventDefault());dialog.showModal();}
  try{
    await cloud.awaitTenantWrites(id);check(id,actor);
    await runTransaction(firestore,async tx=>{
      check(id,actor);
      const changeRef=kind==="change"?publicRef(id,"booking_change_requests",requestId):null;
      const changeSnap=changeRef?await tx.get(changeRef):null;
      if(changeRef&&!changeSnap.exists())throw Error("Solicitud de cambio no encontrada.");
      const change=changeSnap?.data(),rid=change?change.bookingRequestId:requestId;
      if(automatic&&(!change?.directAppointmentId||change.type!=="confirm"||!["owner","admin","manager"].includes(S()?.session?.role)))throw Error("La confirmación automática no está autorizada.");
      if(automatic&&change.status==="Aprobada")return;
      if(change?.directAppointmentId){
        if(change.status!=="Pendiente")throw Error("La solicitud ya fue resuelta.");
        if(!approve){tx.update(changeRef,{status:"Rechazada",reason,resolvedAt:new Date().toISOString()});return;}
        const sr=stateRef(id,"schedule"),cr=stateRef(id,"crm"),fr=stateRef(id,"config"),pr=stateRef(id,"staff"),accountRef=publicRef(id,"client_accounts",change.clientUid);
        const [ss,cs,fs,ps,account]=await Promise.all([sr,cr,fr,pr,accountRef].map(r=>tx.get(r)));
        check(id,actor);
        const schedule=state(ss,id),crm=state(cs,id),config=state(fs,id),staff=ps.exists()?state(ps,id):{};
        const clients=crm.clients.filter(c=>c.firebaseUid===change.clientUid&&(c.clientLinkVerified===true||c.id==="client_"+change.clientUid&&c.source==="App Cliente"));
        const appt=schedule.appointments.find(a=>a.id===change.directAppointmentId);
        if(clients.length!==1||!account.exists()||account.data().status!=="Activo"||account.data().clientId!==change.clientId||!appt||appt.clientId!==clients[0].id||appt.publicRequestId||!["Pendiente","Confirmada"].includes(appt.status)||appt.date!==change.oldDate||appt.time!==change.oldTime)throw Error("La cita cambió o no está vinculada a esta cuenta. Rechaza la solicitud y revisa la agenda.");
        if(change.type==="reschedule"){
          if(!available(availability(config,staff,schedule,appt.id),appt.serviceId,appt.barberId,change.newDate,change.newTime))throw Error("El nuevo horario está ocupado o fuera del turno.");
          appt.date=change.newDate;appt.time=change.newTime;
        }else if(change.type==="cancel")appt.status="Cancelada";
        else if(change.type==="confirm"){appt.status="Confirmada";}
        else throw Error("Tipo de solicitud inválido.");
        writeState(tx,sr,ss,schedule,id,actor);tx.update(changeRef,{status:"Aprobada",resolvedAt:new Date().toISOString()});return;
      }
      if(change&&change.status!=="Pendiente")throw Error("La solicitud ya fue resuelta.");
      const br=publicRef(id,"booking_requests",rid),bs=await tx.get(br);
      if(!bs.exists())throw Error("Reserva no encontrada.");
      const booking=bs.data();
      if(!change&&booking.status!=="Pendiente")throw Error("La reserva ya fue resuelta.");
      if(change&&(booking.status!=="Aprobada"||change.clientUid!==booking.clientUid||change.oldDate!==booking.date||change.oldTime!==booking.time))throw Error("La cita cambió desde la solicitud. Revísala antes de continuar.");
      const oldSlotRef=booking.slotId?publicRef(id,"booking_slots",booking.slotId):null;
      const newSlotRef=change?.newSlotId?publicRef(id,"booking_slots",change.newSlotId):null;
      const scheduleRef=stateRef(id,"schedule"),crmRef=stateRef(id,"crm"),configRef=stateRef(id,"config"),staffRef=stateRef(id,"staff");
      const [oldSlot,newSlot,ss,cs,conf,staffSnap]=await Promise.all([oldSlotRef?tx.get(oldSlotRef):null,newSlotRef?tx.get(newSlotRef):null,tx.get(scheduleRef),tx.get(crmRef),tx.get(configRef),tx.get(staffRef)]);
      check(id,actor);
      const at=new Date().toISOString();
      if(!approve){
        if(change){tx.update(changeRef,{status:"Rechazada",reason,resolvedAt:at});if(newSlotRef&&slotMatches(newSlot,rid,booking.clientUid,requestId))tx.delete(newSlotRef);}
        else{tx.update(br,{status:"Rechazada",reason,resolvedAt:at});if(oldSlotRef&&slotMatches(oldSlot,rid,booking.clientUid))tx.delete(oldSlotRef);}
        return;
      }
      const schedule=state(ss,id),crm=state(cs,id),config=state(conf,id),staff=staffSnap.exists()?state(staffSnap,id):{};
      if(!Array.isArray(schedule.appointments)||!Array.isArray(crm.clients))throw Error("Agenda o directorio inválido.");
      const linked=schedule.appointments.filter(a=>a.publicRequestId===rid);
      if(linked.length>1)throw Error("Hay citas duplicadas asociadas a esta reserva. Contacta a soporte.");
      if(change){
        const appt=linked[0];if(!appt||appt.status==="Finalizada"||appt.status==="Cancelada")throw Error("La cita vinculada no admite cambios.");
        if(change.type==="reschedule"){
          if(!newSlotRef||!slotMatches(newSlot,rid,booking.clientUid,requestId))throw Error("El nuevo horario no está reservado para esta solicitud.");
          if(!available(availability(config,staff,schedule,appt.id),appt.serviceId,appt.barberId,change.newDate,change.newTime))throw Error("El nuevo horario está ocupado o fuera del turno.");
          appt.date=change.newDate;appt.time=change.newTime;
          tx.update(br,{date:appt.date,time:appt.time,slotId:change.newSlotId,status:"Aprobada",resolvedAt:at});
          tx.update(newSlotRef,{status:"Aprobada"});
        }else if(change.type==="cancel"){appt.status="Cancelada";tx.update(br,{status:"Cancelada",resolvedAt:at});}
        else throw Error("Tipo de solicitud inválido.");
        if(oldSlotRef&&slotMatches(oldSlot,rid,booking.clientUid))tx.delete(oldSlotRef);
        writeState(tx,scheduleRef,ss,schedule,id,actor);tx.update(changeRef,{status:"Aprobada",resolvedAt:at});return;
      }
      if(linked.length)throw Error("Ya existe una cita vinculada. Requiere conciliación antes de aprobar.");
      if(!oldSlotRef||!slotMatches(oldSlot,rid,booking.clientUid))throw Error("La reserva no tiene un bloqueo válido. Contacta a soporte.");
      const service=config.services?.find(x=>x.id===booking.serviceId);
      if(!service||!durationOf(service)||!Number.isFinite(Number(service.price))||Number(service.price)<0)throw Error("El servicio no tiene precio o duración válidos.");
      if(!available(availability(config,staff,schedule),booking.serviceId,booking.barberId,booking.date,booking.time))throw Error("El horario ya no está disponible.");
      if(typeof booking.clientUid!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(booking.clientUid)||booking.clientId!=="client_"+booking.clientUid||!safePublicIdentity(booking.name,booking.phone))throw Error("La solicitud no tiene una identidad de cliente válida. Contacta a soporte.");
      let client=crm.clients.find(c=>c.firebaseUid===booking.clientUid);
      const clientId=booking.clientId||"client_"+booking.clientUid;
      const phone=String(booking.phone).replace(/\D/g,"");
      const matches=crm.clients.filter(c=>String(c.phone||"").replace(/\D/g,"")===phone);
      if(matches.some(c=>c.id!==client?.id)||client&&String(client.phone||"").replace(/\D/g,"")!==phone)throw Error("El teléfono corresponde a una ficha existente o en conflicto. Verifica y vincula la cuenta desde Clientes antes de aprobar.");
      if(!client){const same=crm.clients.find(c=>c.id===clientId);if(same)throw Error("Identidad de cliente en conflicto. Contacta a soporte.");client={id:clientId,firebaseUid:booking.clientUid,clientLinkVerified:false,source:"App Cliente",name:booking.name||"Cliente",phone:booking.phone||"",email:"",businessId:id,branchId:booking.branchId||config.meta?.branchId||"",points:0,visits:0,lastVisit:""};crm.clients.push(client);writeState(tx,crmRef,cs,crm,id,actor);}
      const appt={id:"public_"+rid,clientId:client.id,serviceId:booking.serviceId,barberId:booking.barberId,date:booking.date,time:booking.time,status:"Confirmada",note:booking.note||"",duration:durationOf(service),price:Number(service.price),businessId:id,branchId:booking.branchId||config.meta?.branchId||"",source:"SAMBRIX Client",publicRequestId:rid,createdAt:at};
      if(schedule.appointments.some(a=>a.id===appt.id))throw Error("Identificador de cita duplicado.");
      schedule.appointments.push(appt);writeState(tx,scheduleRef,ss,schedule,id,actor);
      tx.update(br,{status:"Aprobada",appointmentId:appt.id,resolvedAt:at});tx.update(oldSlotRef,{status:"Aprobada"});
    });
    if(tenant()!==id||auth.currentUser?.uid!==actor)return;
    void window.SambrixPush?.notifyClientResponse?.(id,kind,requestId,auth.currentUser);
    if(!automatic)toast(approve?"Solicitud aprobada en Firebase.":"Solicitud rechazada en Firebase.");
    try{await cloud.refreshTenant(id);if(tenant()===id)await window.NexoPublicCloud?.publishCurrentAvailability?.();}catch(e){console.warn("[SAMBRIX refresh after booking]",e);if(!automatic)toast("La solicitud se guardó. Actualiza la agenda antes de continuar.");}
    return true;
  }catch(e){console.warn("[SAMBRIX booking resolution]",e);if(!automatic)toast(e?.code==="permission-denied"?"Firebase no autorizó la operación. Revisa permisos.":e?.message||"No se pudo resolver la solicitud.");return false;}finally{dialog?.close();dialog?.remove();running=false;}
}

/* Keep the actual business calendar and the booking inbox on the same tenant-scoped
   response stream. Only an authenticated manager reconciles attendance; changing
   dates or cancelling always requires an explicit decision. */
let inboxScope="",received=false;
const attempted=new Set();
const scope=()=>tenant()+":"+String(auth.currentUser?.uid||"");
const rows=()=>permitted()&&received&&inboxScope===scope()?(S()?.bookingChangeInbox||[]):[];
const node=(tag,t="",cls="")=>{const n=document.createElement(tag);n.textContent=t;n.className=cls;return n;};
const directAllowed=()=>["owner","admin","manager"].includes(S()?.session?.role);
function matched(a,r){
  if(!a||!r.directAppointmentId||a.id!==r.directAppointmentId||a.date!==r.oldDate||a.time!==r.oldTime||a.publicRequestId)return false;
  return (A()?.db?.clients||[]).some(c=>c.id===a.clientId&&c.firebaseUid===r.clientUid&&(c.clientLinkVerified===true||c.id==="client_"+r.clientUid&&c.source==="App Cliente"));
}
function attendanceLabel(a){
  if(!["Pendiente","Confirmada","Finalizada"].includes(a.status))return "";
  return rows().some(r=>r.type==="confirm"&&["Aprobada","Pendiente"].includes(r.status)&&matched(a,r))?"Asistencia confirmada por el cliente":"";
}
function makeRow(r,legacy=false){
  const booking=legacy?null:(S()?.bookingInbox||[]).find(x=>x.id===r.bookingRequestId);
  const app=(A()?.db?.appointments||[]).find(x=>x.id===(r.directAppointmentId||r.appointmentId));
  const client=(A()?.db?.clients||[]).find(x=>x.id===app?.clientId&&(!r.directAppointmentId||x.firebaseUid===r.clientUid));
  const item=node("div","","row booking-request"),copy=node("div"),actions=node("div","","manage-actions");
  if(!legacy)item.dataset.clientResponseId=r.id;
  const title=r.type==="confirm"?"Asistencia confirmada por el cliente":r.type==="cancel"?"Cancelar":"Reprogramar";
  copy.append(node("strong",title),node("small",(legacy?r.clientName:booking?.name||client?.name)||"Cliente"),node("small",[r.oldDate,r.oldTime].filter(Boolean).join(" ")+(r.type==="reschedule"?" → "+r.newDate+" "+r.newTime:"")));
  if(r.type==="confirm")copy.append(node("small","Confirmación recibida; falta registrar en la agenda.","muted"));
  const allow=legacy?(S()?.session?.role!=="guest"&&S()?.canWriteDomain?.("schedule")!==false):permitted()&&(!r.directAppointmentId||directAllowed());
  if(allow)for(const [label,yes,cls] of [[r.type==="confirm"?"Registrar asistencia":"Aprobar",true,"primary"],["Rechazar",false,"danger"]]){
    const btn=node("button",label,"btn "+cls+" tiny");btn.type="button";
    btn.onclick=()=>legacy?(yes?A().approveClientRequest(r.id):A().rejectClientRequest(r.id)):(yes?S().approveBookingChange(r.id):S().rejectBookingChange(r.id));actions.append(btn);
  }
  item.append(copy,actions);return item;
}
function renderAgenda(){
  if(!tenant()||!permitted())return false;
  const page=document.getElementById("citas"),list=document.getElementById("appointmentList");if(!page||!list)return false;
  let root=document.getElementById("agendaRequests20");
  if(!root){root=node("div","","panel");root.id="agendaRequests20";page.insertBefore(root,list);}
  const local=(A()?.db?.clientRequests||[]).filter(r=>r.status==="Pendiente"),cloudRows=rows().filter(r=>r.status==="Pendiente"),all=local.length+cloudRows.length;
  const head=node("div","","panel-head"),copy=node("div");copy.append(node("span","SOLICITUDES DEL CLIENTE","tag"),node("h3","Respuestas y solicitudes de citas"));head.append(copy,node("strong",all+" pendientes"));
  root.replaceChildren(head);
  if(!all)root.append(node("div",received&&inboxScope===scope()?"No hay solicitudes pendientes.":"Sincronizando respuestas del cliente…","muted"));
  for(const r of cloudRows)root.append(makeRow(r));
  for(const r of local)root.append(makeRow(r,true));
  window.SambrixLanguage?.refresh?.();return true;
}
function updateAgenda(){A()?.renderAppointments?.();renderAgenda();}
async function pump(){
  if(running||!directAllowed()||!permitted()||!window.SaaSCloudProduction?.isTenantReady?.(tenant()))return;
  const r=rows().find(r=>r.directAppointmentId&&r.type==="confirm"&&r.status==="Pendiente"&&!attempted.has(scope()+":"+r.id)&&matched((A()?.db?.appointments||[]).find(a=>a.id===r.directAppointmentId),r));
  if(!r)return;
  // Retry after reconnect/reload, or show the manual register action for conflicts.
  attempted.add(scope()+":"+r.id);await resolve(r.id,"change",true,"",true);
  updateAgenda();
}
function watchResponses(){
  const api=S(),id=tenant(),actor=auth.currentUser?.uid;
  if(api.bookingChangeUnsub){try{api.bookingChangeUnsub()}catch{}api.bookingChangeUnsub=null;}
  const next=scope();if(inboxScope!==next){api.bookingChangeInbox=[];received=false;attempted.clear();}
  inboxScope=next;
  if(!id||!actor||!window.NexoPublicCloud?.watchBookingChangeRequests||!permitted()){received=false;api.bookingChangeInbox=[];return;}
  api.bookingChangeUnsub=NexoPublicCloud.watchBookingChangeRequests(id,data=>{
    if(scope()!==next||tenant()!==id||auth.currentUser?.uid!==actor)return;
    api.bookingChangeInbox=data;received=true;api.renderBookingInbox();updateAgenda();void pump();
  });
}

function boot(){if(!S()||!A())return;
  S().canManageBookingInbox=permitted;
  window.SambrixBookingResponses={renderAgenda,attendanceLabel};
  S().watchBookingChanges=watchResponses;
  // The regular business watcher starts on tenant switch, and this also covers an already-open session.
  setInterval(()=>{if(!permitted())return;if(inboxScope!==scope()||!S().bookingChangeUnsub)watchResponses();void pump();},1000);
  // Render both public-request and direct-appointment replies with text nodes (never interpolate client data into HTML).
  S().renderBookingChangeInbox=function(){
    const box=document.getElementById("bookingInboxList");if(!box)return;
    box.querySelector("[data-direct-inbox]")?.remove();
    const list=rows().filter(r=>r.status==="Pendiente");if(!list.length)return;
    const node=(tag,t="",cls="")=>{const n=document.createElement(tag);n.textContent=t;n.className=cls;return n;};
    const section=node("section");section.dataset.directInbox="";section.append(node("h3","Solicitudes sobre citas confirmadas","permission-note"));
    for(const r of list){
      const booking=(S().bookingInbox||[]).find(x=>x.id===r.bookingRequestId);
      const appt=(A().db?.appointments||[]).find(x=>x.id===r.directAppointmentId);
      const client=(A().db?.clients||[]).find(x=>x.id===appt?.clientId&&x.firebaseUid===r.clientUid);
      const item=node("div","","row booking-request"),copy=node("div"),actions=node("div","","manage-actions");
      copy.append(node("strong",(r.type==="confirm"?"Confirmar asistencia":r.type==="cancel"?"Cancelar":"Reprogramar")+" · "+(booking?.name||client?.name||"Cliente")),node("small",[r.oldDate,r.oldTime].join(" ")+(r.type==="reschedule"?" → "+r.newDate+" "+r.newTime:"")));
      if(r.directAppointmentId)copy.append(node("small","Cita agendada por el negocio","muted"));
      if(permitted()&&(!r.directAppointmentId||["owner","admin","manager"].includes(S()?.session?.role)))for(const [label,yes,cls] of [[r.type==="confirm"?"Recibido":"Aprobar",true,"primary"],["Rechazar",false,"danger"]]){
        const btn=node("button",label,"btn "+cls+" tiny");btn.type="button";btn.onclick=()=>{if(yes)S().approveBookingChange(r.id);else S().rejectBookingChange(r.id);};actions.append(btn);
      }
      item.append(copy,actions);section.append(item);
    }
    box.append(section);
  };
  S().approvePublicBooking=id=>resolve(id,"booking",true);
  S().rejectPublicBooking=id=>{if(!permitted())return;const why=prompt("Motivo del rechazo (opcional)","");if(why!==null)resolve(id,"booking",false,why.slice(0,500));};
  S().approveBookingChange=id=>resolve(id,"change",true);
  S().rejectBookingChange=id=>{if(!permitted())return;const why=prompt("Motivo del rechazo (opcional)","");if(why!==null)resolve(id,"change",false,why.slice(0,500));};
  // Old reconciliation could overwrite a transaction with an outdated local copy.
  S().reconcilePublicBookings=()=>false;
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
