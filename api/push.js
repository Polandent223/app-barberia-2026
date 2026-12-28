/* DEMO-only server side Web Push. Never expose secrets or customer information. */
const crypto=require("node:crypto");
const webpush=require("web-push");
const origin="https://sambrix-demo-git-sambrix-demo-private-poladents-projects.vercel.app";
const project="sambrix-demo",apiKey="AIzaSyBELxYR6ZNFUjX-1IEeuTPYQ-kVGfHXVB8";
const root="https://firestore.googleapis.com/v1/projects/"+project+"/databases/(default)/documents";
const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,180}$/.test(v);
const businessId=v=>id(v)&&v.length<=80;
const hash=s=>crypto.createHash("sha256").update(s).digest("hex");
const roles=["owner","admin","manager","reception"];
const E=process.env;
const configured=()=>["EMAIL","PASSWORD","UID","VAPID_PRIVATE","VAPID_PUBLIC"].every(k=>!!E["SAMBRIX_PUSH_"+k]);
const error=(status,message)=>Object.assign(new Error(message),{status});
async function json(url,options={}){
 const r=await fetch(url,{...options,signal:AbortSignal.timeout(8000),headers:{"Content-Type":"application/json",...options.headers}});
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw error(r.status,"Remote request failed");
 return data;
}
const identity=(op,body)=>json("https://identitytoolkit.googleapis.com/v1/accounts:"+op+"?key="+apiKey,{method:"POST",body:JSON.stringify(body)});
let cached=null,pending=null;
async function service(){
 if(cached&&cached.until>Date.now())return cached.token;
 if(!pending)pending=identity("signInWithPassword",{email:E.SAMBRIX_PUSH_EMAIL,password:E.SAMBRIX_PUSH_PASSWORD,returnSecureToken:true}).then(r=>{
  if(r.localId!==E.SAMBRIX_PUSH_UID)throw error(503,"Invalid service account");
  cached={token:r.idToken,until:Date.now()+2700000};return cached.token;
 }).finally(()=>{pending=null});
 return pending;
}
function encode(x){if(typeof x==="string")return {stringValue:x};if(typeof x==="boolean")return {booleanValue:x};if(typeof x==="number")return {integerValue:String(x)};if(x===null)return {nullValue:null};if(Array.isArray(x))return {arrayValue:{values:x.map(encode)}};return {mapValue:{fields:fields(x)}};}
function fields(o){return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,encode(v)]));}
function decode(x){if("stringValue" in x)return x.stringValue;if("timestampValue" in x)return x.timestampValue;if("booleanValue" in x)return x.booleanValue;if("integerValue" in x)return Number(x.integerValue);if("doubleValue" in x)return x.doubleValue;if("arrayValue" in x)return (x.arrayValue.values||[]).map(decode);if("mapValue" in x)return unpack(x.mapValue.fields||{});return null;}
function unpack(o){return Object.fromEntries(Object.entries(o||{}).map(([k,v])=>[k,decode(v)]));}
const fs=(token,path,method="GET",body)=>json(root+"/"+path,{method,headers:{Authorization:"Bearer "+token},...(body?{body:JSON.stringify({fields:fields(body)})}:{})});
async function read(token,path){return unpack((await fs(token,path)).fields);}
async function active(token,bid,uid,kind){
 const pub=await read(token,"public_businesses/"+bid);
 if(!["Activo","Prueba"].includes(pub.status))throw error(403,"Business unavailable");
 if(kind==="client"){
  const p=await read(token,"public_businesses/"+bid+"/client_accounts/"+uid);
  if(p.status!=="Activo")throw error(403,"Inactive account");
 }else if(kind==="business"){
  const [p,m,b]=await Promise.all([read(token,"platform_users/"+uid),read(token,"businesses/"+bid+"/members/"+uid),read(token,"businesses/"+bid)]);
  if(p.active===false||m.active===false||!roles.includes(m.role)||b.accessSuspended===true||/suspend|inactiv|bloque|blocked/i.test(b.status||""))throw error(403,"Unauthorized role");
 }else throw error(400,"Invalid recipient");
}
function subscription(s){
 if(!s||typeof s.endpoint!=="string"||s.endpoint.length>2500||!s.keys||!/^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh||"")||!/^[A-Za-z0-9_-]{22}$/.test(s.keys.auth||""))throw error(400,"Invalid subscription");
 let u;try{u=new URL(s.endpoint);}catch{throw error(400,"Invalid endpoint");}
 if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash||!["fcm.googleapis.com","android.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].includes(u.hostname)&&!u.hostname.endsWith(".push.apple.com")&&!u.hostname.endsWith(".notify.windows.com"))throw error(400,"Unsupported push provider");
 return {endpoint:u.href,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth}};
}
const devpath=(bid)=>"push_private/"+bid+"/devices";
const eventpath=(bid)=>"push_private/"+bid+"/events";
const fresh=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)>Date.now()-86400000&&Date.parse(t)<Date.now()+300000;
async function event(token,bid,uid,b){
 const {action,kind,requestId,recipient}=b;
 if(!id(requestId))throw error(400,"Invalid event");
 if(action==="business"){
  await active(token,bid,uid,"client");
  if(!["booking","change"].includes(kind))throw error(400,"Invalid event");
  const doc=await read(token,"public_businesses/"+bid+"/"+(kind==="booking"?"booking_requests":"booking_change_requests")+"/"+requestId);
  if(doc.clientUid!==uid||!fresh(doc.createdAt))throw error(403,"Invalid source");
  return {kind:"business",uid:"",type:kind==="booking"?"booking":({confirm:"attendance",cancel:"cancel",reschedule:"reschedule"}[doc.type]||"change"),key:action+":"+kind+":"+requestId};
 }
 if(action==="response"){
  await active(token,bid,uid,"business");
  if(!["booking","change"].includes(kind))throw error(400,"Invalid event");
  const doc=await read(token,"public_businesses/"+bid+"/"+(kind==="booking"?"booking_requests":"booking_change_requests")+"/"+requestId);
  if(!id(doc.clientUid)||!["Aprobada","Rechazada","Cancelada"].includes(doc.status)||!fresh(doc.resolvedAt))throw error(403,"Invalid response");
  return {kind:"client",uid:doc.clientUid,type:"response",key:action+":"+kind+":"+requestId+":"+doc.status+":"+doc.resolvedAt};
 }
 if(action==="direct"){
  await active(token,bid,uid,"business");
  if(!id(recipient))throw error(400,"Invalid recipient");
  const doc=await read(token,"public_businesses/"+bid+"/client_accounts/"+recipient);
  const row=(doc.directAppointments||[]).find(x=>x.id===requestId);
  if(doc.status!=="Activo"||!row||!["Confirmada","Pendiente","Cancelada"].includes(row.status))throw error(403,"Invalid appointment");
  return {kind:"client",uid:recipient,type:"direct",key:action+":"+recipient+":"+requestId+":"+hash(JSON.stringify([row.date,row.time,row.status,row.duration]))};
 }
 throw error(400,"Invalid event");
}
async function deliver(token,bid,deviceId,evt){
 let d;try{d=await read(token,devpath(bid)+"/"+deviceId);}catch(e){if([403,404].includes(e.status))return 0;throw e;}
 if(d.kind!==evt.kind||(evt.uid&&d.uid!==evt.uid))return 0;
 if(d.enabled!==true)return 0;
 const claim=hash(evt.key+":"+deviceId);
 try{await fs(token,eventpath(bid)+"?documentId="+claim,"POST",{createdAt:new Date().toISOString(),type:evt.type});}catch(e){if(e.status===409)return 0;throw e;}
 try{
  await webpush.sendNotification(subscription(d),JSON.stringify({sambrixPush:1,businessId:bid,kind:d.kind,uid:d.uid,type:evt.type,tag:"sambrix-"+claim.slice(0,24),lang:d.lang||"es"}),{vapidDetails:{subject:origin,publicKey:E.SAMBRIX_PUSH_VAPID_PUBLIC,privateKey:E.SAMBRIX_PUSH_VAPID_PRIVATE},TTL:86400,timeout:6000});
  return 1;
 }catch(e){
  if([404,410].includes(e.statusCode)){await fs(token,devpath(bid)+"/"+deviceId,"DELETE").catch(()=>{});return 0;}
  await fs(token,eventpath(bid)+"/"+claim,"DELETE").catch(()=>{});throw error(502,"Push provider unavailable");
 }
}
async function dispatch(token,bid,evt){
 const ids=[];let page="";
 do{
  const result=await fs(token,devpath(bid)+"?pageSize=100"+(page?"&pageToken="+encodeURIComponent(page):""));
  for(const doc of result.documents||[]){const d=unpack(doc.fields);if(d.kind===evt.kind&&(!evt.uid||d.uid===evt.uid)&&d.enabled===true)ids.push(doc.name.split("/").pop());}
  page=result.nextPageToken||"";
 }while(page&&ids.length<100);
 if(ids.length>100)throw error(429,"Device limit reached");
 const results=await Promise.allSettled(ids.map(i=>deliver(token,bid,i,evt)));
 if(results.some(r=>r.status==="rejected"))throw error(502,"Some deliveries failed; retry safely");
 return results.reduce((n,r)=>n+r.value,0);
}
module.exports=async function handler(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 const reply=(status,data)=>res.status(status).json(data);
 if(req.method==="GET")return reply(200,{enabled:configured(),publicKey:configured()?E.SAMBRIX_PUSH_VAPID_PUBLIC:null});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
 if(req.headers.origin!==origin)return reply(403,{error:"Invalid origin"});
 if(!configured())return reply(503,{error:"Push is not configured"});
 try{
  const raw=String(req.headers.authorization||"");if(!raw.startsWith("Bearer ")||raw.length>5000)throw error(401,"Authentication required");
  const token=raw.slice(7),u=(await identity("lookup",{idToken:token})).users?.[0],uid=u?.localId;
  if(!id(uid)||uid.length>128||uid===E.SAMBRIX_PUSH_UID||u.disabled)throw error(401,"Invalid user");
  const b=typeof req.body==="string"?JSON.parse(req.body):req.body;
  if(!b||!businessId(b.businessId)||JSON.stringify(b).length>12000)throw error(400,"Invalid payload");
  const bid=b.businessId;
  if(["subscribe","unsubscribe","test"].includes(b.action)){
   if(!["client","business"].includes(b.kind))throw error(400,"Invalid kind");
   const s=subscription(b.subscription),deviceId=hash(s.endpoint+":"+uid+":"+b.kind),st=await service();
   if(b.action==="unsubscribe"){await fs(st,devpath(bid)+"/"+deviceId,"DELETE").catch(e=>{if(e.status!==404)throw e;});return reply(200,{ok:true});}
   await active(token,bid,uid,b.kind);
   if(b.action==="subscribe"){await fs(st,devpath(bid)+"/"+deviceId,"PATCH",{...s,uid,kind:b.kind,enabled:true,lang:["es","en","pt"].includes(b.lang)?b.lang:"es"});return reply(200,{ok:true});}
   const sent=await deliver(st,bid,deviceId,{kind:b.kind,uid,type:"test",key:"test:"+Math.floor(Date.now()/30000)});
   return reply(200,{ok:true,sent});
  }
  const evt=await event(token,bid,uid,b),sent=await dispatch(await service(),bid,evt);
  return reply(200,{ok:true,sent});
 }catch(e){const status=[400,401,403,404,429,502,503].includes(e.status)?e.status:500;return reply(status,{error:status===500?"Push request failed":String(e.message||"Push request failed")});}
};
module.exports._test={subscription,hash,encode,decode,fresh};
