/* Opt-in Web Push. The server authenticates each event against actual Firestore records. */
import {auth,onAuthStateChanged} from "../firebase/firebase-core.js";
const ROOT=new URL("../../",import.meta.url),api=new URL("api/push",ROOT);
const CACHE="sambrix-webpush-optin-v1";
const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const params=new URLSearchParams(location.search),isClient=params.get("cliente")==="app";
const context=()=>{
 const user=isClient?window.SambrixClientCloud?.currentUser?.():auth.currentUser;
 const businessId=isClient?params.get("business"):String(window.SaaS?.session?.businessId||"");
 const kind=isClient?"client":"business";
 if(!user||!id(user.uid)||!id(businessId)||businessId.length>80)return null;
 if(isClient&&!window.SambrixClientCloud?.currentClient?.())return null;
 if(!isClient&&(!["owner","admin","manager","reception"].includes(window.SaaS?.session?.role)||window.SaaS?.getContext?.()?.support))return null;
 return {user,businessId,kind};
};
const optKey=c=>new URL("pwa/push-optin/"+c.businessId+"/"+c.kind+"/"+c.user.uid,ROOT).href;
const locale=()=>/^pt/i.test(document.documentElement.lang)?"pt":/^en/i.test(document.documentElement.lang)?"en":"es";
const b64=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
async function request(user,payload){
 const token=await user.getIdToken();
 const r=await fetch(api,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(payload),keepalive:true,signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Push API "+r.status);
 return r.json();
}
async function registration(){if(!navigator.serviceWorker||!("PushManager" in window)||!("caches" in window))throw Error("Unsupported push");return await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error("Service worker unavailable")),5000))]);}
function route(c){const u=new URL("apps/"+(c.kind==="client"?"client":"owner")+"/"+c.businessId+"/home",ROOT);u.searchParams.set(c.kind==="client"?"cliente":"empresa","app");u.searchParams.set("business",c.businessId);return u.href;}
let activeKey="",lastContext=null;
async function active(){
 const c=context();if(!c||typeof Notification==="undefined"||Notification.permission!=="granted")return false;
 try{const reg=await registration(),sub=await reg.pushManager.getSubscription();return !!sub&&!!(await (await caches.open(CACHE)).match(optKey(c)));}catch{return false;}
}
async function enable(){
 const c=context();if(!c)throw Error("Sign in first");
 const cfg=await fetch(api,{cache:"no-store"}).then(r=>r.json());
 if(!cfg.enabled||!cfg.publicKey)throw Error("Push sender unavailable");
 const r=await registration();let s=await r.pushManager.getSubscription();
 const key=b64(cfg.publicKey);
 if(s&&String(new Uint8Array(s.options.applicationServerKey||[]))!==String(key)){
  // Explicit enable replaces the former private manual-test subscription.
  await s.unsubscribe();s=null;
  await caches.delete("sambrix-device-push-optin-v1");
  await caches.delete(CACHE);
 }
 if(!s)s=await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
 const payload={action:"subscribe",kind:c.kind,businessId:c.businessId,subscription:s.toJSON(),lang:locale()};
 await request(c.user,payload);
 if(context()?.user.uid!==c.user.uid||context()?.businessId!==c.businessId)throw Error("Session changed");
 await (await caches.open(CACHE)).put(optKey(c),new Response(route(c)));
 lastContext=c;activeKey=optKey(c);return true;
}
async function disable(c=context()||lastContext){
 if(!c)return;
 try{await (await caches.open(CACHE)).delete(optKey(c));}catch{}
 if(activeKey===optKey(c))activeKey="";
 try{const s=await (await registration()).pushManager.getSubscription();if(s)await request(c.user,{action:"unsubscribe",kind:c.kind,businessId:c.businessId,subscription:s.toJSON()});}catch{}
}
async function test(){const c=context();if(!c||!await active())throw Error("Push not enabled");const s=await (await registration()).pushManager.getSubscription();return request(c.user,{action:"test",kind:c.kind,businessId:c.businessId,subscription:s.toJSON()});}
const OUTBOX="sambrix-push-outbox-v1";
function readQueue(){try{return JSON.parse(localStorage.getItem(OUTBOX)||"[]");}catch{return [];}}
function writeQueue(q){try{localStorage.setItem(OUTBOX,JSON.stringify(q.slice(-60)));}catch{}}
let flushing=false;
async function flush(){
 if(flushing)return;const c=context();if(!c)return;flushing=true;
 try{
  const now=Date.now();
  for(const item of readQueue()){
   if(item.at<now-86400000){writeQueue(readQueue().filter(x=>x.key!==item.key));continue;}
   if(item.uid!==c.user.uid||item.data.businessId!==c.businessId||item.role!==c.kind)continue;
   try{await request(c.user,item.data);writeQueue(readQueue().filter(x=>x.key!==item.key));}catch{break;}
  }
 }finally{flushing=false;}
}
async function submit(user,data){
 if(!user)return;
 const role=data.action==="business"?"client":"business",key=JSON.stringify([user.uid,data]);
 try{
  writeQueue([...readQueue().filter(x=>x.key!==key),{uid:user.uid,role,key,data,at:Date.now()}]);
  await request(user,data);writeQueue(readQueue().filter(x=>x.key!==key));
 }catch{/* Appointment is already saved. Retry while the sender is available. */}
}
const notifyBusiness=(businessId,kind,requestId,user)=>submit(user,{action:"business",businessId,kind,requestId});
const notifyClientResponse=(businessId,kind,requestId,user)=>submit(user,{action:"response",businessId,kind,requestId});
const notifyClientDirect=(businessId,recipient,requestId,user)=>submit(user,{action:"direct",businessId,recipient,requestId});
window.SambrixPush={enable,disable,test,active,notifyBusiness,notifyClientResponse,notifyClientDirect};
let seenSession=false;
function observe(){
 const c=context();
 if(c){seenSession=true;if(lastContext&&optKey(lastContext)!==optKey(c))void disable(lastContext);lastContext=c;}
 else if(seenSession&&lastContext&&!(isClient?window.SambrixClientCloud?.currentUser?.():auth.currentUser)){const prior=lastContext;lastContext=null;void disable(prior);}
 void flush();
}
window.addEventListener("online",()=>void flush());
document.addEventListener("sambrix-client-cloud-change",observe);
if(!isClient)onAuthStateChanged(auth,observe);
setInterval(observe,20000);
