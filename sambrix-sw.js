/* No offline caching of application pages, sessions or private business data. */
const BRAND_CACHE="sambrix-public-install-brand-v1";
const PUSH_CACHE="sambrix-device-push-optin-v1";
const ROOT=new URL("./",self.location.href);
const path=name=>new URL(name,ROOT);
const clientId=id=>/^[A-Za-z0-9_-]{1,80}$/.test(id||"");
const validRoute=u=>u.origin===ROOT.origin&&(u.pathname===path("index.html").pathname||(u.pathname===path("apps/admin/home").pathname||u.pathname===path("apps/business/home").pathname)||/^\/apps\/(owner|client)\/[A-Za-z0-9_-]{1,80}\/home$/.test(u.pathname));
self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch",e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=="GET"||u.origin!==ROOT.origin)return;
 if([path("pwa/client.webmanifest").pathname,path("pwa/owner.webmanifest").pathname].includes(u.pathname)){
  const owner=u.pathname===path("pwa/owner.webmanifest").pathname;
  const id=u.searchParams.get("business");
  if(!clientId(id))return;
  const scope=path("apps/"+(owner?"owner":"client")+"/"+id+"/");const start=new URL("home",scope);start.searchParams.set(owner?"empresa":"cliente","app");start.searchParams.set("business",id);
  const name=(u.searchParams.get("name")||"SAMBRIX Cliente").slice(0,60);
  const color=/^#[0-9a-f]{6}$/i.test(u.searchParams.get("color")||"")?u.searchParams.get("color"):"#142d40";
  const icons=[192,512].map(size=>({src:path("pwa/"+(owner?"owner":"client")+"-icon-"+size+".png?business="+encodeURIComponent(id)).href,sizes:size+"x"+size,type:"image/png",purpose:"any"}));
  e.respondWith(new Response(JSON.stringify({id:scope.pathname,name,short_name:name.slice(0,22),start_url:start.href,scope:scope.href,display:"standalone",background_color:"#ffffff",theme_color:color,icons}),{headers:{"Content-Type":"application/manifest+json","Cache-Control":"no-store"}}));
 }
 if(/^(client|owner)-icon-(192|512)\.png$/.test(u.pathname.split("/").pop())&&u.pathname.startsWith(path("pwa/").pathname)&&clientId(u.searchParams.get("business"))){
  e.respondWith(caches.open(BRAND_CACHE).then(c=>c.match(u.href)).then(r=>r||fetch(path("pwa/icon-"+(u.pathname.includes("192")?"192":"512")+".png"))));
 }
});
/* Incoming push only. A trusted sender (not the browser client) is required.
   Deliberately generic: no customer, business records or financial data on lock screens. */
self.addEventListener("push",e=>{
 e.waitUntil((async()=>{let payload;try{payload=e.data?.json();}catch{}
 if(payload?.sambrixPush===1){
  const {businessId,kind,uid,type,tag}=payload;
  if(!clientId(businessId)||!["business","client"].includes(kind)||!/^[A-Za-z0-9_-]{1,128}$/.test(uid||"")||!/^sambrix-[a-f0-9]{24}$/.test(tag||""))return;
  const cache=await caches.open("sambrix-webpush-optin-v1"),saved=await cache.match(path("pwa/push-optin/"+businessId+"/"+kind+"/"+uid).href);
  if(!saved)return;
  let route;try{route=new URL(await saved.text(),ROOT);}catch{return;}
  if(!validRoute(route)||route.searchParams.get("business")!==businessId||route.searchParams.get(kind==="client"?"cliente":"empresa")!=="app")return;
  const messages={es:{booking:"Nueva solicitud de cita. Consulta Avisos.",attendance:"Un cliente confirmó su asistencia. Consulta Avisos.",cancel:"Solicitud de cancelación. Consulta Avisos.",reschedule:"Solicitud de cambio de horario. Consulta Avisos.",change:"Tienes una solicitud pendiente.",response:"Hay una respuesta a tu solicitud de cita.",direct:"Tienes novedades en tus citas.",test:"Notificación automática de prueba de SAMBRIX."},en:{booking:"New appointment request. Check Alerts.",attendance:"A client confirmed attendance. Check Alerts.",cancel:"Cancellation request. Check Alerts.",reschedule:"Reschedule request. Check Alerts.",change:"You have a pending request.",response:"There is a response to your appointment request.",direct:"There are updates to your appointments.",test:"SAMBRIX automatic push test."},pt:{booking:"Nova solicitação de agendamento. Consulte Avisos.",attendance:"Um cliente confirmou presença. Consulte Avisos.",cancel:"Pedido de cancelamento. Consulte Avisos.",reschedule:"Pedido de reagendamento. Consulte Avisos.",change:"Você tem uma solicitação pendente.",response:"Há uma resposta ao seu agendamento.",direct:"Há novidades em seus agendamentos.",test:"Notificação automática de teste SAMBRIX."}};
  const msg=messages[payload.lang]||messages.es;
  await self.registration.showNotification("SAMBRIX",{body:msg[type]||msg.direct,icon:path("pwa/"+(kind==="client"?"client":"owner")+"-icon-192.png?business="+encodeURIComponent(businessId)).href,tag,data:{url:route.href}});
  return;
 }
 const cache=await caches.open(PUSH_CACHE),saved=await cache.match(path("pwa/push-device-optin").href);if(!saved)return;let route;try{route=new URL(await saved.text(),ROOT);}catch{return;}if(!validRoute(route))return;await self.registration.showNotification("SAMBRIX",{body:"Tienes un nuevo aviso. Abre la aplicación para consultarlo.",icon:path("pwa/icon-192.png").href,tag:"sambrix-remote-notice",data:{url:route.href}});})());
});
self.addEventListener("notificationclick",e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const u=new URL(e.notification.data?.url||path("index.html").href,ROOT);
  if(!validRoute(u))return;
  const list=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  const match=list.find(c=>c.url===u.href);
  if(match){await match.focus();return;}
  await self.clients.openWindow(u.href);
 })());
});
