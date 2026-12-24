/* SAMBRIX install and device alerts. No privileged Firebase credentials in the browser. */
const ROOT=new URL("../../",import.meta.url),path=name=>new URL(name,ROOT);
const params=new URLSearchParams(location.search),business=params.get("business")||"";
const isClient=params.get("cliente")==="app"&&/^[A-Za-z0-9_-]{1,80}$/.test(business);
const BRAND_CACHE="sambrix-public-install-brand-v1";
const PUSH_TEST=params.get("pwaPushTest")==="1";
const PUSH_CACHE="sambrix-device-push-optin-v1";
let testMessaging=null,testToken="";
const lang=()=>{const l=(window.SambrixLanguage?.language||document.documentElement.lang||"es").toLowerCase();return l.startsWith("pt")?"pt":l.startsWith("en")?"en":"es";};
const copy={
 es:{install:"Instalar app",heading:"Instalación y avisos",native:"Instalar ahora",instructions:"En Chrome o Edge, abre el menú e instala la aplicación. En iPhone, abre Safari, toca Compartir y Añadir a pantalla de inicio.",installed:"Ya estás usando la aplicación instalada.",wait:"Preparando la instalación personalizada…",allow:"Activar avisos del dispositivo",test:"Probar notificación",off:"Desactivar avisos de esta app",close:"Cerrar",enabled:"Avisos del dispositivo habilitados. Los avisos de citas llegan mientras la aplicación está abierta o en segundo plano con conexión. Los avisos con la app cerrada requieren un emisor push configurado.",denied:"Permiso no concedido. En Chrome, toca el icono de ajustes junto a la dirección → Permisos → Notificaciones → Permitir. Revisa también los permisos de Chrome en tu teléfono.",unsupported:"Este navegador no admite esta función o requiere HTTPS.",disabled:"Avisos desactivados para esta aplicación.",testSent:"Prueba enviada. Comprueba el centro de notificaciones.",booking:"Nueva solicitud de cita. Consulta tu negocio.",change:"El estado de una cita ha cambiado. Consulta la aplicación.",testBody:"Esta es una notificación de prueba de SAMBRIX."},
 en:{install:"Install app",heading:"Installation and alerts",native:"Install now",instructions:"In Chrome or Edge, open the menu and install the app. On iPhone, open Safari, tap Share and Add to Home Screen.",installed:"You are using the installed app.",wait:"Preparing branded installation…",allow:"Enable device alerts",test:"Test notification",off:"Disable alerts for this app",close:"Close",enabled:"Device alerts enabled. Appointment alerts arrive while the app is open or running in the background with a connection. Closed-app alerts require a configured push sender.",denied:"Permission was not granted. Change it in browser settings.",unsupported:"This browser does not support this feature or HTTPS is required.",disabled:"Alerts disabled for this app.",testSent:"Test sent. Check your notification center.",booking:"New appointment request. Check your business.",change:"An appointment status changed. Check the app.",testBody:"This is a SAMBRIX test notification."},
 pt:{install:"Instalar app",heading:"Instalação e avisos",native:"Instalar agora",instructions:"No Chrome ou Edge, abra o menu e instale o aplicativo. No iPhone, use Safari, Compartilhar e Adicionar à Tela de Início.",installed:"Você está usando o aplicativo instalado.",wait:"Preparando a instalação personalizada…",allow:"Ativar avisos do dispositivo",test:"Testar notificação",off:"Desativar avisos deste app",close:"Fechar",enabled:"Avisos do dispositivo ativados. Os avisos de agendamento chegam com o app aberto ou em segundo plano com conexão. Avisos com o app fechado exigem um emissor push configurado.",denied:"Permissão negada. Altere nas configurações do navegador.",unsupported:"Este navegador não suporta a função ou exige HTTPS.",disabled:"Avisos desativados para este aplicativo.",testSent:"Teste enviado. Confira o centro de notificações.",booking:"Novo pedido de agendamento. Consulte seu negócio.",change:"O estado de um agendamento mudou. Consulte o app.",testBody:"Esta é uma notificação de teste do SAMBRIX."}
};
const t=k=>copy[lang()][k],key="sambrix-device-alerts-v1:"+(isClient?business:"business");
let prompt=null,reg=null,brandReady=!isClient,brand=null,dialog=null,status=null,brandGeneration=0;
function currentURL(){const u=path("index.html");if(isClient){u.searchParams.set("cliente","app");u.searchParams.set("business",business);}return u.href;}
function el(tag,text){const x=document.createElement(tag);if(text)x.textContent=text;return x;}
function btn(text,fn){const b=el("button",text);b.type="button";b.className="btn secondary";b.addEventListener("click",fn);return b;}
function enabled(){try{return localStorage.getItem(key)==="1";}catch{return false;}}
function setEnabled(v){try{localStorage.setItem(key,v?"1":"0");}catch{}}
function installed(){return matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;}
function setStatus(text){if(status)status.textContent=text;}
function manifest(href){const u=new URL(href,ROOT);if(u.origin!==ROOT.origin)return;let l=document.querySelector('link[rel="manifest"]');if(!l){l=document.createElement("link");l.rel="manifest";l.crossOrigin="use-credentials";l.href=u.href;document.head.append(l);}else{l.crossOrigin="use-credentials";if(l.href!==u.href)l.href=u.href;}}
function touchIcon(href){const u=new URL(href,ROOT);if(u.origin!==ROOT.origin)return;for(const rel of ["apple-touch-icon","icon"]){let l=document.querySelector(`link[rel="${rel}"]`);if(!l){l=document.createElement("link");l.rel=rel;l.href=u.href;document.head.append(l);}else l.href=u.href;if(rel==="icon")l.type="image/png";}}
const validColor=v=>/^#[0-9a-f]{6}$/i.test(v||"")?v:"#142d40";
function safeLogo(v){if(typeof v!=="string")return "";if(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)&&v.length<600000)return v;try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
async function loadLogo(src){return await new Promise(resolve=>{if(!src)return resolve(null);const img=new Image();let done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};const timer=setTimeout(()=>finish(null),2500);img.crossOrigin="anonymous";img.onload=()=>finish(img);img.onerror=()=>finish(null);img.src=src;});}
async function brandIcons(b,name,color){
 const logo=await loadLogo(safeLogo(b.logo)),cache=await caches.open(BRAND_CACHE);
 for(const n of [192,512]){
  const canvas=document.createElement("canvas");canvas.width=n;canvas.height=n;const c=canvas.getContext("2d");c.fillStyle=color;c.fillRect(0,0,n,n);
  if(logo&&logo.naturalWidth&&logo.naturalHeight){const scale=.78*n/Math.max(logo.naturalWidth,logo.naturalHeight),w=logo.naturalWidth*scale,h=logo.naturalHeight*scale;c.fillStyle="#fff";c.fillRect(.06*n,.06*n,.88*n,.88*n);c.drawImage(logo,(n-w)/2,(n-h)/2,w,h);}
  else{c.fillStyle="#fff";c.font="bold "+Math.round(n*.51)+"px system-ui";c.textAlign="center";c.textBaseline="middle";c.fillText(Array.from(name.trim())[0]?.toUpperCase()||"S",n/2,n/2);}
  let blob;try{blob=await new Promise(r=>canvas.toBlob(r,"image/png"));}catch{blob=null;}
  if(blob)await cache.put(path("pwa/client-icon-"+n+".png?business="+encodeURIComponent(business)).href,new Response(blob,{headers:{"Content-Type":"image/png"}}));
 }
}
async function setClientBrand(data){
 if(!isClient||!data||(data.id&&data.id!==business)||!["Activo","Prueba"].includes(data.status))return;
 const b=data.branding||{},name=String(b.brandName||data.name||"SAMBRIX Cliente").trim().slice(0,60)||"SAMBRIX Cliente",color=validColor(b.primary);
 brand={...b,name,color};const generation=++brandGeneration;
 try{
  if(!reg||!navigator.serviceWorker.controller)return;
  await brandIcons(b,name,color);if(generation!==brandGeneration)return;
  const m=path("pwa/client.webmanifest");m.searchParams.set("business",business);m.searchParams.set("name",name);m.searchParams.set("color",color);
  manifest(m.href);touchIcon(path("pwa/client-icon-192.png?business="+encodeURIComponent(business)).href);
  brandReady=true;document.title=name;document.querySelector('meta[name="theme-color"]')?.setAttribute("content",color);
 }catch(e){console.warn("[SAMBRIX install]",e);}
}
async function show(body,tag){
 if(!reg||!enabled()||typeof Notification==="undefined"||Notification.permission!=="granted")return false;
 await reg.showNotification("SAMBRIX",{body,tag,icon:path("pwa/icon-192.png").href,data:{url:currentURL()}});return true;
}
async function linkPushTest(publicKey){
 if(!PUSH_TEST||!reg||!(/^[A-Za-z0-9_-]{85,90}$/.test(publicKey)))throw Error("Clave pública Web Push inválida.");
 if(typeof Notification==="undefined"||await Notification.requestPermission()!=="granted")throw Error("Permiso de notificaciones no concedido.");
 const {firebaseApp}=await import("../firebase/firebase-core.js");
 if(firebaseApp.options.projectId!=="sambrix-demo")throw Error("Prueba push disponible solo en DEMO.");
 const api=await import("https://www.gstatic.com/firebasejs/12.16.0/firebase-messaging.js");
 if(!await api.isSupported())throw Error("Este dispositivo no admite Firebase Messaging.");
 const messaging=api.getMessaging(firebaseApp);testToken=await api.getToken(messaging,{vapidKey:publicKey,serviceWorkerRegistration:reg});
 if(!testToken)throw Error("No se generó el código de este dispositivo.");testMessaging={api,messaging};
 await (await caches.open(PUSH_CACHE)).put(path("pwa/push-device-optin").href,new Response(currentURL()));setEnabled(true);
}
async function unlinkPushTest(){setEnabled(false);await (await caches.open(PUSH_CACHE)).delete(path("pwa/push-device-optin").href);if(testMessaging){await testMessaging.api.deleteToken(testMessaging.messaging);testMessaging=null;testToken="";}else if(reg){const sub=await reg.pushManager?.getSubscription();if(sub)await sub.unsubscribe();}setEnabled(false);}
function open(){
 if(dialog)dialog.remove();dialog=el("dialog");dialog.className="sambrix-pwa-dialog";dialog.setAttribute("aria-label",t("heading"));
 const h=el("h2",t("heading")),help=el("p",installed()?t("installed"):isClient&&!brandReady?t("wait"):t("instructions"));status=el("p");status.setAttribute("role","status");
 const actions=el("div");actions.className="sambrix-pwa-actions";
 if(!installed()&&prompt&&brandReady)actions.append(btn(t("native"),async()=>{const p=prompt;prompt=null;try{await p.prompt();await p.userChoice;}catch(e){console.warn(e);}dialog.close();}));
 actions.append(btn(t("allow"),async()=>{
  if(!reg||typeof Notification==="undefined"){setStatus(t("unsupported"));return;}
  try{const p=await Notification.requestPermission();if(p!=="granted"){setEnabled(false);setStatus(t("denied"));return;}setEnabled(true);setStatus(t("enabled"));}catch{setStatus(t("unsupported"));}
 }),btn(t("test"),async()=>{try{setStatus(await show(t("testBody"),"sambrix-test")?t("testSent"):t("denied"));}catch{setStatus(t("unsupported"));}}),btn(t("off"),async()=>{try{const optin=await ("caches" in window?caches.open(PUSH_CACHE).then(c=>c.match(path("pwa/push-device-optin").href)):null);if(PUSH_TEST||testMessaging||optin)await unlinkPushTest();else setEnabled(false);setStatus(t("disabled"));}catch{setStatus(t("unsupported"));}}),btn(t("close"),()=>dialog.close()));
 dialog.append(h,help,actions,status);
 if(PUSH_TEST){const section=el("section"),title=el("h3","Prueba push privada · DEMO"),hint=el("p","Solo para comprobar la recepción manual desde Firebase Console. No envía avisos automáticos ni comparte datos de clientes."),input=el("input");input.type="text";input.placeholder="Clave pública Web Push (VAPID)";input.setAttribute("aria-label",input.placeholder);section.append(title,hint,input,btn("Vincular dispositivo de prueba",async()=>{try{await linkPushTest(input.value.trim());setStatus("Dispositivo vinculado. Copia el código y envía una notificación de prueba desde Firebase Console.");}catch(e){setStatus(e.message);}}),btn("Copiar código de prueba",async()=>{if(!testToken){setStatus("Vincula el dispositivo primero.");return;}try{await navigator.clipboard.writeText(testToken);setStatus("Código copiado. Compártelo solo con el administrador de Firebase.");}catch{setStatus("No se pudo copiar el código.");}}));dialog.append(section);}
 document.body.append(dialog);if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
 if(typeof Notification!=="undefined"&&Notification.permission==="denied")setStatus(t("denied"));else if(enabled())setStatus(t("enabled"));
}
function mount(container){if(!container||container.querySelector(".sambrix-install-app"))return;const b=btn(t("install"),open);b.classList.add("sambrix-install-app");container.append(b);}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();if(brandReady)prompt=e;});
window.addEventListener("appinstalled",()=>{prompt=null;});
document.addEventListener("sambrix-pwa-business-booking",e=>{
 if(isClient||!window.FirebaseBridge?.user?.uid||window.SaaS?.getContext?.()?.businessId!==e.detail?.businessId||!window.SaaS?.canManageBookingInbox?.())return;
 void show(t("booking"),"sambrix-booking").catch(()=>{});
});
document.addEventListener("sambrix-pwa-client-change",e=>{
 if(!isClient||e.detail?.businessId!==business||window.SambrixClientCloud?.currentUser?.()?.uid!==e.detail?.uid||!window.SambrixClientCloud?.currentClient?.())return;
 void show(t("change"),"sambrix-client-change").catch(()=>{});
});
window.SambrixPWA={mount,setClientBrand};
async function boot(){
 if(!isClient){manifest(path("pwa/business.webmanifest").href);touchIcon(path("pwa/icon-192.png").href);mount(document.querySelector(".portal-header-actions"));mount(document.querySelector(".top-actions"));}
 if(!window.isSecureContext||!("serviceWorker" in navigator))return;
 try{reg=await navigator.serviceWorker.register(path("sambrix-sw.js").href,{scope:ROOT.pathname});await navigator.serviceWorker.ready;if(brand)await setClientBrand({id:business,status:"Activo",branding:{...brand,brandName:brand.name,primary:brand.color}});navigator.serviceWorker.addEventListener("controllerchange",()=>{if(brand)void setClientBrand({id:business,status:"Activo",branding:{...brand,brandName:brand.name,primary:brand.color}});});}catch(e){console.warn("[SAMBRIX service worker]",e);}
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});else void boot();
