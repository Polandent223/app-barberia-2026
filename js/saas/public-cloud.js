
import {auth,firestore,doc,getDoc,setDoc,onSnapshot,serverTimestamp} from "../firebase/firebase-core.js";
import {updateDoc,deleteDoc,collection,addDoc,getDocsFromServer} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

import {designOptions} from "./client-design.js?v=1";

function publicProfessionals(A){
  return (A.db.barbers||[]).map(x=>{
    const employee=(A.db.employees||[]).find(e=>e.barberId===x.id);
    const schedule=Array.isArray(employee?.schedule)?employee.schedule:Array.isArray(x.schedule)?x.schedule:null;
    return {id:x.id,name:x.name,schedule:schedule?schedule.map(d=>({day:Number(d.day),active:d.active===true,start:String(d.start||""),end:String(d.end||"")})):null};
  });
}
function publicSnapshot(){
  const A=window.App,b=SaaS.currentBusiness(),br=SaaS.currentBranch();
  const client=A.db.business?.clientApp||{};
  const canTheme=SaaS.planCapability?.("customTheme",b)===true,canPromotions=SaaS.planCapability?.("promotions",b)===true;
  return {
    id:b.id,
    slug:(b.slug||b.id),
    whiteLabel:b.whiteLabel||{showPoweredBy:true},
    name:b.name,
    type:b.type,
    status:b.accessSuspended===true?"Suspendido":b.status,
    timezone:b.timezone||"",
    branch:{id:br?.id||"",name:br?.name||"",city:br?.city||"",address:br?.address||"",whatsapp:br?.whatsapp||""},
    branding:{
      ...designOptions(client,canTheme),
      brandName:client.brandName||b.name,
      tagline:client.tagline||"",
      clientHistory:SaaS.planCapability?.("clientHistory",b)===true,
      contactPhone:client.contactPhone||"",
      heroTitle:client.heroTitle||"",
      heroSubtitle:client.heroSubtitle||"",
      theme:canTheme&&["light","dark","soft"].includes(client.theme)?client.theme:"light",
      primary:canTheme&&/^#[0-9a-f]{6}$/i.test(client.primary||"")?client.primary:"#c89a4b",
      secondary:canTheme&&/^#[0-9a-f]{6}$/i.test(client.secondary||"")?client.secondary:"#111111",
      logo:client.logo||"",
      background:client.background||"",
      promotions:canPromotions&&Array.isArray(client.promotions)?client.promotions.slice(0,20).map(p=>({title:String(p?.title||"").slice(0,120),text:String(p?.text||"").slice(0,300)})):[],
      barberPhotos:client.barberPhotos||{},
      whatsapp:client.whatsapp||"",
      instagram:client.instagram||"",
      tiktok:client.tiktok||"",
      facebook:client.facebook||""
    },
    businessHours:{open:A.db.business?.open||"09:00",close:A.db.business?.close||"19:00"},
    services:(A.db.services||[]).map(s=>({id:s.id,name:s.name,price:Number(s.price||0),duration:Number(s.duration||40),description:s.description||""})),
    barbers:publicProfessionals(A),
    products:(A.db.products||[]).filter(p=>!p.archived&&p.stock>0&&p.price>0).map(p=>({id:p.id,name:p.name,price:Number(p.price),available:Number(p.stock)>0,category:p.category||""})),
    busy:(A.db.appointments||[]).filter(a=>!["Cancelada","Rechazada"].includes(a.status)).map(a=>({barberId:a.barberId,date:a.date,time:a.time,serviceId:a.serviceId,status:a.status})),
    updatedAt:Date.now()
  };
}

