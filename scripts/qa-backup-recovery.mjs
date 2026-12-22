/* Test-only recovery rehearsal. Never exposes a restore operation in SAMBRIX. */
import {webcrypto} from "node:crypto";
import {assertLocalEmulators,PROJECT} from "./qa-browser-server.mjs";
const DOMAINS=["config","crm","schedule","finance","inventory","staff","attendance","history","operations"];
const map=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
function decode64(value){
 if(typeof value!=="string"||!value.length||value.length>15000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error("Archivo cifrado inválido.");
 const b=Buffer.from(value,"base64");if(b.toString("base64")!==value)throw Error("Codificación inválida.");return b;
}
async function decrypt(envelope,password,businessId){
 if(!map(envelope)||envelope.format!=="SAMBRIX-OPERATIONAL-ENC-1"||envelope.kdf!=="PBKDF2-SHA256"||envelope.iterations!==600000||envelope.cipher!=="AES-256-GCM")throw Error("Formato no compatible.");
 const salt=decode64(envelope.salt),iv=decode64(envelope.iv),ciphertext=decode64(envelope.data);
 if(salt.length!==16||iv.length!==12||ciphertext.length<16)throw Error("Archivo cifrado inválido.");
 const keyMaterial=await webcrypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveKey"]);
 const key=await webcrypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},keyMaterial,{name:"AES-GCM",length:256},false,["decrypt"]);
 let data;
 try{data=JSON.parse(new TextDecoder().decode(await webcrypto.subtle.decrypt({name:"AES-GCM",iv},key,ciphertext)));}catch{throw Error("Contraseña incorrecta o archivo alterado.");}
 const manifest=data?.manifest,parts=data?.parts;
 if(!map(manifest)||manifest.businessId!==businessId||manifest.schemaVersion!==1||!Array.isArray(manifest.domains)||!manifest.domains.length||new Set(manifest.domains).size!==manifest.domains.length||manifest.domains.some(d=>!DOMAINS.includes(d))||!Array.isArray(parts)||parts.length!==manifest.domains.length)throw Error("Identidad o manifiesto inválido.");
 for(const [i,p] of parts.entries()){
  if(!map(p)||p.businessId!==businessId||p.domain!==manifest.domains[i]||!map(p.payload)||!Number.isInteger(p.sourceRevision)||p.sourceRevision<0)throw Error("Módulo inválido.");
  if(p.payload.meta?.businessId&&p.payload.meta.businessId!==businessId)throw Error("Identidad interna inválida.");
  for(const values of Object.values(p.payload))if(Array.isArray(values)&&values.some(row=>row?.businessId&&row.businessId!==businessId))throw Error("Registro de otra empresa.");
 }
 return parts;
}
export async function rehearseEncryptedRecovery(db,{envelope,password,businessId,drillId}){
 assertLocalEmulators();
 if(db.projectId!==PROJECT||!/^qa-[a-z0-9-]+$/.test(businessId)||!/^qa-[a-z0-9-]+$/.test(drillId))throw Error("La recuperación de ensayo exige un proyecto local y datos QA.");
 const parts=await decrypt(envelope,password,businessId);
 // This namespace deliberately cannot be read by the live application. Preserve
 // the source tenant identity and do not create or edit any businesses/{id}.
 const drill=db.doc("qa_recovery_drills/"+drillId);
 const target=drill.collection("businesses").doc(businessId);
 const refs=parts.map(p=>target.collection("state").doc(p.domain));
 await db.runTransaction(async tx=>{
  const existing=await Promise.all([tx.get(drill),tx.get(target),...refs.map(ref=>tx.get(ref))]);
  if(existing.some(s=>s.exists))throw Error("El destino de ensayo no está vacío. No se sobrescribirá.");
  tx.create(drill,{kind:"emulator-only",businessId,domains:parts.map(p=>p.domain)});
  tx.create(target,{businessId,drillOnly:true});
  for(const [i,p] of parts.entries())tx.create(refs[i],{businessId,payload:p.payload,syncRevision:p.sourceRevision});
 });
 const actual=await target.collection("state").get();
 if(actual.size!==parts.length)throw Error("Reconstrucción incompleta.");
 return {drill,target,parts,restored:actual.docs.map(s=>({domain:s.id,...s.data()}))};
}
