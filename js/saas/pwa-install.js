/* SAMBRIX install and device alerts. No privileged Firebase credentials in the browser. */
const ROOT=new URL("../../",import.meta.url),path=name=>new URL(name,ROOT);
const params=new URLSearchParams(location.search),business=params.get("business")||"";
const isClient=params.get("cliente")==="app"&&/^[A-Za-z0-9_-]{1,80}$/.test(business);
const isOwner=!isClient&&params.get("empresa")==="app"&&/^[A-Za-z0-9_-]{1,80}$/.test(business);
const isAdminRoute=location.pathname===path("apps/admin/home").pathname;
const isCompaniesRoute=location.pathname===path("apps/business/home").pathname;
const adminURL=()=>path("apps/admin/home").href,companiesURL=()=>path("apps/business/home").href;
const managementIcon=()=>path(isAdminRoute?"pwa/admin-icon-192.png":"pwa/icon-192.png").href;
const businessRoles=["owner","admin","manager","reception","cashier","barber"];
const inOwnerRoute=id=>location.pathname===path("apps/owner/"+id+"/home").pathname;
const inClientRoute=id=>location.pathname===path("apps/client/"+id+"/home").pathname;
const BRAND_CACHE="sambrix-public-install-brand-v1";
const PUSH_TEST=params.get("pwaPushTest")==="1";
const PUSH_CACHE="sambrix-device-push-optin-v1";
let testMessaging=null,testToken="";
const lang=()=>{const l=(window.SambrixLanguage?.language||document.documentElement.lang||"es").toLowerCase();return l.startsWith("pt")?"pt":l.startsWith("en")?"en":"es";};
const copy={
 es:{install:"Instalar app",heading:"Instalación y avisos",native:"Instalar ahora",instructions:"En Chrome o Edge, abre el menú e instala la aplicación. En iPhone, abre Safari, toca Compartir y Añadir a pantalla de inicio.",installed:"Ya estás usando la aplicación instalada.",wait:"Preparando la instalación personalizada…",allow:"Activar avisos del dispositivo",test:"Probar notificación",off:"Desactivar avisos de esta app",close:"Cerrar",enabled:"Avisos del dispositivo habilitados. Los avisos de citas llegan mientras la aplicación está abierta o en segundo plano con conexión. Los avisos con la app cerrada requieren un emisor push configurado.",denied:"Permiso no concedido. En Chrome, toca el icono de ajustes junto a la dirección → Permisos → Notificaciones → Permitir. Revisa también los permisos de Chrome en tu teléfono.",unsupported:"Este navegador no admite esta función o requiere HTTPS.",disabled:"Avisos desactivados para esta aplicación.",testSent:"Prueba enviada. Comprueba el centro de notificaciones.",booking:"Tienes un nuevo aviso de cita. Consulta Avisos en tu negocio.",change:"Tienes novedades en tus citas. Consulta la aplicación.",testBody:"Esta es una notificación de prueba de SAMBRIX."},
 en:{install:"Install app",heading:"Installation and alerts",native:"Install now",instructions:"In Chrome or Edge, open the menu and install the app. On iPhone, open Safari, tap Share and Add to Home Screen.",installed:"You are using the installed app.",wait:"Preparing branded installation…",allow:"Enable device alerts",test:"Test notification",off:"Disable alerts for this app",close:"Close",enabled:"Device alerts enabled. Appointment alerts arrive while the app is open or running in the background with a connection. Closed-app alerts require a configured push sender.",denied:"Permission was not granted. Change it in browser settings.",unsupported:"This browser does not support this feature or HTTPS is required.",disabled:"Alerts disabled for this app.",testSent:"Test sent. Check your notification center.",booking:"You have a new appointment alert. Check your business alerts.",change:"There are updates to your appointments. Check the app.",testBody:"This is a SAMBRIX test notification."},
 pt:{install:"Instalar app",heading:"Instalação e avisos",native:"Instalar agora",instructions:"No Chrome ou Edge, abra o menu e instale o aplicativo. No iPhone, use Safari, Compartilhar e Adicionar à Tela de Início.",installed:"Você está usando o aplicativo instalado.",wait:"Preparando a instalação personalizada…",allow:"Ativar avisos do dispositivo",test:"Testar notificação",off:"Desativar avisos deste app",close:"Fechar",enabled:"Avisos do dispositivo ativados. Os avisos de agendamento chegam com o app aberto ou em segundo plano com conexão. Avisos com o app fechado exigem um emissor push configurado.",denied:"Permissão negada. Altere nas configurações do navegador.",unsupported:"Este navegador não suporta a função ou exige HTTPS.",disabled:"Avisos desativados para este aplicativo.",testSent:"Teste enviado. Confira o centro de notificações.",booking:"Você tem um novo aviso de agendamento. Consulte os avisos da empresa.",change:"Há novidades nos seus agendamentos. Consulte o app.",testBody:"Esta é uma notificação de teste do SAMBRIX."}
};
const t=k=>copy[lang()][k];
function deviceKey(){const id=String(window.SaaS?.session?.businessId||"");return "sambrix-device-alerts-v1:"+(isClient?business:isOwner?"owner:"+business:isAdminRoute?"business":id?"company:"+id:"companies");}
let prompt=null,reg=null,brandReady=(isAdminRoute||isCompaniesRoute)&&!isClient&&!isOwner,brand=null,dialog=null,status=null,brandGeneration=0;
function brandedURL(type,id){const u=path("apps/"+type+"/"+id+"/home");u.searchParams.set(type==="owner"?"empresa":"cliente","app");u.searchParams.set("business",id);return u.href;}
function ownerURL(id){return brandedURL("owner",id);}
function currentURL(){if(isOwner)return ownerURL(business);if(isClient)return brandedURL("client",business);return isAdminRoute||window.SaaS?.session?.role==="superadmin"?adminURL():companiesURL();}
function installRoute(url){const u=new URL(url);if(PUSH_TEST)u.searchParams.set("pwaPushTest","1");location.assign(u.href);}
function ownerData(){
 const saas=window.SaaS,session=saas?.session,uid=window.FirebaseBridge?.user?.uid,id=String(session?.businessId||"");
 if(!uid||uid!==session?.user?.uid||!["owner","admin"].includes(session?.role)||saas?.isSuperAdmin?.()||!/^[-\w]{1,80}$/.test(id))return null;
 const ctx=saas.getContext?.(),state=window.App?.db,b=saas.currentBusiness?.();
 if(ctx?.support||ctx?.businessId!==id||b?.id!==id||state?.meta?.businessId!==id||!window.SaaSCloudProduction?.isTenantReady?.(id)||!["Activo","Prueba"].includes(b.status))return null;
 const config=state.business?.clientApp||{};
 return {id,name:String(config.brandName||b.brand?.name||b.name||"SAMBRIX").trim().slice(0,52)||"SAMBRIX",color:validColor(config.primary||b.brand?.primaryColor),logo:config.logo||""};
}
const ownerMessages={es:{wait:"Inicia sesión con el propietario autorizado de esta empresa y espera la sincronización para instalar su app.",open:"Abrir instalación personalizada",invalid:"Esta instalación corresponde a otra empresa. Entra con su cuenta autorizada."},en:{wait:"Sign in with the authorized business owner and wait for synchronization.",open:"Open branded installation",invalid:"This installation belongs to another business. Sign in with its authorized account."},pt:{wait:"Entre com o proprietário autorizado e aguarde a sincronização.",open:"Abrir instalação personalizada",invalid:"Esta instalação pertence a outra empresa. Entre com sua conta autorizada."}};
const ownerText=k=>ownerMessages[lang()][k];
function el(tag,text){const x=document.createElement(tag);if(text)x.textContent=text;return x;}
function btn(text,fn){const b=el("button",text);b.type="button";b.className="btn secondary";b.addEventListener("click",fn);return b;}
function enabled(){try{return localStorage.getItem(deviceKey())==="1";}catch{return false;}}
function setEnabled(v){try{localStorage.setItem(deviceKey(),v?"1":"0");}catch{}}
function installed(){return matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;}
function setStatus(text){if(status)status.textContent=text;}
const remoteEnabled={"es":"Avisos automáticos activados. Pueden llegar incluso con la app cerrada.","en":"Automatic alerts enabled. They can arrive even while the app is closed.","pt":"Avisos automáticos ativados. Podem chegar mesmo com o app fechado."};
const remoteUnavailable={es:"Avisos locales activados. No se pudo vincular el envío automático; vuelve a intentarlo.",en:"Local alerts enabled. Automatic alerts could not be linked; try again.",pt:"Avisos locais ativados. Não foi possível vincular avisos automáticos; tente novamente."};
const remoteTest={es:"Prueba push enviada. Revisa las notificaciones del dispositivo.",en:"Push test sent. Check your device notifications.",pt:"Teste push enviado. Confira as notificações do dispositivo."};
function manifest(href){const u=new URL(href,ROOT);if(u.origin!==ROOT.origin)return;let l=document.querySelector('link[rel="manifest"]');if(!l){l=document.createElement("link");l.rel="manifest";l.crossOrigin="use-credentials";l.href=u.href;document.head.append(l);}else{l.crossOrigin="use-credentials";if(l.href!==u.href)l.href=u.href;}}
function touchIcon(href){const u=new URL(href,ROOT);if(u.origin!==ROOT.origin)return;for(const rel of ["apple-touch-icon","icon"]){let l=document.querySelector(`link[rel="${rel}"]`);if(!l){l=document.createElement("link");l.rel=rel;l.href=u.href;document.head.append(l);}else l.href=u.href;if(rel==="icon")l.type="image/png";}}
const validColor=v=>/^#[0-9a-f]{6}$/i.test(v||"")?v:"#142d40";
function safeLogo(v){if(typeof v!=="string")return "";if(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)&&v.length<600000)return v;try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}}
async function loadLogo(src){return await new Promise(resolve=>{if(!src)return resolve(null);const img=new Image();let done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};const timer=setTimeout(()=>finish(null),2500);img.crossOrigin="anonymous";img.onload=()=>finish(img);img.onerror=()=>finish(null);img.src=src;});}
async function brandIcons(b,name,color,variant="client"){
 const logo=await loadLogo(safeLogo(b.logo)),cache=await caches.open(BRAND_CACHE);
 for(const n of [192,512]){
  const canvas=document.createElement("canvas");canvas.width=n;canvas.height=n;const c=canvas.getContext("2d");c.fillStyle=color;c.fillRect(0,0,n,n);
  if(logo&&logo.naturalWidth&&logo.naturalHeight){const scale=.78*n/Math.max(logo.naturalWidth,logo.naturalHeight),w=logo.naturalWidth*scale,h=logo.naturalHeight*scale;c.fillStyle="#fff";c.fillRect(.06*n,.06*n,.88*n,.88*n);c.drawImage(logo,(n-w)/2,(n-h)/2,w,h);}
  else{c.fillStyle="#fff";c.font="bold "+Math.round(n*.51)+"px system-ui";c.textAlign="center";c.textBaseline="middle";c.fillText(Array.from(name.trim())[0]?.toUpperCase()||"S",n/2,n/2);}
  let blob;try{blob=await new Promise(r=>canvas.toBlob(r,"image/png"));}catch{blob=null;}
  if(blob)await cache.put(path("pwa/"+variant+"-icon-"+n+".png?business="+encodeURIComponent(business)).href,new Response(blob,{headers:{"Content-Type":"image/png"}}));
 }
}
async function setClientBrand(data){
 if(!isClient||!inClientRoute(business)||!data||(data.id&&data.id!==business)||!["Activo","Prueba"].includes(data.status))return;
 const b=data.branding||{},name=String(b.brandName||data.name||"SAMBRIX Cliente").trim().slice(0,60)||"SAMBRIX Cliente",color=validColor(b.primary);
 brand={...b,name,color};const generation=++brandGeneration;
 try{
  if(!reg||!navigator.serviceWorker.controller)return;
  await brandIcons(b,name,color);if(generation!==brandGeneration)return;
  const m=path("pwa/client.webmanifest");m.searchParams.set("business",business);m.searchParams.set("name",name);m.searchParams.set("color",color);m.searchParams.set("v","5");
  manifest(m.href);touchIcon(path("pwa/client-icon-192.png?business="+encodeURIComponent(business)).href);
  brandReady=true;document.title=name;document.querySelector('meta[name="theme-color"]')?.setAttribute("content",color);
 }catch(e){console.warn("[SAMBRIX install]",e);}
}

