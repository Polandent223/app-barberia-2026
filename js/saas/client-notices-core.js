/* Account-scoped in-app notices derived from verified booking/account data.
   Read markers are local to this device; no private content is persisted. */
export const closedStatus=s=>["Finalizada","Cancelada","Rechazada"].includes(s);
const activeStatus=s=>["Aprobada","Confirmada"].includes(s);
const sortKey=r=>String(r.date||"")+" "+String(r.time||"");
const durationOf=v=>Number.isInteger(Number(v))&&Number(v)>0&&Number(v)<=720?Number(v):0;
export function appointmentRows(bookings,direct,data){
 const rows=[...bookings.map(r=>{
  const s=data?.services?.find(x=>x.id===r.serviceId),p=data?.barbers?.find(x=>x.id===r.barberId);
  return {kind:"request",r,key:"request:"+r.id,service:s?.name||"Servicio",professional:p?.name||"Profesional",duration:durationOf(r.duration)||durationOf(s?.duration)};
 }),...direct.map(r=>({kind:"direct",r,key:"direct:"+r.id,service:r.service||"Servicio",professional:r.professional||"Profesional",duration:durationOf(r.duration)}))];
 return rows.sort((a,b)=>Number(closedStatus(a.r.status))-Number(closedStatus(b.r.status))||(closedStatus(a.r.status)?sortKey(b.r).localeCompare(sortKey(a.r)):sortKey(a.r).localeCompare(sortKey(b.r))));
}
export function appointmentGroups(rows,today){
 const upcoming=[],pending=[],past=[],history=[];
 for(const row of rows){
  if(closedStatus(row.r.status))history.push(row);
  else if(row.r.status==="Pendiente")pending.push(row);
  else if(row.r.date<today)past.push(row);
  else upcoming.push(row);
 }
 return {upcoming,pending,past,history};
}
export function timeRange(time,duration){
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time||""))return {start:"",end:"",nextDay:false};
 const n=durationOf(duration);if(!n)return {start:time,end:"",nextDay:false};
 const end=Number(time.slice(0,2))*60+Number(time.slice(3))+n;
 const padded=n=>String(n).padStart(2,"0");
 return {start:time,end:padded(Math.floor(end/60)%24)+":"+padded(end%60),nextDay:end>=1440};
}
export function pendingChange(row,changes){
 return activeStatus(row.r.status)&&changes.some(x=>(row.kind==="request"?x.bookingRequestId===row.r.id:x.directAppointmentId===row.r.id&&x.oldDate===row.r.date&&x.oldTime===row.r.time)&&x.status==="Pendiente"&&x.type!=="confirm");
}
// Hash only the current version; IDs and read versions stay on this device.
function version(values){let h=2166136261;for(const ch of JSON.stringify(values)){h^=ch.codePointAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);}
export function accountNotices(rows,changes){
 const result=[];
 const titles={Aprobada:"Cita confirmada",Confirmada:"Cita confirmada",Finalizada:"Cita finalizada",Cancelada:"Cita cancelada",Rechazada:"Solicitud rechazada"};
 for(const row of rows){
  const {r,key,kind}=row;
  const title=kind==="direct"&&["Confirmada","Pendiente"].includes(r.status)?"Cita agendada por el negocio":titles[r.status];
  if(title)result.push({key,version:version([r.status,r.date,r.time,row.duration,r.resolvedAt||""]),title,row,date:r.date,time:r.time});
 }
 for(const c of changes){
  if(!["Aprobada","Rechazada"].includes(c.status))continue;
  const row=rows.find(x=>x.kind==="request"?x.r.id===c.bookingRequestId:x.r.id===c.directAppointmentId);if(!row)continue;
  const title=c.type==="confirm"?(c.status==="Rechazada"?"Confirmación no aceptada":"Asistencia confirmada"):c.status==="Rechazada"?"Solicitud de cambio rechazada":c.type==="cancel"?"Cancelación aprobada":"Reprogramación aprobada";
  // For an approved change show the approved new date/time; for cancellation and rejection show the current appointment.
  result.push({key:"change:"+c.id,version:version([c.status,c.newDate,c.newTime,c.resolvedAt||""]),title,reason:c.status==="Rechazada"?String(c.reason||"").slice(0,500):"",row,date:c.status==="Aprobada"&&c.type==="reschedule"?c.newDate||row.r.date:row.r.date,time:c.status==="Aprobada"&&c.type==="reschedule"?c.newTime||row.r.time:row.r.time});
 }
 return result.sort((a,b)=>(String(b.date)+" "+String(b.time)).localeCompare(String(a.date)+" "+String(a.time)));
}
export const unread=(notice,markers)=>markers[notice.key]!==notice.version;
export const markerKey=(businessId,uid)=>"sambrix-client-notices-v1:"+encodeURIComponent(businessId)+":"+encodeURIComponent(uid);
export function readMarkers(storage,key){try{const v=JSON.parse(storage.getItem(key)||"{}");return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}catch{return {};}}
export function markNotices(markers,notices){const next={...markers};for(const n of notices)next[n.key]=n.version;return next;}