// Publish bounded thumbnails, never tenant-private records or original uploads.
async function serviceThumbnail(source){
  if(typeof source!=="string"||!source)return "";
  if(/^https:\/\//i.test(source))return source.length<=2048?source:"";
  if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(source))return "";
  return await new Promise(resolve=>{
    const img=new Image();let done=false;
    const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
    const timer=setTimeout(()=>finish(""),3000);
    img.onerror=()=>finish("");
    img.onload=()=>{try{
      const ratio=Math.min(1,240/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
      const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const value=canvas.toDataURL("image/jpeg",.65);finish(value.length<=35000?value:"");
    }catch{finish("");}};
    img.src=source;
  });
}
export async function publishCurrentBusiness(){
  const b=SaaS.currentBusiness();if(!b)throw new Error("No hay negocio activo");
  const snap=publicSnapshot(),actor=window.FirebaseBridge?.user?.uid;
  const source=new Map((window.App.db.services||[]).map(s=>[s.id,s.photo]));
  let remaining=Math.max(0,Math.min(180000,750000-new TextEncoder().encode(JSON.stringify(snap)).length));
  for(const service of snap.services){
    if(remaining<2048)break;
    const photo=await serviceThumbnail(source.get(service.id));
    if(photo&&photo.length<=remaining){service.photo=photo;remaining-=photo.length;}
  }
  if(SaaS.currentBusiness()?.id!==b.id||window.FirebaseBridge?.user?.uid!==actor)throw Error("La sesión o empresa cambió durante la publicación.");
  await setDoc(doc(firestore,"public_businesses",b.id),{...snap,serverUpdatedAt:serverTimestamp()},{merge:true});
  await publishCurrentAvailability();
  return snap;
}

export function availabilitySnapshot(){
  const A=window.App,b=SaaS.currentBusiness();if(!A?.db||!b)return null;
  return {
    businessId:b.id,
    businessHours:{open:A.db.business?.open||"09:00",close:A.db.business?.close||"19:00"},
    barbers:publicProfessionals(A),
    busy:(A.db.appointments||[]).filter(a=>!["Cancelada","Rechazada"].includes(a.status)).map(a=>({id:a.id||"",barberId:a.barberId,date:a.date,time:a.time,serviceId:a.serviceId,status:a.status,duration:Number(a.duration||0)})),
    updatedAt:Date.now()
  };
}

export async function publishCurrentAvailability(){
  const snap=availabilitySnapshot();if(!snap)return false;
  await setDoc(doc(firestore,"public_businesses",snap.businessId,"public_state","availability"),{...snap,serverUpdatedAt:serverTimestamp()},{merge:true});
  return snap;
}

export function watchPublicAvailability(businessId,callback){
  if(!businessId||typeof callback!=="function")return ()=>{};
  return onSnapshot(doc(firestore,"public_businesses",businessId,"public_state","availability"),s=>callback(s.exists()?s.data():null),e=>console.error("[SAMBRIX public availability]",e));
}

export async function loadPublicBusiness(id){
  const s=await getDoc(doc(firestore,"public_businesses",id));
  return s.exists()?s.data():null;
}

export function watchPublicBusiness(id,callback){
  if(!id||typeof callback!=="function")return ()=>{};
  return onSnapshot(doc(firestore,"public_businesses",id),s=>callback(s.exists()?s.data():null),e=>console.error("[SAMBRIX public business]",e));
}

export async function createPublicBooking(businessId,data){
  return await addDoc(collection(firestore,"public_businesses",businessId,"booking_requests"),{
    ...data,status:"Pendiente",createdAt:serverTimestamp()
  });
}


export async function updateBookingRequest(businessId,requestId,data){
  await updateDoc(doc(firestore,"public_businesses",businessId,"booking_requests",requestId),data);
}

export function bookingSlotId(barberId,date,time){
  return String(barberId||"")+"_"+String(date||"")+"_"+String(time||"");
}

export async function releaseBookingSlot(businessId,slotId){
  if(!businessId||!slotId)return;
  await deleteDoc(doc(firestore,"public_businesses",businessId,"booking_slots",slotId));
}

export async function releaseBookingSlotFor(businessId,barberId,date,time){
  const slotId=bookingSlotId(barberId,date,time);
  if(!businessId||!barberId||!date||!time)return;
  await releaseBookingSlot(businessId,slotId);
}


/* Business alerts are reconstructed from durable server-side request documents.
   One notice per source document, account and company, even after automatic approval. */
const noticeStreams=new Map();
function noticeScope(businessId,actor){
  const s=window.SaaS?.session,api=window.SaaS;
  return !!actor&&auth.currentUser?.uid===actor&&s?.businessId===businessId&&api?.getContext?.()?.businessId===businessId&&["owner","admin","manager","reception"].includes(s?.role)&&api?.pageAllowed?.("bookingInbox");
}
function noticeDate(v){
  try{const d=v?.toDate?.()||new Date(v);return d instanceof Date&&Number.isFinite(d.getTime())&&d.getTime()>0?d:null;}catch{return null;}
}
function noticeMessage(businessId,kind,r,streams){
  const db=window.App?.db,ready=window.SaaSCloudProduction?.isTenantReady?.(businessId)&&db?.meta?.businessId===businessId;
  const booking=kind==="booking"?r:streams.get("booking")?.find(b=>b.id===r.bookingRequestId&&b.clientUid===r.clientUid);
  const appt=ready?(db.appointments||[]).find(a=>a.id===r.directAppointmentId||r.bookingRequestId&&a.publicRequestId===r.bookingRequestId):null;
  const c=ready?(db.clients||[]).find(c=>c.firebaseUid===r.clientUid&&(!appt||c.id===appt.clientId)):null;
  const name=String(booking?.name||c?.name||"Cliente").slice(0,160);
  const when=[kind==="booking"?r.date:r.oldDate,kind==="booking"?r.time:r.oldTime].filter(Boolean).join(" · ");
  const next=r.type==="reschedule"?[r.newDate,r.newTime].filter(Boolean).join(" · "):"";
  return {message:[name,when+(next?" → "+next:"")].filter(Boolean).join(" · "),appointmentId:appt?.id||r.directAppointmentId||"",knownName:!!(booking?.name||c?.name)};
}
function syncBusinessNotices(businessId,actor,kind,data,first){
  if(!noticeScope(businessId,actor))return;
  const api=window.SaaS;if(!api?.pushNotification||!Array.isArray(api.notifications))return;
  const key=businessId+":"+actor;
  for(const k of noticeStreams.keys())if(k!==key)noticeStreams.delete(k);
  const streams=noticeStreams.get(key)||new Map();streams.set(kind,data);noticeStreams.set(key,streams);
  let dirty=false,newDevice=0;
  for(const [type,items] of streams)for(const r of items){
    const title=type==="booking"?"Nueva solicitud de reserva":({confirm:"Asistencia confirmada por el cliente",reschedule:"Solicitud de cambio de horario",cancel:"Solicitud de cancelación"})[r.type];
    if(!title||typeof r.id!=="string"||!r.id)continue;
    const eventKey="customer-event:"+businessId+":"+actor+":"+type+":"+r.id;
    const existing=api.notifications.find(n=>n.key===eventKey&&n.active!==false);
    const created=noticeDate(r.createdAt),age=created?Date.now()-created.getTime():Infinity;
    // Keep outstanding requests regardless of age; recover recent resolved requests as unread on first installation.
    if(!existing&&r.status!=="Pendiente"&&(!created||age>30*86400000))continue;
    const fields=noticeMessage(businessId,type,r,streams);
    if(existing&&!fields.knownName)fields.message=existing.message;
    if(existing&&!fields.appointmentId)fields.appointmentId=existing.appointmentId||"";
    if(existing&&existing.message===fields.message&&existing.appointmentId===fields.appointmentId)continue;
    api.pushNotification({key:eventKey,type:type==="booking"?"booking":"appointment",title,message:fields.message,appointmentId:fields.appointmentId,businessId,recipientUid:actor,entityId:r.id,createdAt:created?.toISOString(),action:"citas"});
    dirty=true;
    if(!existing&&type===kind&&(!first||age>=0&&age<24*60*60*1000))newDevice++;
  }
  if(dirty){api.saveNotifications();api.renderNotifications();}
  if(newDevice)document.dispatchEvent(new CustomEvent("sambrix-pwa-business-booking",{detail:{businessId,uid:actor,count:newDevice}}));
}
// A cache-only snapshot is not evidence that the inbox is empty. In particular,
// the installed company app can render before Auth and the tenant restore finish.
function requestCollection(businessId,kind){
  return collection(firestore,"public_businesses",businessId,kind==="booking"?"booking_requests":"booking_change_requests");
}
function deliverBusinessRequests(businessId,actor,kind,snap,callback,first){
  if(!noticeScope(businessId,actor)||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return false;
  const rows=snap.docs.map(d=>({...d.data(),id:d.id}));
  // The agenda must remain usable even if the local notification store fails.
  try{syncBusinessNotices(businessId,actor,kind,rows,first);}
  catch(e){console.warn("[SAMBRIX Business notice recovery]",e?.code||e?.message);}
  callback(rows);return true;
}
function watchBusinessRequests(businessId,kind,callback,onError){
  const actor=auth.currentUser?.uid;
  let first=true,active=true;
  const unsub=onSnapshot(requestCollection(businessId,kind),{includeMetadataChanges:true},snap=>{
    if(!active)return;
    if(deliverBusinessRequests(businessId,actor,kind,snap,callback,first))first=false;
  },e=>{if(active){console.warn("[SAMBRIX Business alerts]",e?.code||"listener");onError?.(e);}});
  return ()=>{active=false;unsub();};
}
export function watchPublicBookingRequests(businessId,callback,onError){return watchBusinessRequests(businessId,"booking",callback,onError);}
export function watchBookingChangeRequests(businessId,callback,onError){return watchBusinessRequests(businessId,"change",callback,onError);}
export function rebuildBusinessNotices(businessId){
  const actor=auth.currentUser?.uid;
  if(!noticeScope(businessId,actor))return;
  const streams=noticeStreams.get(businessId+":"+actor);
  if(streams)for(const [kind,data] of streams)syncBusinessNotices(businessId,actor,kind,data,true);
}
export function clearBusinessNoticeStreams(){noticeStreams.clear();}
export async function refreshBusinessRequests(businessId,kind,callback){
  const actor=auth.currentUser?.uid;
  if(!noticeScope(businessId,actor))throw Error("La sesión del negocio no está lista.");
  const snap=await getDocsFromServer(requestCollection(businessId,kind));
  return deliverBusinessRequests(businessId,actor,kind,snap,callback,true);
}

export async function updateBookingChangeRequest(businessId,requestId,data){
  await updateDoc(doc(firestore,"public_businesses",businessId,"booking_change_requests",requestId),data);
}

export async function updateClientAccount(businessId,uid,data){
  if(!businessId||!uid)return;
  const safe={};
  ["points","visits","lastVisit","status","name","phone"].forEach(k=>{if(data[k]!==undefined)safe[k]=data[k]});
  if(Object.keys(safe).length)await updateDoc(doc(firestore,"public_businesses",businessId,"client_accounts",uid),safe);
}

window.NexoPublicCloud={businessNoticesLive:true,publishCurrentBusiness,availabilitySnapshot,publishCurrentAvailability,watchPublicAvailability,loadPublicBusiness,watchPublicBusiness,createPublicBooking,updateBookingRequest,bookingSlotId,releaseBookingSlot,releaseBookingSlotFor,watchPublicBookingRequests,watchBookingChangeRequests,refreshBusinessRequests,rebuildBusinessNotices,clearBusinessNoticeStreams,updateBookingChangeRequest,updateClientAccount};