const ownerLoginCopy={es:{fallback:"Acceso a tu negocio",subtitle:"Ingresa con la cuenta autorizada de esta empresa.",company:"SAMBRIX Empresas",companySub:"Ingresa con el correo y la contraseña asignados a tu empresa.",admin:"SAMBRIX Admin",adminSub:"Acceso reservado a la administración de la plataforma.",wrong:"Esta cuenta no corresponde a esta aplicación. Cambia de cuenta para continuar.",switch:"Cambiar cuenta"},en:{fallback:"Business sign-in",subtitle:"Sign in with this business's authorized account.",company:"SAMBRIX Business",companySub:"Sign in with your assigned business account.",admin:"SAMBRIX Admin",adminSub:"Access reserved for platform administrators.",wrong:"This account does not belong to this application. Change accounts to continue.",switch:"Change account"},pt:{fallback:"Acesso ao seu negócio",subtitle:"Entre com a conta autorizada desta empresa.",company:"SAMBRIX Empresas",companySub:"Entre com a conta atribuída à sua empresa.",admin:"SAMBRIX Admin",adminSub:"Acesso reservado à administração da plataforma.",wrong:"Esta conta não pertence a este aplicativo. Troque de conta para continuar.",switch:"Trocar conta"}};
const ownerProfileURL=()=>path("pwa/owner-brand.json?business="+encodeURIComponent(business)).href;
async function paintOwnerEntry(){
 const login=document.getElementById("loginView");if(!login||login.classList.contains("hidden"))return;
 const messages=ownerLoginCopy[lang()],title=login.querySelector("h1"),subtitle=login.querySelector("p");
 if(isAdminRoute||isCompaniesRoute){const name=isAdminRoute?messages.admin:messages.company;if(title)title.textContent=name;if(subtitle)subtitle.textContent=isAdminRoute?messages.adminSub:messages.companySub;const logo=login.querySelector(".logo");if(logo&&!logo.querySelector("img")){const img=el("img");img.alt=name;img.src=managementIcon();img.style.cssText="width:100%;height:100%;object-fit:contain;border-radius:inherit";logo.replaceChildren(img);}document.title=name;return;}
 if(!isOwner||!inOwnerRoute(business))return;
 let saved=null,icon=false;
 try{const cache=await caches.open(BRAND_CACHE),response=await cache.match(ownerProfileURL());if(response)saved=await response.json();icon=!!(await cache.match(path("pwa/owner-icon-192.png?business="+encodeURIComponent(business)).href));}catch{}
 if(login.classList.contains("hidden"))return;
 const name=String(brand?.name||saved?.name||"").trim().slice(0,52),logo=login.querySelector(".logo");
 if(title)title.textContent=name?name+" · Gestión":messages.fallback;
 if(subtitle)subtitle.textContent=messages.subtitle;
 if(logo&&icon&&!logo.querySelector("img")){const img=el("img");img.alt=name||"Logo";img.src=path("pwa/owner-icon-192.png?business="+encodeURIComponent(business)).href;img.style.cssText="width:100%;height:100%;object-fit:contain;border-radius:inherit";logo.replaceChildren(img);}
 if(name)document.title=name+" · Gestión";if(icon&&navigator.serviceWorker?.controller)touchIcon(path("pwa/owner-icon-192.png?business="+encodeURIComponent(business)).href);
}
// Invalid accounts are signed out of this app only. The form becomes usable again.
function ownerRetryMessage(){
 const messages={
  es:{admin:"Esta cuenta no tiene permiso de SuperAdmin. Puedes intentar con otra cuenta.",company:"Esta cuenta no tiene acceso a SAMBRIX Empresas. Ingresa con otra cuenta de una empresa autorizada.",owner:"Esta instalación corresponde a una empresa concreta. Usa su cuenta autorizada o abre SAMBRIX Empresas para otra empresa."},
  en:{admin:"This account does not have SuperAdmin permission. Try another account.",company:"This account cannot access SAMBRIX Business. Sign in with another authorized business account.",owner:"This installation belongs to one business. Use its authorized account or SAMBRIX Business for another business."},
  pt:{admin:"Esta conta não possui permissão de SuperAdmin. Tente outra conta.",company:"Esta conta não tem acesso ao SAMBRIX Empresas. Entre com outra conta de uma empresa autorizada.",owner:"Esta instalação pertence a uma empresa. Use sua conta autorizada ou o SAMBRIX Empresas para outra empresa."}
 };
 return messages[lang()][isAdminRoute?"admin":isOwner?"owner":"company"];
}
function ownerMismatch(active,retry=false){
 const login=document.getElementById("loginView");if(!login)return;
 const messages=ownerLoginCopy[lang()];let notice=login.querySelector("#sambrixOwnerAccountMismatch");
 if(active&&!notice){
  notice=el("div");notice.id="sambrixOwnerAccountMismatch";notice.setAttribute("role","alert");
  const text=el("p",messages.wrong),change=btn(messages.switch,async()=>{change.disabled=true;try{await window.SaaS.signOutToPortal();document.getElementById("loginUser")?.focus();}catch(e){console.warn("[SAMBRIX change account]",e);change.disabled=false;}});
  notice.append(text,change);login.querySelector(".login-card")?.append(notice);
 }else if(!active&&notice)notice.remove();
 if(active&&notice){notice.querySelector("p").textContent=retry?ownerRetryMessage():messages.wrong;const b=notice.querySelector("button");if(b)b.disabled=!retry;}
 for(const id of ["loginUser","loginPin","loginBtn"]){const input=document.getElementById(id);if(input){if(active&&!retry){input.dataset.sambrixOwnerLocked="1";input.disabled=true;}else if(input.dataset.sambrixOwnerLocked==="1"){delete input.dataset.sambrixOwnerLocked;input.disabled=false;}}}
}
function installOwnerEntry(){
 if(!isAdminRoute&&!isCompaniesRoute&&(!isOwner||!inOwnerRoute(business)))return;
 const s=window.SaaS;if(!s?.portal?.show||!s.portal.openLogin||!s.routeSession||s.__ownerEntryInstalled)return;
 s.__ownerEntryInstalled=true;
 const baseShow=s.portal.show,baseLogin=s.portal.openLogin,baseRoute=s.routeSession,baseOwnerLogin=s.ownerLoginFirebase;
 let rejecting=null;
 const rejectAccount=()=>{
  if(rejecting)return rejecting;
  rejecting=(async()=>{
   try{await s.signOutToPortal();}catch(e){console.warn("[SAMBRIX rejected account cleanup]",e);}
   s.lastBusinessLoginError=ownerRetryMessage();
   ownerMismatch(true,true);
  })().finally(()=>{rejecting=null;});
  return rejecting;
 };
 s.portal.openLogin=function(){const value=baseLogin.call(this,isAdminRoute?"superadmin":"business");ownerMismatch(false);void paintOwnerEntry();return value;};
 s.portal.show=function(){baseShow.call(this);return this.openLogin();};
 if(typeof baseOwnerLogin==="function"&&!isAdminRoute)s.ownerLoginFirebase=async function(...args){
  // A failed role check must never leave a signed-in wrong-role account in this app.
  if(rejecting)await rejecting;
  s.lastBusinessLoginError="";ownerMismatch(false);
  const result=await baseOwnerLogin.apply(this,args);
  if(result&&businessRoles.includes(s.normalizeRole?.(result.role)||result.role)&&(!isOwner||result.business?.id===business))return result;
  if(window.FirebaseBridge?.user?.uid)await rejectAccount();
  return null;
 };
 s.routeSession=function(...args){
  const session=s.session,role=session?.role||"guest",uid=window.FirebaseBridge?.user?.uid;
  if(role!=="guest"){
   const verified=!!uid&&session?.user?.uid===uid;
   const allowed=isAdminRoute?role==="superadmin":businessRoles.includes(role)&&!!session?.businessId&&s.getContext?.()?.businessId===session.businessId&&!s.getContext?.()?.support&&(!isOwner||session.businessId===business);
   if(!verified||!allowed){
    s.portal.show();
    if(uid){ownerMismatch(true);void rejectAccount();}
    return false;
   }
  }
  ownerMismatch(false);return baseRoute.apply(this,args);
 };
 if(!document.getElementById("sambrixPortal")?.classList.contains("hidden"))s.portal.show();else void paintOwnerEntry();
}

