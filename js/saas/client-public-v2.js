/* Public client experience — no access to tenant-local state. */
import {slots,clock,available} from "./client-booking-core.js?v=2.0.8";
import {applyDesign,renderBrandHeader,renderClientHome,safePhoto} from "./client-design.js?v=2";
import {appointmentRows,appointmentGroups,timeRange,pendingChange,accountNotices,unread,markerKey,readMarkers,markNotices} from "./client-notices-core.js?v=3";
const params=new URLSearchParams(location.search),id=params.get("business");
if(id&&params.get("cliente")==="app"){
const el=(tag,text="",cls="")=>{const x=document.createElement(tag);if(text)x.textContent=text;if(cls)x.className=cls;return x;};
const button=(text,fn,cls="secondary")=>{const x=el("button",text,"btn "+cls);x.type="button";x.addEventListener("click",fn);return x;};
const field=(name,x)=>{const l=el("label");l.append(el("span",name),x);return l;};
const input=(type,placeholder="")=>{const x=el("input");x.type=type;x.placeholder=placeholder;return x;};
const select=()=>el("select");
const cloud=()=>window.SambrixClientCloud;
let root,content,nav,header,notice,alertsButton,alertsCount,data=null,mode="home",step=1,service="",professional="",date="",time="",note="",busy=false,requestGeneration=0,authMode="login",bookingId="";
const money=v=>Number.isFinite(Number(v))?"$"+Number(v).toFixed(2):"Consultar precio";
const message=(s,error=false)=>{notice.textContent=s;notice.classList.toggle("error",error);};
const allowed=()=>data&&["Activo","Prueba"].includes(data.status);
function route(next){mode=next;if(next==="book"&&!service)step=1;message("");render();window.scrollTo({top:0,behavior:"instant"});}
function formatDate(value){try{const d=new Date(value+"T12:00:00Z");if(!Number.isFinite(d.getTime()))return value;return new Intl.DateTimeFormat(window.SambrixLanguage?.language||"es",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(d);}catch{return value;}}
function uiLabel(tag,label,cls=""){const node=el(tag,label,cls);node.dataset.uiLabel="";return node;}
function scheduleLine(value,start,duration){
 const line=el("p","","client-appointment-time"),range=timeRange(start,duration);
 line.dataset.noTranslate="";
 const t=s=>window.SambrixLanguage?.t(s)||s;
 line.append(el("span",formatDate(value)),el("small",t(range.end?"Horario previsto":"Hora de inicio")),el("strong",range.start+(range.end?" – "+range.end:"")));
 if(range.nextDay){const tomorrow=el("small",(window.SambrixLanguage?.t("Día siguiente")||"Día siguiente"));line.append(tomorrow);}
 return line;
}
function rowsForClient(){const c=cloud()?.currentClient(),uid=cloud()?.currentUser()?.uid;return c&&uid&&data?appointmentRows(cloud().bookings().filter(r=>r.clientUid===uid),c.directAppointments||[],data):[];}
function allNotices(){const uid=cloud()?.currentUser()?.uid;return accountNotices(rowsForClient(),(cloud()?.changes()||[]).filter(r=>r.clientUid===uid));}
const memoryRead=new Map();
function readState(){
 const uid=cloud()?.currentUser()?.uid;
 if(!uid||!cloud()?.currentClient())return null;
 const key=markerKey(id,uid);let saved={};try{saved=readMarkers(localStorage,key);}catch{}
 return {key,markers:{...saved,...(memoryRead.get(key)||{})}};
}
function markRead(notices){const state=readState();if(!state)return;const next=markNotices(state.markers,notices);memoryRead.set(state.key,next);try{localStorage.setItem(state.key,JSON.stringify(next));}catch{}updateAlerts();}
function updateAlerts(){
 if(!alertsButton)return;
 const state=readState(),count=state?allNotices().filter(n=>unread(n,state.markers)).length:0;
 alertsCount.textContent=count>99?"99+":String(count);alertsCount.hidden=count===0;
 alertsButton.dataset.unread=String(count);alertsButton.setAttribute("aria-current",String(mode==="alerts"));
}
function showAppointment(row){
 route("appointments");
 requestAnimationFrame(()=>{const card=[...content.querySelectorAll("[data-appointment-key]")].find(x=>x.dataset.appointmentKey===row.key);if(card){card.scrollIntoView({block:"center",behavior:"smooth"});card.classList.add("client-appointment-highlight");}});
}
function directActions(row,noticeItem=null){
 const {r}=row,actions=el("div","","client-direct-actions"),current=cloud()?.currentUser()?.uid;
 if(!current||!["Pendiente","Confirmada"].includes(r.status)||r.date<clock(data.timezone).date)return actions;
 const relevant=cloud().changes().filter(c=>c.clientUid===current&&c.directAppointmentId===r.id&&c.oldDate===r.date&&c.oldTime===r.time);
 const awaiting=relevant.some(c=>c.status==="Pendiente"&&c.type!=="confirm");
 const confirmed=relevant.find(c=>c.type==="confirm"&&["Aprobada","Pendiente"].includes(c.status));
 if(confirmed)actions.append(uiLabel("p",confirmed.status==="Aprobada"?"Asistencia confirmada":"Confirmación enviada","client-direct-info"));
 else{
  const yes=button("Confirmar asistencia",()=>action(yes,async()=>{
   await cloud().requestDirectAppointment(r.id,"confirm");if(noticeItem)markRead([noticeItem]);render();message("Confirmación enviada al negocio.");
  }),"primary");actions.append(yes);
 }
 if(awaiting){actions.append(uiLabel("p","Tienes una solicitud de cambio pendiente.","client-direct-info"));return actions;}
 const changeBox=el("details","","client-direct-change"),summary=uiLabel("summary","Solicitar cambio de horario"),form=el("div","","client-reschedule-form");
 const d=input("date"),t=input("time");d.min=clock(data.timezone).date;d.value=r.date;t.value=r.time;
 const send=button("Enviar solicitud",()=>action(send,async()=>{
  if(!d.value||!t.value||d.value<d.min)throw Error("Selecciona una fecha y hora válidas.");
  await cloud().requestDirectAppointment(r.id,"reschedule",d.value,t.value);if(noticeItem)markRead([noticeItem]);render();message("Solicitud enviada. El negocio debe aprobar el cambio.");
 }),"primary");
 form.append(field("Nueva fecha",d),field("Nuevo horario",t),uiLabel("p","El horario original se mantiene hasta que el negocio apruebe el cambio.","client-v2-muted"),send);
 changeBox.append(summary,form);
 const cancel=button("Solicitar cancelación",()=>action(cancel,async()=>{
  if(!confirm("¿Solicitar cancelar esta cita?"))return;
  await cloud().requestDirectAppointment(r.id,"cancel");if(noticeItem)markRead([noticeItem]);render();message("Solicitud de cancelación enviada.");
 }),"client-cancel-button");
 const secondary=el("div","","client-direct-secondary");secondary.append(changeBox,cancel);actions.append(secondary);return actions;
}
function renderAlerts(){
 title("Mis avisos");
 if(!cloud()?.isReady()){content.append(el("p","Verificando cuenta…"));return;}
 if(!cloud().currentClient()){accountForm();return;}
 const state=readState(),markers=state?.markers||{},rows=allNotices().sort((a,b)=>Number(unread(b,markers))-Number(unread(a,markers)));
 const count=rows.filter(n=>unread(n,markers)).length;
 const toolbar=el("div","","client-notification-toolbar");toolbar.append(uiLabel("span",count?count+" sin leer":"Estás al día","client-notification-count-label"));if(count)toolbar.append(button("Marcar todo leído",()=>{markRead(rows);render();}));content.append(toolbar);
 if(!rows.length){const empty=el("article","","client-v2-record client-empty-state");empty.append(uiLabel("p","Todavía no tienes notificaciones."));content.append(empty);return;}
 for(const n of rows){
  const fresh=unread(n,markers),card=el("article","","client-v2-record client-notification-card");card.dataset.noticeKey=n.key;card.dataset.unread=String(fresh);
  const heading=el("div","","client-notification-heading"),symbol=el("span","","client-notification-icon"),copy=el("div","","client-notification-copy");
  symbol.setAttribute("aria-hidden","true");symbol.textContent="✓";
  copy.append(uiLabel("strong",n.title),el("small",data.branding?.brandName||data.name||data.branch?.name||"SAMBRIX"));
  heading.append(symbol,copy,uiLabel("span",fresh?"Nueva":"Leída","client-notification-state"));
  const actions=el("div","","client-notification-actions");actions.append(button("Ver cita",()=>{markRead([n]);showAppointment(n.row);},"secondary"));if(fresh)actions.append(button("Marcar leída",()=>{markRead([n]);render();}));
  const state=uiLabel("span",n.row.r.status==="Confirmada"&&n.row.kind==="direct"?"Agendada":n.row.r.status==="Aprobada"?"Confirmada":n.row.r.status,"client-v2-state client-notice-status");
  card.dataset.appointmentStatus=n.row.r.status;card.append(heading,scheduleLine(n.date,n.time,n.row.duration),el("p",n.row.service+" · "+n.row.professional),state);
  if(n.reason)card.append(uiLabel("p",n.reason,"client-v2-muted"));
  if(n.row.kind==="direct"&&n.key===n.row.key){card.append(uiLabel("p","Cita programada por la empresa.","client-direct-info"),directActions(n.row,n));}
  card.append(actions);content.append(card);
 }
}
function title(s,p=""){content.append(el("h2",s));if(p)content.append(el("p",p,"client-v2-muted"));}
function choice(name,detail,selected,fn,photo=""){const b=button("",fn,"client-v2-choice");b.setAttribute("aria-pressed",String(selected));if(selected)b.classList.add("chosen");const u=safePhoto(photo);if(u){const img=el("img");img.src=u;img.alt="";img.loading="lazy";img.addEventListener("error",()=>img.remove(),{once:true});b.append(img);}const t=el("span");t.append(el("strong",name),el("small",detail));b.append(t);return b;}
function headerRender(){applyDesign(document.body,data?.branding||{});applyDesign(root,data?.branding||{});renderBrandHeader(header,data);header.dataset.noTranslate="";}
async function refresh(quiet=false){const gen=++requestGeneration;try{const p=await cloud().verifiedAvailability(id);if(gen!==requestGeneration)return false;data=p;void window.SambrixPWA?.setClientBrand(data);if(!date)date=clock(data.timezone).date;if(!quiet)render();return true;}catch(e){if(gen!==requestGeneration)return false;data=null;render();message(e.message||"No pudimos verificar la agenda.",true);return false;}}
async function action(btn,fn){if(busy)return;busy=true;btn.disabled=true;try{await fn();}catch(e){message(String(e?.message||"No se pudo completar."),true);}finally{busy=false;if(btn.isConnected)btn.disabled=false;}}
function accountForm(){
  const form=el("form","","client-account-form"),phone=input("tel","Ej. +58 412 1234567"),pin=input("password","PIN"),name=input("text","Nombre completo"),repeat=input("password","Repite el PIN");
  form.append(el("h3",authMode==="login"?"Entra a tu cuenta":"Crea tu cuenta"),el("p","Usa tu WhatsApp y un PIN de 8 números. No se envía un SMS.","client-v2-muted"));
  phone.autocomplete="tel";phone.required=true;pin.required=true;pin.inputMode="numeric";pin.autocomplete=authMode==="login"?"current-password":"new-password";pin.maxLength=8;
  if(authMode!=="login"){name.required=true;name.maxLength=120;name.autocomplete="name";form.append(field("Nombre",name));}
  form.append(field("WhatsApp",phone),field("PIN",pin));
  if(authMode!=="login"){repeat.required=true;repeat.inputMode="numeric";repeat.maxLength=8;form.append(field("Confirmar PIN de 8 números",repeat));}
  const submit=button(authMode==="login"?"Iniciar sesión":"Crear cuenta",()=>{},"primary");submit.type="submit";
  form.append(submit);form.addEventListener("submit",e=>{e.preventDefault();action(submit,async()=>{
    if(authMode==="login")await cloud().login(phone.value,pin.value);else{if(pin.value!==repeat.value)throw Error("Los PIN no coinciden.");await cloud().register(name.value,phone.value,pin.value);}
    if(!cloud().currentClient())throw Error("No se pudo verificar la cuenta.");
    message("Sesión iniciada.");render();
  });});content.append(form,button(authMode==="login"?"Crear cuenta nueva":"Ya tengo cuenta",()=>{authMode=authMode==="login"?"register":"login";render();}));
  if(authMode==="login")content.append(el("p","Si olvidaste tu PIN, contacta directamente al negocio. La recuperación automática aún no está disponible.","client-v2-muted"));
}
function renderHome(){renderClientHome(content,data,{reserve:()=>{step=1;route("book");},choose:id=>{service=id;professional="";time="";step=2;route("book");}});}
function renderBook(){
  const s=data.services?.find(x=>x.id===service),p=data.barbers?.find(x=>x.id===professional);
  if(step>1&&!s)step=1;if(step>2&&!p)step=2;
  title("Reserva tu cita");
  const progress=el("div","","client-v2-progress");for(const [i,label] of ["Servicio","Profesional","Horario","Confirmar"].entries()){const n=i+1,x=el("span","",n===step?"current":n<step?"done":"");const caption=el("small",label,"client-step-label");caption.dataset.uiLabel="";x.append(el("b",String(n)),caption);if(n===step)x.setAttribute("aria-current","step");progress.append(x);}content.append(progress);
  if(step===1){const g=el("div","","client-v2-grid");for(const x of data.services||[])g.append(choice(x.name||"Servicio",x.duration+" min · "+money(x.price),service===x.id,()=>{service=x.id;professional="";time="";step=2;render();},x.photo));content.append(el("h3","Selecciona un servicio"),g);if(!g.children.length)content.append(el("p","Todavía no hay servicios publicados."));}
  if(step===2){const g=el("div","","client-v2-grid");for(const x of data.barbers||[])g.append(choice(x.name||"Profesional","Consultar horarios",professional===x.id,()=>{professional=x.id;time="";step=3;render();},data.branding?.barberPhotos?.[x.id]));content.append(el("h3","Selecciona un profesional"),g);if(!g.children.length)content.append(el("p","No hay profesionales publicados."));}
  if(step===3){content.append(el("h3","Selecciona una fecha y un horario"));const d=input("date");d.min=clock(data.timezone).date;d.value=date;d.addEventListener("change",()=>{date=d.value;time="";render();});content.append(field("Fecha",d),button("Actualizar disponibilidad",async()=>{await refresh();}));const g=el("div","","client-v2-slots");for(const t of slots(data,service,professional,date))g.append(choice(t,"",time===t,()=>{time=t;step=4;render();}));content.append(g);if(!g.children.length)content.append(el("p","No hay horarios disponibles para esta fecha."));}
  if(step===4){
    const summary=el("article","","client-v2-record client-booking-summary");summary.append(el("h3","Resumen de la solicitud"),el("strong",s.name+" · "+p.name),scheduleLine(date,time,s.duration),el("strong",money(s.price),"client-summary-price"));content.append(summary);
    if(!cloud()?.isReady()){content.append(el("p","Verificando cuenta…"));}
    else if(!cloud().currentClient())accountForm();
    else{
      const c=cloud().currentClient();content.append(el("p","Solicitante: "+c.name),el("p","La cita queda pendiente hasta que el negocio confirme.","client-v2-muted"));
      const n=el("textarea");n.value=note;n.maxLength=500;n.placeholder="Nota opcional";n.addEventListener("input",()=>note=n.value);content.append(field("Nota",n));
      const send=button("Enviar solicitud",()=>action(send,async()=>{
        if(!available(data,service,professional,date,time))throw Error("Ese horario ya no está disponible.");
        const r=await cloud().createBooking({serviceId:service,barberId:professional,date,time,note,branchId:data.branch?.id||""});bookingId=r.id;note="";service="";professional="";time="";step=1;route("appointments");syncBookingNotice();
      }),"primary");content.append(send);
    }
  }
  if(step>1)content.append(button("Paso anterior",()=>{step--;render();}));
}
function syncBookingNotice(){
  if(!bookingId||!cloud()?.currentClient())return;
  const r=cloud().bookings().find(x=>x.id===bookingId);
  if(!r)return message("Solicitud recibida. Espera la confirmación del negocio.");
  const labels={Pendiente:"Solicitud recibida. Espera la confirmación del negocio.",Aprobada:"Tu cita está confirmada.",Finalizada:"Tu servicio ha finalizado.",Cancelada:"Tu cita fue cancelada.",Rechazada:"El negocio rechazó la solicitud."};
  message(labels[r.status]||"Consulta el estado en Mis citas.");
}
function renderAppointments(){
  title("Mis citas");
  if(!cloud()?.isReady()){content.append(el("p","Verificando cuenta…"));return;}
  if(!cloud().currentClient()){accountForm();return;}
  
  const changes=cloud().changes(),rows=rowsForClient(),groups=appointmentGroups(rows,clock(data.timezone).date);
  for(const [label,items] of [["Próximas citas",groups.upcoming],["Solicitudes pendientes",groups.pending],["Citas anteriores sin finalizar",groups.past],["Historial de citas",groups.history]]){
    if(!items.length)continue;
    content.append(el("h3",label,"client-appointment-section"));
    for(const row of items){const {kind,r}=row;
    if(kind==="direct"){
      const card=el("article","","client-v2-record client-direct-appointment");card.dataset.directAppointmentId=r.id;card.dataset.appointmentStatus=r.status;card.dataset.appointmentKey=row.key;
      card.append(scheduleLine(r.date,r.time,row.duration),el("p",row.service+" · "+row.professional),el("span",r.status==="Pendiente"?"Pendiente de confirmación":r.status,"client-v2-state"),el("p","Cita agendada por el negocio","client-v2-muted"));
      if(["Pendiente","Confirmada"].includes(r.status))card.append(directActions(row));
      content.append(card);continue;
    }const card=el("article","","client-v2-record");card.dataset.appointmentKey=row.key;card.append(scheduleLine(r.date,r.time,row.duration),el("p",row.service+" · "+row.professional),el("span",r.status==="Pendiente"?"Pendiente de confirmación":r.status==="Aprobada"?"Confirmada":r.status||"Sin estado","client-v2-state"));card.dataset.bookingStatus=r.status||"";
    const pending=pendingChange(row,changes);
    if(pending)card.append(el("p","Tienes una solicitud de cambio pendiente."));
    if(r.status==="Aprobada"&&!pending){
      const details=el("details","","client-appointment-actions"),heading=el("summary","Cambiar o cancelar cita"),form=el("div","","client-reschedule-form");heading.dataset.uiLabel="";details.append(heading,form);
      const cancel=button("Solicitar cancelación",()=>action(cancel,async()=>{if(!confirm("¿Solicitar cancelar esta cita?"))return;await cloud().requestBookingChange(r.id,"cancel");message("Solicitud de cancelación enviada.");}));
      const d=input("date");d.min=clock(data.timezone).date;d.value=r.date;const t=select();const fill=()=>{t.replaceChildren(new Option("Selecciona horario",""));for(const v of slots(data,r.serviceId,r.barberId,d.value))t.append(new Option(v,v));};d.addEventListener("change",fill);fill();
      const change=button("Solicitar reprogramación",()=>action(change,async()=>{if(!t.value)throw Error("Selecciona un horario.");await cloud().requestBookingChange(r.id,"reschedule",d.value,t.value);message("Solicitud de cambio enviada.");}));form.append(field("Nueva fecha",d),field("Nuevo horario",t),change,cancel);card.append(details);
    }content.append(card);}}
  if(!rows.length&&!bookingId){const empty=el("article","","client-v2-record client-empty-state");empty.append(el("strong","Todavía no tienes citas."),button("Reservar ahora",()=>{step=1;route("book");},"primary"));content.append(empty);}
}
function renderProfile(){
  title("Mi cuenta");if(!cloud()?.isReady()){content.append(el("p","Verificando cuenta…"));return;}
  const c=cloud().currentClient();if(!c){accountForm();return;}
  const profile=el("article","","client-v2-record client-v2-profile"),identity=el("div","","client-profile-identity"),avatar=el("span",String(c.name||"?").trim().slice(0,1).toUpperCase(),"client-profile-avatar"),person=el("div","","client-profile-person");avatar.setAttribute("aria-hidden","true");person.append(el("strong",c.name),el("p",c.phone));identity.append(avatar,person);profile.append(identity);const metrics=el("div","","client-profile-metrics");for(const [label,value] of [["Puntos",c.points||0],["Visitas",c.visits||0]]){const tile=el("div");const caption=el("small",label,"client-ui-label");caption.dataset.uiLabel="";tile.append(el("b",String(value)),caption);metrics.append(tile);}profile.append(metrics);if(c.lastVisit)profile.append(el("p","Última visita: "+formatDate(c.lastVisit)));content.append(profile);
  if(!c.linkVerified){const box=el("details","","client-v2-record client-history-link");const heading=el("summary","Vincular historial anterior");heading.dataset.uiLabel="";box.append(heading,el("p","Si ya tenías una ficha en este negocio, confirma tu identidad con el personal y muéstrale este código. No compartas tu PIN.","client-v2-muted"),el("strong",c.activationCode||"","client-link-code"));content.append(box);}
  if(data.branding?.clientHistory!==false){content.append(el("h3","Historial de servicios"));
  for(const h of c.serviceHistory||[]){const card=el("article","","client-v2-record");card.append(el("strong",h.service||"Servicio"),el("p",[h.date,h.time,h.professional].filter(Boolean).join(" · ")));content.append(card);}
  if(!c.serviceHistory?.length){const empty=el("article","","client-v2-record client-empty-state");empty.append(el("p","Todavía no tienes servicios registrados.","client-v2-muted"));content.append(empty);}}
  const out=button("Cerrar sesión",()=>action(out,async()=>{await cloud().logout();bookingId="";route("home");message("Sesión cerrada.");}));content.append(out);
}
function render(){if(!root||!root.isConnected)return;headerRender();updateAlerts();content.dataset.view=mode;content.replaceChildren();for(const b of nav.children)b.setAttribute("aria-current",String(b.dataset.view===mode));if(!allowed()){title("Reservas no disponibles","Contacta directamente con el negocio o vuelve a intentar.");content.append(button("Reintentar",()=>refresh()));return;}if(mode==="home")renderHome();else if(mode==="book")renderBook();else if(mode==="appointments")renderAppointments();else if(mode==="alerts")renderAlerts();else renderProfile();}
async function boot(){
  for(const x of ["sambrixPortal","loginView","adminApp","clientApp"])document.getElementById(x)?.classList.add("hidden");
  document.body.dataset.sambrixPublicV2="true";root=el("main","","client-v2");root.id="sambrixClientV2";header=el("header");notice=el("p","","client-v2-notice");notice.setAttribute("role","status");content=el("section","","client-v2-content");nav=el("nav");nav.setAttribute("aria-label","Navegación de cliente");
  for(const [v,label] of [["home","Inicio"],["book","Reservar"],["appointments","Mis citas"],["profile","Mi cuenta"]]){const b=button(label,()=>route(v));b.dataset.view=v;nav.append(b);}const language=el("select");language.id="clientLanguageSelect";language.setAttribute("aria-label","Language");language.className="client-language";for(const [v,label] of [["es","Español"],["en","English"],["pt-BR","Português"]])language.append(new Option(label,v));language.value=window.SambrixLanguage?.language||"es";const tools=el("div","","client-v2-toolbar");tools.append(language);alertsButton=button("",()=>route("alerts"),"client-alerts-button");const bell=el("span","","client-bell-icon");bell.setAttribute("aria-hidden","true");bell.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>';alertsButton.append(bell,el("span","Avisos"),alertsCount=el("span","0","client-alert-count"));alertsCount.hidden=true;alertsCount.setAttribute("aria-live","polite");tools.append(alertsButton);window.SambrixPWA?.mount(tools);const top=el("div","","client-v2-top");top.append(header,tools);root.append(top,notice,content,nav);document.body.append(root);title("Cargando negocio…");
  for(let i=0;i<100&&!cloud();i++)await new Promise(r=>setTimeout(r,100));
  if(!cloud()){message("No se pudo iniciar el servicio de cuentas. Recarga la página.",true);return;}
  document.addEventListener("sambrix-client-cloud-change",()=>{updateAlerts();if(!busy){if(bookingId&&!notice.classList.contains("error")&&(notice.textContent.startsWith("Solicitud recibida")||notice.textContent.startsWith("Tu cita")||notice.textContent.startsWith("Tu servicio")||notice.textContent.startsWith("El negocio")))syncBookingNotice();if(mode==="appointments"||mode==="alerts"||mode==="profile"||mode==="book"&&step===4)render();}});
  document.addEventListener("sambrix-language-change",()=>{if(mode==="alerts"||mode==="appointments"||mode==="book")render();});
  window.addEventListener("storage",e=>{const state=readState();if(state&&e.key===state.key){memoryRead.delete(state.key);updateAlerts();if(mode==="alerts")render();}});
  await refresh();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
}
