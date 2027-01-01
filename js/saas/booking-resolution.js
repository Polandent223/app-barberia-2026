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
const terminalStatus=s=>["Finalizada","Cancelada","Rechazada"].includes(s);
const obsoleteReason=s=>s==="Finalizada"?"La cita ya fue finalizada. La solicitud quedó cerrada.":s==="Cancelada"?"La cita ya fue cancelada. La solicitud quedó cerrada.":s==="Rechazada"?"La reserva ya fue rechazada. La solicitud quedó cerrada.":"La cita cambió desde la solicitud. Puedes solicitar otro horario si la cita sigue vigente.";
const datesChanged=(r,a)=>r.oldDate!==a.date||r.oldTime!==a.time;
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
    const decision=await runTransaction(firestore,async tx=>{
      check(id,actor);
      const changeRef=kind==="change"?publicRef(id,"booking_change_requests",requestId):null;
      const changeSnap=changeRef?await tx.get(changeRef):null;
      if(changeRef&&!changeSnap.exists())throw Error("Solicitud de cambio no encontrada.");
      const change=changeSnap?.data(),rid=change?change.bookingRequestId:requestId;
      const autoObsolete=automatic==="obsolete";
      if(automatic&&!autoObsolete&&(!change?.directAppointmentId||change.type!=="confirm"||!["owner","admin","manager"].includes(S()?.session?.role)))throw Error("La confirmación automática no está autorizada.");
      if(autoObsolete&&(!change||change.directAppointmentId&&!directAllowed()))throw Error("La conciliación automática no está autorizada.");
      if(automatic&&change?.status!=="Pendiente")return "noop";
      if(change?.directAppointmentId){
        if(change.status!=="Pendiente")throw Error("La solicitud ya fue resuelta.");
        if(!approve&&!autoObsolete){tx.update(changeRef,{status:"Rechazada",reason:reason||"Solicitud rechazada por el negocio.",resolvedAt:new Date().toISOString()});return "rejected";}
        const sr=stateRef(id,"schedule"),cr=stateRef(id,"crm"),fr=stateRef(id,"config"),pr=stateRef(id,"staff"),accountRef=publicRef(id,"client_accounts",change.clientUid);
        const [ss,cs,fs,ps,account]=await Promise.all([sr,cr,fr,pr,accountRef].map(r=>tx.get(r)));
        check(id,actor);
        const schedule=state(ss,id),crm=state(cs,id),config=state(fs,id),staff=ps.exists()?state(ps,id):{};
        const clients=crm.clients.filter(c=>c.firebaseUid===change.clientUid&&(c.clientLinkVerified===true||c.id==="client_"+change.clientUid&&c.source==="App Cliente"));
        const appt=schedule.appointments.find(a=>a.id===change.directAppointmentId);
        const identity=clients.length===1&&account.exists()&&account.data().status==="Activo"&&account.data().clientId===change.clientId&&(!appt||appt.clientId===clients[0].id&&!appt.publicRequestId);
        if(!identity){if(autoObsolete)return "noop";throw Error("La cita no está vinculada a esta cuenta. Rechaza la solicitud y revisa la agenda.");}
        if(!appt||terminalStatus(appt.status)||datesChanged(change,appt)){
          tx.update(changeRef,{status:"Rechazada",reason:obsoleteReason(appt?.status),resolvedAt:new Date().toISOString()});return "obsolete";
        }
        if(autoObsolete)return "noop";
        if(!["Pendiente","Confirmada"].includes(appt.status))throw Error("La cita no admite cambios. Puedes rechazar la solicitud.");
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
      const booking=bs.exists()?bs.data():null;
      const newSlotRef=change?.newSlotId?publicRef(id,"booking_slots",change.newSlotId):null;
      const newSlot=newSlotRef?await tx.get(newSlotRef):null;
      const rejectChange=why=>{
        check(id,actor);
        tx.update(changeRef,{status:"Rechazada",reason:why,resolvedAt:new Date().toISOString()});
        // Release only the tentative hold belonging to this exact request, never an approved slot.
        if(newSlotRef&&newSlot?.data()?.status==="CambioPendiente"&&slotMatches(newSlot,rid,change.clientUid,requestId)&&booking?.slotId!==change.newSlotId)tx.delete(newSlotRef);
      };
      if(change){
        // Rejection must remain possible even after the original appointment changes or closes.
        if(!approve&&!autoObsolete){rejectChange(reason||"Solicitud rechazada por el negocio.");return "rejected";}
        if(!booking){rejectChange("La reserva original ya no está disponible.");return "obsolete";}
        if(change.clientUid!==booking.clientUid||change.clientId!==booking.clientId){if(autoObsolete)return "noop";throw Error("La solicitud no coincide con la cuenta de la reserva. Puedes rechazarla.");}
        if(terminalStatus(booking.status)||datesChanged(change,booking)){rejectChange(obsoleteReason(booking.status));return "obsolete";}
        if(booking.status!=="Aprobada"){if(autoObsolete)return "noop";throw Error("La reserva no admite cambios. Puedes rechazar la solicitud.");}
      }
      if(!booking)throw Error("Reserva no encontrada.");
      if(!change&&booking.status!=="Pendiente")throw Error("La reserva ya fue resuelta.");
      const oldSlotRef=booking.slotId?publicRef(id,"booking_slots",booking.slotId):null;
      const scheduleRef=stateRef(id,"schedule"),crmRef=stateRef(id,"crm"),configRef=stateRef(id,"config"),staffRef=stateRef(id,"staff");
      const [oldSlot,ss,cs,conf,staffSnap]=await Promise.all([oldSlotRef?tx.get(oldSlotRef):null,tx.get(scheduleRef),tx.get(crmRef),tx.get(configRef),tx.get(staffRef)]);
      check(id,actor);
      const at=new Date().toISOString();
      if(!approve&&!autoObsolete){
        tx.update(br,{status:"Rechazada",reason,resolvedAt:at});if(oldSlotRef&&slotMatches(oldSlot,rid,booking.clientUid))tx.delete(oldSlotRef);
        return "rejected";
      }
      const schedule=state(ss,id),crm=state(cs,id),config=state(conf,id),staff=staffSnap.exists()?state(staffSnap,id):{};
      if(!Array.isArray(schedule.appointments)||!Array.isArray(crm.clients))throw Error("Agenda o directorio inválido.");
      const linked=schedule.appointments.filter(a=>a.publicRequestId===rid);
      if(linked.length>1)throw Error("Hay citas duplicadas asociadas a esta reserva. Contacta a soporte.");
      if(change){
        const appt=linked[0];
        if(appt&&(terminalStatus(appt.status)||datesChanged(change,appt))){rejectChange(obsoleteReason(appt.status));return "obsolete";}
        if(autoObsolete)return "noop";
        if(!appt||!["Pendiente","Confirmada"].includes(appt.status))throw Error("La cita vinculada no admite cambios. Puedes rechazar la solicitud.");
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
    if(decision==="noop")return false;
    void window.SambrixPush?.notifyClientResponse?.(id,kind,requestId,auth.currentUser);
    if(!automatic)toast(decision==="obsolete"?"Solicitud cerrada: la cita cambió o ya no está vigente.":approve?"Solicitud aprobada en Firebase.":"Solicitud rechazada en Firebase.");
    try{await cloud.refreshTenant(id);if(tenant()===id)await window.NexoPublicCloud?.publishCurrentAvailability?.();}catch(e){console.warn("[SAMBRIX refresh after booking]",e);if(!automatic)toast("La solicitud se guardó. Actualiza la agenda antes de continuar.");}
    return true;
  }catch(e){console.warn("[SAMBRIX booking resolution]",e);if(!automatic)toast(e?.code==="permission-denied"?"Firebase no autorizó la operación. Revisa permisos.":e?.message||"No se pudo resolver la solicitud.");return false;}finally{dialog?.close();dialog?.remove();running=false;}
}

/* Keep the actual business calendar and the booking inbox on the same tenant-scoped
   response stream. Only an authenticated manager reconciles attendance; changing
   dates or cancelling always requires an explicit decision. */
let inboxScope="",received=false,bookingsReceived=false;
const streams={booking:{field:"bookingInbox",unsub:"bookingInboxUnsub",watch:"watchPublicBookingRequests",retry:0,seq:0,error:false},change:{field:"bookingChangeInbox",unsub:"bookingChangeUnsub",watch:"watchBookingChangeRequests",retry:0,seq:0,error:false}};
const activeScope=()=>permitted()&&tenant()&&S()?.getContext?.()?.businessId===tenant()&&window.FirebaseBridge?.user?.uid===auth.currentUser?.uid?scope():"";
const bookingRows=()=>activeScope()===inboxScope&&!!inboxScope&&bookingsReceived?(S()?.bookingInbox||[]):[];
let lastRebuild=0,lastRefresh=0,refreshing=null;
const attempted=new Set(),staleAttempts=new Map();
const scope=()=>tenant()+":"+String(auth.currentUser?.uid||"");
const rows=()=>activeScope()===inboxScope&&!!inboxScope&&received?(S()?.bookingChangeInbox||[]):[];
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
function makeBookingRow(r){
  const item=node("div","","row booking-request"),copy=node("div"),actions=node("div","","manage-actions");
  item.dataset.publicBookingId=r.id;
  const db=A()?.db;
  const service=db?.services?.find(x=>x.id===r.serviceId),person=db?.barbers?.find(x=>x.id===r.barberId);
  copy.append(node("strong","Nueva reserva · "+(r.name||"Cliente")),node("small",[r.date,r.time].filter(Boolean).join(" · ")),node("small",[service?.name,person?.name].filter(Boolean).join(" · ")));
  for(const [label,yes,cls] of [["Aprobar",true,"primary"],["Rechazar",false,"danger"]]){
    const btn=node("button",label,"btn "+cls+" tiny");btn.type="button";
    btn.onclick=()=>yes?S().approvePublicBooking(r.id):S().rejectPublicBooking(r.id);actions.append(btn);
  }
  item.append(copy,actions);return item;
}
function syncStatus(){
  if(streams.booking.error||streams.change.error)return "No se pudieron sincronizar las solicitudes. Pulsa Actualizar avisos para reintentar.";
  if(!received||!bookingsReceived)return "Sincronizando solicitudes del cliente…";
  return "";
}
function paintSyncStatus(){
  const box=document.getElementById("notificationsList");if(!box)return;
  box.parentElement.querySelector("#businessRequestSync")?.remove();
  const msg=activeScope()?syncStatus():"";
  if(msg){const n=node("p",msg,"muted");n.id="businessRequestSync";box.before(n);}
}
function renderAgenda(){
  if(!activeScope()){document.getElementById("agendaRequests20")?.remove();return false;}
  const page=document.getElementById("citas"),list=document.getElementById("appointmentList");if(!page||!list)return false;
  let root=document.getElementById("agendaRequests20");
  if(!root){root=node("div","","panel");root.id="agendaRequests20";page.insertBefore(root,list);}
  const local=(A()?.db?.clientRequests||[]).filter(r=>r.status==="Pendiente"),cloudRows=rows().filter(r=>r.status==="Pendiente"),newBookings=bookingRows().filter(r=>r.status==="Pendiente"),all=local.length+cloudRows.length+newBookings.length;
  const head=node("div","","panel-head"),copy=node("div");copy.append(node("span","SOLICITUDES DEL CLIENTE","tag"),node("h3","Respuestas y solicitudes de citas"));head.append(copy,node("strong",all+" pendientes"));
  root.replaceChildren(head);
  const status=syncStatus();
  if(status||!all)root.append(node("div",status||"No hay solicitudes pendientes.","muted"));
  for(const r of newBookings)root.append(makeBookingRow(r));
  for(const r of cloudRows)root.append(makeRow(r));
  for(const r of local)root.append(makeRow(r,true));
  window.SambrixLanguage?.refresh?.();return true;
}
function updateAgenda(){A()?.renderAppointments?.();renderAgenda();decorateCancellation();}
/* A business may cancel an open appointment without asking a customer to cancel it.
   Preserve receipts, identity and slot ownership; close obsolete requests via the same resolver. */
async function cancelAppointment(appointmentId){
  if(running||!permitted()||!S()?.canWriteDomain?.("schedule"))return false;
  const id=tenant(),actor=auth.currentUser.uid,cloud=window.SaaSCloudProduction;
  if(!cloud?.isTenantReady?.(id)){toast("Primero verifica la sincronización del negocio.");return false;}
  const current=(A()?.db?.appointments||[]).find(a=>a.id===appointmentId);
  if(!current||!["Pendiente","Confirmada"].includes(current.status)||current.finalizedAccountingAt){toast("Solo se pueden cancelar citas pendientes o confirmadas sin cobro.");return false;}
  if(!confirm("¿Cancelar esta cita sin registrar un cobro?"))return false;
  running=true;
  try{
    await cloud.awaitTenantWrites(id);check(id,actor);
    const requestId=await runTransaction(firestore,async tx=>{
      check(id,actor);
      const [sr,cr,fr]=["schedule","crm","finance"].map(n=>stateRef(id,n));
      const [ss,cs,fs]=await Promise.all([sr,cr,fr].map(r=>tx.get(r)));
      const schedule=state(ss,id),crm=state(cs,id),finance=state(fs,id),a=schedule.appointments.find(x=>x.id===appointmentId);
      if(!a||!["Pendiente","Confirmada"].includes(a.status)||a.finalizedAccountingAt||a.businessId&&a.businessId!==id||(finance.sales||[]).some(x=>x.appointmentId===a.id)||(finance.cash||[]).some(x=>x.appointmentId===a.id))throw Error("La cita ya está cerrada o tiene un cobro. No se cambió su historial.");
      let br=null,b=null,slotRef=null,slot=null;
      if(a.publicRequestId){
        br=publicRef(id,"booking_requests",a.publicRequestId);
        const bs=await tx.get(br);b=bs.exists()?bs.data():null;
        const client=crm.clients.find(x=>x.id===a.clientId);
        if(!b||!client||b.appointmentId!==a.id||b.clientUid!==client.firebaseUid||!["Aprobada","Cancelada"].includes(b.status))throw Error("La reserva pública no está conciliada; no se modificó la cita.");
        if(b.slotId){slotRef=publicRef(id,"booking_slots",b.slotId);slot=await tx.get(slotRef);}
      }
      check(id,actor);
      const at=new Date().toISOString();
      a.status="Cancelada";writeState(tx,sr,ss,schedule,id,actor);
      if(br&&b.status==="Aprobada"){tx.update(br,{status:"Cancelada",resolvedAt:at});if(slotRef&&slot?.data()?.status==="Aprobada"&&slotMatches(slot,a.publicRequestId,b.clientUid))tx.delete(slotRef);}
      return a.publicRequestId||"";
    });
    if(tenant()!==id||auth.currentUser?.uid!==actor)return true;
    if(requestId)void window.SambrixPush?.notifyClientResponse?.(id,"booking",requestId,auth.currentUser);
    toast("Cita cancelada. No se generó ningún cobro.");
    try{await cloud.refreshTenant(id);if(tenant()===id)await window.NexoPublicCloud?.publishCurrentAvailability?.();}catch(e){console.warn("[SAMBRIX cancel refresh]",e);}
    return true;
  }catch(e){toast(e?.code==="permission-denied"?"Firebase no autorizó la cancelación. Verifica permisos.":e.message||"No se pudo cancelar la cita.");return false;}
  finally{running=false;updateAgenda();void pump();}
}
function decorateCancellation(){
  if(!permitted()||!S()?.canWriteDomain?.("schedule"))return;
  const list=document.getElementById("appointmentList");if(!list)return;
  for(const a of A()?.db?.appointments||[]){
    if(!["Pendiente","Confirmada"].includes(a.status)||a.finalizedAccountingAt)continue;
    const row=[...list.querySelectorAll("[data-business-appointment-id]")].find(e=>e.dataset.businessAppointmentId===a.id)||
      [...list.querySelectorAll("button")].find(e=>e.getAttribute("onclick")==="App.finishAppointment('"+a.id+"')")?.closest(".row");
    const actions=row?.querySelector(".manage-actions");if(!actions||actions.querySelector("[data-cancel-appointment]"))continue;
    const btn=node("button","Cancelar cita","btn danger tiny");btn.type="button";btn.dataset.cancelAppointment=a.id;btn.dataset.uiLabel="";btn.onclick=()=>void cancelAppointment(a.id);actions.append(btn);
  }
}

function locallyObsolete(r){
  const appts=A()?.db?.appointments||[];
  if(r.directAppointmentId){if(!directAllowed())return false;const a=appts.find(x=>x.id===r.directAppointmentId);return !!a&&(terminalStatus(a.status)||datesChanged(r,a));}
  const b=(S()?.bookingInbox||[]).find(x=>x.id===r.bookingRequestId&&x.clientUid===r.clientUid);
  const a=appts.find(x=>x.publicRequestId===r.bookingRequestId);
  return !!(b&&(terminalStatus(b.status)||datesChanged(r,b))||a&&(terminalStatus(a.status)||datesChanged(r,a)));
}
async function pump(){
  if(running||!permitted()||!window.SaaSCloudProduction?.isTenantReady?.(tenant()))return;
  const now=Date.now(),stale=rows().find(r=>r.status==="Pendiente"&&locallyObsolete(r)&&(staleAttempts.get(scope()+":"+r.id)||0)<now-30000);
  if(stale){staleAttempts.set(scope()+":"+stale.id,now);await resolve(stale.id,"change",false,"","obsolete");updateAgenda();return;}
  if(!directAllowed())return;
  const r=rows().find(r=>r.directAppointmentId&&r.type==="confirm"&&r.status==="Pendiente"&&!attempted.has(scope()+":"+r.id)&&matched((A()?.db?.appointments||[]).find(a=>a.id===r.directAppointmentId),r));
  if(!r)return;
  // Retry after reconnect/reload, or show the manual register action for conflicts.
  attempted.add(scope()+":"+r.id);await resolve(r.id,"change",true,"",true);
  updateAgenda();
}
function stopStream(api,stream){
  if(api[stream.unsub]){try{api[stream.unsub]()}catch{}api[stream.unsub]=null;}
  stream.seq++;stream.retry=0;stream.error=false;
}
function ensureScope(){
  const api=S(),next=activeScope();
  if(next===inboxScope)return next;
  for(const stream of Object.values(streams)){stopStream(api,stream);api[stream.field]=[];}
  inboxScope=next;received=false;bookingsReceived=false;attempted.clear();staleAttempts.clear();
  window.NexoPublicCloud?.clearBusinessNoticeStreams?.();lastRebuild=0;lastRefresh=0;
  renderAgenda();paintSyncStatus();
  return next;
}
function acceptRows(kind,next,data){
  if(activeScope()!==next||inboxScope!==next)return;
  const stream=streams[kind];stream.seq++;stream.error=false;stream.retry=0;
  S()[stream.field]=data;
  if(kind==="booking")bookingsReceived=true;else received=true;
  S().renderBookingInbox();updateAgenda();paintSyncStatus();void pump();
}
function watchStream(kind){
  const api=S(),next=ensureScope(),stream=streams[kind],cloud=window.NexoPublicCloud;
  if(!next||!cloud?.[stream.watch]||api[stream.unsub]||stream.retry>Date.now())return;
  const id=tenant();
  const failure=e=>{
    if(activeScope()!==next||inboxScope!==next)return;
    stopStream(api,stream);stream.error=true;stream.retry=Date.now()+5000;
    renderAgenda();paintSyncStatus();
  };
  try{api[stream.unsub]=cloud[stream.watch](id,data=>acceptRows(kind,next,data),failure);}
  catch(e){failure(e);}
}
function watchResponses(){watchStream("change");}
function watchBookings(){watchStream("booking");watchResponses();}
async function refreshRequests(){
  const next=ensureScope(),cloud=window.NexoPublicCloud;
  if(!next||!cloud?.refreshBusinessRequests)return false;
  if(refreshing?.scope===next)return refreshing.promise;
  lastRefresh=Date.now();const id=tenant(),task={scope:next,promise:null};
  task.promise=Promise.allSettled(Object.entries(streams).map(async ([kind,stream])=>{
    const seq=stream.seq;
    try{
      await cloud.refreshBusinessRequests(id,kind,data=>{
        if(stream.seq===seq||!S()[stream.unsub])acceptRows(kind,next,data);
      });
    }catch(e){
      if(activeScope()===next&&inboxScope===next&&stream.seq===seq){stream.error=true;console.warn("[SAMBRIX refresh requests]",e?.code||e?.message);}
      throw e;
    }
  })).then(results=>{
    if(activeScope()===next&&inboxScope===next){
      renderAgenda();paintSyncStatus();S().renderNotifications();watchBookings();
    }
    return results.every(r=>r.status==="fulfilled");
  }).finally(()=>{if(refreshing===task)refreshing=null;});
  refreshing=task;return task.promise;
}

function boot(){if(!S()||!A())return;
  S().canManageBookingInbox=permitted;
  window.SambrixBookingResponses={renderAgenda,attendanceLabel};
  A().cancelAppointment=cancelAppointment;
  const renderAppointments=A().renderAppointments;
  if(renderAppointments)A().renderAppointments=function(...args){const result=renderAppointments.apply(this,args);decorateCancellation();return result;};
  S().watchBookingChanges=watchResponses;
  S().watchBookingInbox=watchBookings;
  const oldRenderInbox=S().renderBookingInbox;
  S().renderBookingInbox=function(...args){ensureScope();return oldRenderInbox.apply(this,args);};
  const oldRenderNotifications=S().renderNotifications;
  S().renderNotifications=function(...args){const result=oldRenderNotifications.apply(this,args);paintSyncStatus();return result;};
  // Auth restoration can happen after the original startup timer. Keep both
  // inboxes connected for the verified user/tenant, not just at page load.
  setInterval(()=>{
    watchBookings();if(!activeScope())return;
    if(Date.now()-lastRebuild>5000){lastRebuild=Date.now();try{window.NexoPublicCloud?.rebuildBusinessNotices?.(tenant());}catch(e){console.warn("[SAMBRIX notices]",e?.code||e?.message);}}
    if((!received||!bookingsReceived||streams.booking.error||streams.change.error)&&document.visibilityState==="visible"&&Date.now()-lastRefresh>30000)void refreshRequests();
    decorateCancellation();void pump();
  },1000);
  document.getElementById("generateNotificationsBtn")?.addEventListener("click",()=>{void refreshRequests();});
  window.addEventListener("online",()=>{void refreshRequests();});
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&activeScope())void refreshRequests();});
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