let ownerBrandKey="",ownerPendingKey="";
async function syncOwnerBrand(){
 if(!isOwner||!inOwnerRoute(business))return;
 const data=ownerData();
 if(!data||data.id!==business){
  if(brand||ownerPendingKey){++brandGeneration;brand=null;brandReady=false;prompt=null;ownerBrandKey="";ownerPendingKey="";document.querySelector('link[rel="manifest"]')?.remove();document.title="Acceso a tu negocio";void paintOwnerEntry();}
  return;
 }
 if(!reg||!navigator.serviceWorker.controller)return;
 const identity=JSON.stringify(data);
 if(identity===ownerBrandKey||identity===ownerPendingKey)return;
 ownerPendingKey=identity;const generation=++brandGeneration;
 try{
  await brandIcons(data,data.name,data.color,"owner");
  const verified=ownerData();
  if(generation!==brandGeneration||!verified||JSON.stringify(verified)!==identity)return;
  const m=path("pwa/owner.webmanifest");m.searchParams.set("business",business);m.searchParams.set("name",data.name+" · Gestión");m.searchParams.set("color",data.color);m.searchParams.set("v","5");
  brand={name:data.name,color:data.color};prompt=null;
  try{await (await caches.open(BRAND_CACHE)).put(ownerProfileURL(),new Response(JSON.stringify({name:data.name,color:data.color}),{headers:{"Content-Type":"application/json"}}));}catch{}
  if(generation!==brandGeneration||ownerData()?.id!==business)return;
  manifest(m.href);touchIcon(path("pwa/owner-icon-192.png?business="+encodeURIComponent(business)).href);
  brandReady=true;ownerBrandKey=identity;document.title=data.name+" · Gestión";document.querySelector('meta[name="theme-color"]')?.setAttribute("content",data.color);
 }catch(e){console.warn("[SAMBRIX owner install]",e);}finally{if(generation===brandGeneration)ownerPendingKey="";}
}
async function show(body,tag){
 if(!reg||!enabled()||typeof Notification==="undefined"||Notification.permission!=="granted")return false;
 if(isOwner&&(!brandReady||ownerData()?.id!==business))return false;
 const branded=(isOwner||isClient)&&brandReady&&brand;
 const icon=branded?path("pwa/"+(isOwner?"owner":"client")+"-icon-192.png?business="+encodeURIComponent(business)).href:managementIcon();
 await reg.showNotification(branded?brand.name:isAdminRoute?"SAMBRIX Admin":isCompaniesRoute?"SAMBRIX Empresas":"SAMBRIX",{body,tag,icon,data:{url:currentURL()}});return true;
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
 const owner=ownerData(),waitingOwner=false;
 if(!isClient&&!isOwner&&!isAdminRoute&&!isCompaniesRoute){installRoute(window.SaaS?.session?.role==="superadmin"?adminURL():companiesURL());return;}
 if(isClient&&!inClientRoute(business)){installRoute(brandedURL("client",business));return;}
 // Existing branded owner installations remain usable; new business installs use SAMBRIX Empresas.
 if(isOwner&&!inOwnerRoute(business)){installRoute(companiesURL());return;}
 if(dialog)dialog.remove();dialog=el("dialog");dialog.className="sambrix-pwa-dialog";dialog.setAttribute("aria-label",t("heading"));
 const h=el("h2",t("heading")),help=el("p",(waitingOwner||isOwner&&!brandReady)?(owner&&owner.id!==business?ownerText("invalid"):ownerText("wait")):installed()?t("installed"):isClient&&!brandReady?t("wait"):t("instructions"));status=el("p");status.setAttribute("role","status");
 const actions=el("div");actions.className="sambrix-pwa-actions";
 if(waitingOwner||isOwner&&!brandReady){actions.append(btn(t("close"),()=>dialog.close()));dialog.append(h,help,actions,status);document.body.append(dialog);dialog.showModal();void syncOwnerBrand();return;}
 if(!installed()&&prompt&&brandReady)actions.append(btn(t("native"),async()=>{const p=prompt;prompt=null;try{await p.prompt();await p.userChoice;}catch(e){console.warn(e);}dialog.close();}));
 const loginRequired=(isAdminRoute||isCompaniesRoute)&&(!window.FirebaseBridge?.user?.uid||!(isAdminRoute?window.SaaS?.session?.role==="superadmin":businessRoles.includes(window.SaaS?.session?.role)));
 if(loginRequired){const msg={es:"Inicia sesión para activar y probar los avisos.",en:"Sign in to enable and test alerts.",pt:"Entre para ativar e testar avisos."};actions.append(btn(t("close"),()=>dialog.close()));status.textContent=msg[lang()];dialog.append(h,help,actions,status);document.body.append(dialog);dialog.showModal();return;}
 actions.append(btn(t("allow"),async()=>{
  if(!reg||typeof Notification==="undefined"){setStatus(t("unsupported"));return;}
  try{const p=await Notification.requestPermission();if(p!=="granted"){setEnabled(false);setStatus(t("denied"));return;}setEnabled(true);if(PUSH_TEST){setStatus(t("enabled"));return;}try{if(await window.SambrixPush?.enable?.())setStatus(remoteEnabled[lang()]);else setStatus(remoteUnavailable[lang()]);}catch{setStatus(remoteUnavailable[lang()]);}}catch{setStatus(t("unsupported"));}
 }),btn(t("test"),async()=>{try{if(await window.SambrixPush?.active?.()){const r=await window.SambrixPush.test();setStatus(r.sent?remoteTest[lang()]:({es:"Prueba ya enviada recientemente o dispositivo sin registrar.",en:"Test sent recently or device not registered.",pt:"Teste já enviado recentemente ou dispositivo não cadastrado."})[lang()]);return;}setStatus(await show(t("testBody"),"sambrix-test")?t("testSent"):t("denied"));}catch{setStatus(t("unsupported"));}}),btn(t("off"),async()=>{try{await window.SambrixPush?.disable?.();const optin=await ("caches" in window?caches.open(PUSH_CACHE).then(c=>c.match(path("pwa/push-device-optin").href)):null);if(PUSH_TEST||testMessaging||optin)await unlinkPushTest();else setEnabled(false);setStatus(t("disabled"));}catch{setStatus(t("unsupported"));}}),btn(t("close"),()=>dialog.close()));
 dialog.append(h,help,actions,status);
 if(PUSH_TEST){const section=el("section"),title=el("h3","Prueba push privada · DEMO"),hint=el("p","Solo para comprobar la recepción manual desde Firebase Console. No envía avisos automáticos ni comparte datos de clientes."),input=el("input");input.type="text";input.placeholder="Clave pública Web Push (VAPID)";input.setAttribute("aria-label",input.placeholder);section.append(title,hint,input,btn("Vincular dispositivo de prueba",async()=>{try{await linkPushTest(input.value.trim());setStatus("Dispositivo vinculado. Copia el código y envía una notificación de prueba desde Firebase Console.");}catch(e){setStatus(e.message);}}),btn("Copiar código de prueba",async()=>{if(!testToken){setStatus("Vincula el dispositivo primero.");return;}try{await navigator.clipboard.writeText(testToken);setStatus("Código copiado. Compártelo solo con el administrador de Firebase.");}catch{setStatus("No se pudo copiar el código.");}}));dialog.append(section);}
 document.body.append(dialog);if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
 if(typeof Notification!=="undefined"&&Notification.permission==="denied")setStatus(t("denied"));else if(enabled()){setStatus(t("enabled"));void window.SambrixPush?.active?.().then(v=>{if(v)setStatus(remoteEnabled[lang()]);});}
}

// The presentation is a separate public entry, never the installed management session.
function publicLandingURL(register=false){const u=path("");u.searchParams.set("presentacion","1");if(register)u.searchParams.set("registro","1");return u.href;}
function installPublicEntry(){
 const s=window.SaaS;if(window.SambrixAppScope!=="public"||!s?.portal?.openLogin||s.__publicEntryInstalled)return;
 s.__publicEntryInstalled=true;
 s.portal.openLogin=function(mode){location.assign(mode==="superadmin"?adminURL():companiesURL());};
}
function mountPublicActions(container){
 if(!isCompaniesRoute||!container||container.querySelector(".sambrix-register-links"))return;
 const links=el("div");links.className="sambrix-register-links";
 const hint=el("p","¿Aún no tienes cuenta?");hint.dataset.uiLabel="";
 const a=el("a","Registrar mi empresa");a.href=publicLandingURL(true);a.target="_blank";a.rel="noopener";a.dataset.uiLabel="";a.dataset.registerCompany="";
 const b=el("a","Conocer SAMBRIX");b.href=publicLandingURL();b.target="_blank";b.rel="noopener";b.dataset.uiLabel="";b.dataset.publicPresentation="";
 links.append(hint,a,b);container.append(links);
}
function recommend(){
 if(document.getElementById("sambrixRecommendDialog"))return;
 const role=window.SaaS?.session?.role;
 if(!businessRoles.includes(role)||!window.FirebaseBridge?.user?.uid||!window.SaaS?.session?.businessId)return;
 const url=publicLandingURL(),d=el("dialog");d.className="sambrix-pwa-dialog";d.id="sambrixRecommendDialog";d.setAttribute("aria-label","Recomendar SAMBRIX");
 const title=el("h2","Recomendar SAMBRIX"),description=el("p","Comparte la portada con otra empresa. Para registrar su negocio necesitará una invitación y la aprobación de SAMBRIX.");description.dataset.uiLabel="";
 const label=el("label","Enlace de presentación");const input=el("input");input.type="url";input.readOnly=true;input.value=url;input.setAttribute("aria-label","Enlace de presentación");input.dataset.noTranslate="";label.append(input);
 const status=el("p");status.setAttribute("role","status");
 const actions=el("div");actions.className="sambrix-pwa-actions";
 actions.append(btn("Copiar enlace",async()=>{try{await navigator.clipboard.writeText(url);status.textContent="Enlace copiado.";}catch{input.focus();input.select();status.textContent="Selecciona el enlace y cópialo manualmente.";}}));
 if(typeof navigator.share==="function")actions.append(btn("Compartir",async()=>{const msg={es:"Te recomiendo SAMBRIX para gestionar tu negocio. Solicita una invitación para registrar tu empresa.",en:"I recommend SAMBRIX for managing your business. Request an invitation to register your company.",pt:"Recomendo o SAMBRIX para gerenciar sua empresa. Solicite um convite para registrar seu negócio."};try{await navigator.share({title:"SAMBRIX",text:msg[lang()],url});}catch(e){if(e?.name!=="AbortError"){input.focus();input.select();status.textContent="Selecciona el enlace y cópialo manualmente.";}}}));
 actions.append(btn("Cerrar",()=>d.close()));d.append(title,description,label,actions,status);document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();
}

function mount(container){if(!container||container.querySelector(".sambrix-install-app"))return;const b=btn(t("install"),open);b.classList.add("sambrix-install-app");container.append(b);}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();if(brandReady)prompt=e;});
window.addEventListener("appinstalled",()=>{prompt=null;});
const businessAlertEligible=d=>!isClient&&!!window.FirebaseBridge?.user?.uid&&(!d.uid||d.uid===window.FirebaseBridge.user.uid)&&window.SaaS?.getContext?.()?.businessId===d.businessId&&window.SaaS?.canManageBookingInbox?.()&&enabled()&&typeof Notification!=="undefined"&&Notification.permission==="granted";
async function deliverBusinessAlert(d){
 for(let attempt=0;attempt<12;attempt++){
  if(!businessAlertEligible(d)||await window.SambrixPush?.active?.())return;
  try{if(await show(t("booking"),"sambrix-booking"))return;}catch{return;}
  await new Promise(r=>setTimeout(r,750));
 }
}
document.addEventListener("sambrix-pwa-business-booking",e=>{if(e.detail)void deliverBusinessAlert(e.detail);});
document.addEventListener("sambrix-pwa-client-change",e=>{
 if(!isClient||e.detail?.businessId!==business||window.SambrixClientCloud?.currentUser?.()?.uid!==e.detail?.uid||!window.SambrixClientCloud?.currentClient?.())return;
 void (async()=>{if(!await window.SambrixPush?.active?.())await show(t("change"),"sambrix-client-change");})().catch(()=>{});
});
window.SambrixPWA={mount,setClientBrand,recommend,openAlerts:open};
async function boot(){
 installPublicEntry();installOwnerEntry();
 if(!isClient){if(isAdminRoute||isCompaniesRoute){manifest(path(isAdminRoute?"pwa/business.webmanifest":"pwa/companies.webmanifest").href);touchIcon(managementIcon());mount(document.querySelector("#loginView .login-card"));mountPublicActions(document.querySelector("#loginView .login-card"));}mount(document.querySelector(".portal-hero-actions")||document.querySelector(".portal-header-actions"));mount(document.querySelector(".top-actions"));}
 if(!window.isSecureContext||!("serviceWorker" in navigator))return;
 try{reg=await navigator.serviceWorker.register(path("sambrix-sw.js").href,{scope:ROOT.pathname});await navigator.serviceWorker.ready;if(isOwner){void syncOwnerBrand();setInterval(syncOwnerBrand,800);}if(isClient&&brand)await setClientBrand({id:business,status:"Activo",branding:{...brand,brandName:brand.name,primary:brand.color}});navigator.serviceWorker.addEventListener("controllerchange",()=>{if(isOwner){ownerBrandKey="";document.querySelector('link[rel="manifest"]')?.remove();void syncOwnerBrand();}if(isClient&&brand){document.querySelector('link[rel="manifest"]')?.remove();}if(isClient&&brand)void setClientBrand({id:business,status:"Activo",branding:{...brand,brandName:brand.name,primary:brand.color}});});}catch(e){console.warn("[SAMBRIX service worker]",e);}
}
installPublicEntry();installOwnerEntry();
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});else void boot();
