import test from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import {createQaServer} from "./qa-browser-server.mjs";
import {seedQa,BUSINESS,SECOND,PHONE,PIN} from "./qa-browser-seed.mjs";
import {rehearseEncryptedRecovery} from "./qa-backup-recovery.mjs";
const qa=await createQaServer(),seed=await seedQa();
const browser=await puppeteer.launch({headless:true,args:["--no-sandbox","--disable-setuid-sandbox"]});
const external=[],failures=[];
async function openPage(width=1366,height=900){
 const context=await browser.createBrowserContext(),page=await context.newPage();
 await page.setViewport({width,height});await page.setRequestInterception(true);
 page.on("request",req=>{const url=req.url();if(/^(data:|blob:|about:)/.test(url)||/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url))void req.continue();else{external.push(url);void req.abort();}});
 page.on("pageerror",e=>failures.push(e.message));
 page.on("console",m=>{if(m.type()==="error")console.log("QA browser console:",m.text().slice(0,700));});
 return {page,context};
}
async function ready(page,path="/"){
 await page.goto(qa.url+path,{waitUntil:"domcontentloaded",timeout:60000});
 await page.waitForFunction(()=>window.FirebaseBridge&&window.SaaSAuthAdmin&&window.SaaSCloudProduction&&window.App,{timeout:60000});
}
async function clickText(page,selector,label){
 await page.waitForFunction((s,t)=>Array.from(document.querySelectorAll(s)).some(b=>b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0&&!b.disabled&&b.textContent.includes(t)),{timeout:20000},selector,label);
 await page.evaluate((s,t)=>Array.from(document.querySelectorAll(s)).find(b=>b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0&&!b.disabled&&b.textContent.includes(t)).click(),selector,label);
}
// Use a real click and wait out the hydration shield rather than bypassing it.
async function clickWhenTenantReady(page,selector,id){
 const deadline=Date.now()+35000;
 while(Date.now()<deadline){
  await page.waitForFunction((s,b)=>{
   const el=document.querySelector(s),lock=document.getElementById("sambrixCloudHydrationLock");
   return !!el&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0&&!el.disabled&&SaaSCloudProduction.isTenantReady(b)&&(!lock||lock.hidden||getComputedStyle(lock).display==="none");
  },{timeout:Math.max(1,deadline-Date.now())},selector,id);
  try{await page.click(selector);return;}catch(e){if(!/sambrixCloudHydrationLock|Node is detached from document/.test(String(e.message)))throw e;}
 }
 throw Error("QA: la interfaz no se desbloqueó para "+selector);
}
async function login(page,role){
 await ready(page);const u=seed.users[role];
 await page.waitForSelector('[data-portal-role="'+(role==="superadmin"?"superadmin":"business")+'"]',{visible:true});
 await page.click('[data-portal-role="'+(role==="superadmin"?"superadmin":"business")+'"]');
 await page.waitForSelector("#loginUser",{visible:true});await page.type("#loginUser",u.email);await page.type("#loginPin",u.password);await page.click("#loginBtn");
}
async function state(page,role,id){
 try{await page.waitForFunction((r,b)=>window.SaaS?.session?.role===r&&window.SaaS.session.businessId===b&&!document.getElementById("adminApp").classList.contains("hidden")&&(r==="superadmin"||window.SaaSCloudProduction?.isTenantReady(b)&&window.App?.db?.meta?.businessId===b),{timeout:45000,polling:200},role,id);}catch(e){const debug=await page.evaluate(()=>({path:location.pathname,role:SaaS.session?.role,business:SaaS.session?.businessId,context:SaaS.getContext?.()?.businessId,uid:FirebaseBridge.user?.uid,meta:App.db?.meta?.businessId,ready:SaaSCloudProduction.isTenantReady(SaaS.session?.businessId),login:document.getElementById("loginView")?.className,admin:document.getElementById("adminApp")?.className,mode:document.body.dataset.loginMode,mismatch:!!document.getElementById("sambrixOwnerAccountMismatch"),toast:document.getElementById("toast")?.textContent}));throw Error("QA state "+role+"/"+id+": "+JSON.stringify(debug),{cause:e});}
 if(role!=="superadmin")await page.waitForSelector("#sambrixCloudHydrationLock",{hidden:true,timeout:45000});
 return page.evaluate(()=>({role:SaaS.session.role,uid:FirebaseBridge.user?.uid,business:SaaS.session.businessId,clients:App.db?.clients?.map(x=>x.name)||[],active:document.querySelector("#adminApp .page.active")?.id,root:document.documentElement.scrollWidth,viewport:innerWidth}));
}
test("installed business and Admin apps retain different authorized sessions in the same browser",{timeout:210000},async()=>{
 const {page,context}=await openPage(390,844);
 try{
  await ready(page,"/apps/business/home");await page.waitForSelector("#loginView",{visible:true});assert.equal(await page.$eval("#loginView h1",e=>e.textContent),"SAMBRIX Empresas");assert.ok(await page.$("#loginView .sambrix-install-app"));assert.equal(await page.evaluate(()=>document.getElementById("sambrixPortal").classList.contains("hidden")),true);
  for(const [account,id] of [["other",SECOND],["owner",BUSINESS]]){
   console.log("QA dedicated Empresas sign in",account);
   await page.type("#loginUser",seed.users[account].email);await page.type("#loginPin",seed.users[account].password);await page.click("#loginBtn");const data=await state(page,"owner",id);assert.equal(data.uid,seed.users[account].uid);
   if(account==="other"){await page.evaluate(()=>SaaS.signOutToPortal());await page.waitForSelector("#loginView",{visible:true});}
  }
  const admin=await context.newPage();await admin.setViewport({width:390,height:844});
  await admin.setRequestInterception(true);
  admin.on("request",req=>{const url=req.url();if(/^(data:|blob:|about:)/.test(url)||/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url))void req.continue();else{external.push(url);void req.abort();}});
  admin.on("pageerror",e=>failures.push(e.message));
  await ready(admin,"/apps/admin/home");await admin.waitForSelector("#loginView",{visible:true});assert.equal(await admin.$eval("#loginView h1",e=>e.textContent),"SAMBRIX Admin");
  assert.equal(await admin.$("#sambrixOwnerAccountMismatch"),null);
  await admin.type("#loginUser",seed.users.superadmin.email);await admin.type("#loginPin",seed.users.superadmin.password);await admin.click("#loginBtn");const a=await state(admin,"superadmin","");assert.equal(a.uid,seed.users.superadmin.uid);
  assert.equal((await state(page,"owner",BUSINESS)).uid,seed.users.owner.uid);
  await page.bringToFront();await page.reload({waitUntil:"domcontentloaded"});assert.equal((await state(page,"owner",BUSINESS)).uid,seed.users.owner.uid);
  await admin.bringToFront();await admin.reload({waitUntil:"domcontentloaded"});assert.equal((await state(admin,"superadmin","")).uid,seed.users.superadmin.uid);
  await page.bringToFront();await page.evaluate(()=>SaaS.signOutToPortal());await page.waitForSelector("#loginView",{visible:true});
  assert.equal((await state(admin,"superadmin","")).uid,seed.users.superadmin.uid);
  await page.type("#loginUser",seed.users.superadmin.email);await page.type("#loginPin",seed.users.superadmin.password);await page.click("#loginBtn");
  await page.waitForSelector("#sambrixOwnerAccountMismatch",{visible:true});assert.equal(await page.evaluate(()=>document.getElementById("adminApp").classList.contains("hidden")),true);
  await page.waitForFunction(()=>!FirebaseBridge.user&&SaaS.session.role==="guest"&&!document.getElementById("loginUser").disabled&&!document.getElementById("loginBtn").disabled,{timeout:15000,polling:200});
  // Rejected SuperAdmin credentials must not lock the universal business app.
  await page.type("#loginUser",seed.users.other.email);await page.type("#loginPin",seed.users.other.password);await page.click("#loginBtn");
  const recovered=await state(page,"owner",SECOND);assert.equal(recovered.uid,seed.users.other.uid);assert.deepEqual(recovered.clients,["Cliente exclusivo otra empresa"]);
  assert.equal((await state(admin,"superadmin","")).uid,seed.users.superadmin.uid);
  console.log("QA PWA: rejected SuperAdmin, other company login succeeds immediately afterwards");
  console.log("QA PWA: separate sign-in, reload, role check and independent sign-out");
 }finally{await context.close();}
});
test("installed owner entry opens the business sign-in and rejects a different tenant",{timeout:120000},async()=>{
 const {page,context}=await openPage(390,844);
 try{
  await ready(page,"/apps/owner/"+BUSINESS+"/home");
  await page.waitForSelector("#loginView",{visible:true});assert.equal(await page.evaluate(()=>document.getElementById("sambrixPortal").classList.contains("hidden")),true);
  await page.type("#loginUser",seed.users.owner.email);await page.type("#loginPin",seed.users.owner.password);await page.click("#loginBtn");await state(page,"owner",BUSINESS);
  await page.waitForFunction(()=>document.querySelector('link[rel="manifest"]')?.href.includes("owner.webmanifest"),{timeout:30000});
  await page.reload({waitUntil:"domcontentloaded"});await state(page,"owner",BUSINESS);
  await page.evaluate(()=>SaaS.signOutToPortal());await page.waitForSelector("#loginView",{visible:true});
  await page.waitForFunction(()=>document.querySelector("#loginView h1")?.textContent.includes("Gestión"));
  await page.type("#loginUser",seed.users.superadmin.email);await page.type("#loginPin",seed.users.superadmin.password);await page.click("#loginBtn");
  await page.waitForSelector("#sambrixOwnerAccountMismatch",{visible:true});
  assert.equal(await page.evaluate(()=>document.getElementById("adminApp").classList.contains("hidden")),true);
  await page.waitForFunction(()=>!FirebaseBridge.user&&!document.getElementById("loginBtn").disabled,{timeout:15000,polling:200});
  await page.type("#loginUser",seed.users.other.email);await page.type("#loginPin",seed.users.other.password);await page.click("#loginBtn");
  await page.waitForSelector("#sambrixOwnerAccountMismatch",{visible:true});await page.waitForFunction(()=>!FirebaseBridge.user&&!document.getElementById("loginBtn").disabled,{timeout:15000,polling:200});
  await page.type("#loginUser",seed.users.owner.email);await page.type("#loginPin",seed.users.owner.password);await page.click("#loginBtn");await state(page,"owner",BUSINESS);
 }finally{await context.close();}
});
test("authenticated SuperAdmin can access modular administration",{timeout:90000},async()=>{
 const {page,context}=await openPage();
 try{await login(page,"superadmin");const s=await state(page,"superadmin","");assert.equal(s.uid,seed.users.superadmin.uid);
 await page.waitForSelector("#sambrixWorkspace",{visible:true});await page.waitForFunction(()=>SaaS.db.businesses.some(b=>b.id==="qa-studio")&&SaaS.db.businesses.some(b=>b.id==="qa-other"),{timeout:30000});
 assert.equal(await page.evaluate(()=>SaaS.pageAllowed("superadmin")),true);
 console.log("QA UI SUPERADMIN: login autenticado, directorio modular y catálogo de empresas.");
 }finally{await context.close();}
});

test("SuperAdmin modular navigation, search and responsive directory",{timeout:180000},async()=>{
 const {page,context}=await openPage();
 const areas=[
  ["Empresas y usuarios","companies","Directorio comercial","saasCRM"],
  ["Planes y suscripciones","plans","Planes y mensualidades","saasPlans"],
  ["Finanzas","finance","Cobros, suscripciones y comprobantes","billingOperationsCenter"],
  ["Soporte y avisos","support","Tickets y soporte empresarial","supportCenter"],
  ["Estadísticas","analytics","Métricas SaaS","saasMetricsCenter"],
  ["Seguridad y auditoría","security","Auditoría","saasAudit"],
  ["Respaldos","backup","Copias de seguridad","backupCenter"],
  ["Configuración","settings","Configuración general","platformSettings"],
  ["Herramientas avanzadas","technical","Salud del sistema","systemHealth"]
 ];
 try{
  await login(page,"superadmin");await state(page,"superadmin","");
  await page.waitForSelector("#sambrixWorkspace",{visible:true});
  for(const width of [1366,768,390]){
   await page.setViewport({width,height:900});
   await page.waitForFunction(()=>document.querySelectorAll("#sambrixWorkspace .workspace-card").length===9);
   const layout=await page.evaluate(()=>{const grid=document.querySelector("#sambrixWorkspace .workspace-grid");const r=grid.getBoundingClientRect();return {columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length,left:r.left,right:r.right,viewport:innerWidth};});
   assert.equal(layout.columns,width>850?3:width>470?2:1);
   assert.ok(layout.left>=-1&&layout.right<=layout.viewport+1,JSON.stringify(layout));
  }
  await page.setViewport({width:1366,height:900});
  await page.type("#sambrixWorkspace input","estadisticas");
  assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll("#sambrixWorkspace .workspace-card:not([hidden]) strong"),e=>e.textContent)),["Estadísticas"]);
  await page.evaluate(()=>{const el=document.querySelector("#sambrixWorkspace input");el.value="";el.dispatchEvent(new Event("input",{bubbles:true}));});
  for(const [area,view,label,id] of areas){
   let stage="abrir área";
   try{
    console.log("QA UI AREA: "+view+" -> "+id);
    await clickText(page,"#sambrixWorkspace .workspace-card",area);
    await page.waitForFunction(v=>document.getElementById("superadmin").dataset.moduleView===v,{},view);
    stage="abrir herramienta";
    await clickText(page,"#sambrixWorkspace .workspace-card",label);
    await page.waitForFunction(p=>document.querySelector("#adminApp .page.active")?.id===p,{timeout:15000},id);
    stage="verificar que el refresco de sesión conserva la herramienta";
    await page.evaluate(()=>SaaS.routeSession());
    assert.equal(await page.evaluate(()=>document.querySelector("#adminApp .page.active")?.id),id);
    stage="regresar al área";
    await page.waitForSelector("#sambrixModuleBar [data-return-area]",{visible:true});
    await page.click("#sambrixModuleBar [data-return-area]");
    await page.waitForFunction(v=>document.querySelector("#adminApp .page.active")?.id==="superadmin"&&document.getElementById("superadmin").dataset.moduleView===v,{},view);
    stage="regresar al inicio";
    await page.click("#sambrixModuleBar [data-return-home]");
    await page.waitForFunction(()=>document.getElementById("superadmin").dataset.moduleView==="home");
   }catch(error){
    const snapshot=await page.evaluate(()=>({active:document.querySelector("#adminApp .page.active")?.id,view:document.getElementById("superadmin")?.dataset.moduleView,role:window.SaaS?.session?.role}));
    throw new Error("QA área "+view+" / "+id+" / "+stage+": "+JSON.stringify(snapshot),{cause:error});
   }
  }
  console.log("QA UI SUPERADMIN: 9 areas, module navigation, search and responsive directory at three widths.");
 }finally{await context.close();}
});

test("operational backup creation, review and encrypted verification preserve live tenant data",{timeout:150000},async()=>{
 const {page,context}=await openPage();
 try{
  await login(page,"superadmin");await state(page,"superadmin","");
  await page.waitForFunction(id=>window.SambrixBackup&&SaaS.db.businesses.some(b=>b.id===id),{timeout:30000},BUSINESS);
  const ref=seed.db.doc("businesses/"+BUSINESS+"/state/crm"),other=seed.db.doc("businesses/"+SECOND+"/state/crm");
  const before=(await ref.get()).data(),otherBefore=(await other.get()).data();
  await page.evaluate(id=>SambrixBackup.open(id),BUSINESS);
  await page.waitForFunction(()=>document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes("Mostrando"),{timeout:30000});
  await page.type("#cloudBackupRoot input","QA respaldo operativo");
  const accept=d=>void d.accept();page.on("dialog",accept);
  try{await clickText(page,"#cloudBackupRoot button","Crear respaldo");await page.waitForFunction(()=>document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes("guardado"),{timeout:30000});}finally{page.off("dialog",accept);}
  const copies=await seed.db.collection("tenant_backups/"+BUSINESS+"/snapshots").where("reason","==","QA respaldo operativo").get();
  assert.equal(copies.size,1);const copy=copies.docs[0];assert.equal(copy.data().businessId,BUSINESS);
  assert.deepEqual((await copy.ref.collection("parts").doc("crm").get()).data().payload,before.payload);
  await page.type("#cloudBackupRoot input","QA revisión");
  await clickText(page,"#cloudBackupRoot button","Revisar");
  await page.waitForFunction(()=>document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes("Comparación completada"),{timeout:30000});
  assert.ok(await page.evaluate(()=>document.querySelector("#cloudBackupRoot").textContent.includes("Sin diferencias")));
  assert.deepEqual((await ref.get()).data(),before);assert.deepEqual((await other.get()).data(),otherBefore);
  // Capture the actual encrypted export in memory (QA data only).
  const password="QA-test-only-very-long-password";
  await page.evaluate(()=>{
   window.qaEncryptedExport=null;
   const create=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click;
   URL.createObjectURL=blob=>{if(blob.type==="application/json")window.qaEncryptedExport=blob.text();return create(blob);};
   HTMLAnchorElement.prototype.click=function(){if(this.download.startsWith("sambrix-respaldo-"))return;return click.call(this);};
  });
  await clickText(page,"#cloudBackupRoot button","Exportar cifrado");
  const dialog="dialog.cloud-support-dialog[open]";
  await page.waitForSelector(dialog+' input[aria-label="Contraseña del archivo"]',{visible:true});
  await page.type(dialog+' input[aria-label="Contraseña del archivo"]',password);
  await page.type(dialog+' input[aria-label="Repetir contraseña"]',password);
  await clickText(page,dialog+" button","Cifrar archivo");
  await page.waitForFunction(()=>document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes("preparado para descarga"),{timeout:30000});
  const encrypted=JSON.parse(await page.evaluate(()=>window.qaEncryptedExport));
  assert.equal(encrypted.format,"SAMBRIX-OPERATIONAL-ENC-1");assert.equal(encrypted.cipher,"AES-256-GCM");assert.equal(encrypted.iterations,600000);
  assert.equal(encrypted.manifest,undefined);assert.equal(encrypted.parts,undefined);
  const allStates=async()=>Promise.all([BUSINESS,SECOND].map(async id=>(await seed.db.collection("businesses/"+id+"/state").get()).docs.map(d=>[d.id,d.data()])));
  const statesBefore=await allStates();
  const auditBefore=(await seed.db.collection("support_access_events").get()).size;
  const snapBefore=(await seed.db.collection("tenant_backups/"+BUSINESS+"/snapshots").get()).size;
  async function verify(envelope,secret,expected,error=false,simulate=false){
   await clickText(page,"#cloudBackupRoot button",simulate?"Simular recuperación":"Verificar archivo cifrado");
   await page.waitForSelector(dialog+' input[type=file]',{visible:true});
   await page.evaluate((selector,contents)=>{
    const file=new File([JSON.stringify(contents)],"qa-respaldo.json",{type:"application/json"});
    const dt=new DataTransfer();dt.items.add(file);
    document.querySelector(selector+' input[type=file]').files=dt.files;
   },dialog,envelope);
   await page.type(dialog+' input[aria-label="Contraseña del respaldo"]',secret);
   await clickText(page,dialog+" button","Verificar archivo");
   await page.waitForFunction((match,isError)=>!document.querySelector("dialog.cloud-support-dialog[open]")&&document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes(match)&&document.querySelector("#cloudBackupRoot [role=status]").classList.contains("error")===isError,{timeout:30000},expected,error);
   assert.equal(await page.evaluate(()=>document.querySelector("#cloudBackupRoot").textContent.includes("Archivo cifrado verificado")),!error);
  }
  await verify(encrypted,password,"integridad verificada");
  await verify(encrypted,password,"Simulación completada",false,true);
  assert.ok(await page.evaluate(()=>document.querySelector("#cloudBackupRoot").textContent.includes("Coinciden: 8 · Cambiaron: 0 · Faltan: 0")));
  const staffRef=seed.db.doc("businesses/"+BUSINESS+"/state/staff"),staffBefore=(await staffRef.get()).data();
  try{
   // Deliberately change emulator-only fixtures, then verify simulation never writes.
   await ref.update({payload:{...before.payload,clients:[...before.payload.clients,{id:"qa-simulation-new",businessId:BUSINESS,name:"QA nuevo"}]}});
   await staffRef.delete();
   const changedStates=await allStates();
   await verify(encrypted,password,"Simulación completada",false,true);
   assert.ok(await page.evaluate(()=>document.querySelector("#cloudBackupRoot").textContent.includes("Coinciden: 6 · Cambiaron: 1 · Faltan: 1")));
   assert.deepEqual(await allStates(),changedStates);
  }finally{await ref.set(before);await staffRef.set(staffBefore);}
  await verify(encrypted,"QA-incorrect-password","Contraseña incorrecta",true);
  const tampered=Buffer.from(encrypted.data,"base64");tampered[0]^=1;
  await verify({...encrypted,data:tampered.toString("base64")},password,"Contraseña incorrecta",true);
  await verify({...encrypted,format:"unsupported"},password,"Formato de respaldo no compatible",true);
  await page.evaluate(id=>SambrixBackup.open(id),SECOND);
  await page.waitForFunction(()=>document.querySelector("#cloudBackupRoot [role=status]")?.textContent.includes("Mostrando"),{timeout:30000});
  await verify(encrypted,password,"Manifiesto de respaldo inválido",true);
  assert.equal((await seed.db.collection("support_access_events").get()).size,auditBefore);
  assert.equal((await seed.db.collection("tenant_backups/"+BUSINESS+"/snapshots").get()).size,snapBefore);
  assert.deepEqual(await allStates(),statesBefore);
  const drillOptions={envelope:encrypted,password,businessId:BUSINESS,drillId:"qa-encrypted-recovery"};
  await assert.rejects(rehearseEncryptedRecovery(seed.db,{...drillOptions,businessId:SECOND}),/Identidad o manifiesto inválido/);
  await assert.rejects(rehearseEncryptedRecovery(seed.db,{...drillOptions,password:"QA-invalid-password"}),/Contraseña incorrecta/);
  assert.equal((await seed.db.doc("qa_recovery_drills/"+drillOptions.drillId).get()).exists,false);
  const recovery=await rehearseEncryptedRecovery(seed.db,drillOptions);
  try{
   assert.equal(recovery.restored.length,8);
   const exact=statesBefore[0].map(([domain,d])=>({domain,businessId:d.businessId,payload:d.payload,syncRevision:d.syncRevision})).sort((a,b)=>a.domain.localeCompare(b.domain));
   assert.deepEqual(recovery.restored.sort((a,b)=>a.domain.localeCompare(b.domain)),exact);
   await assert.rejects(rehearseEncryptedRecovery(seed.db,drillOptions),/No se sobrescribirá/);
   assert.deepEqual(await allStates(),statesBefore);
   console.log("QA recuperación: 8 módulos reconstruidos desde el archivo cifrado en un espacio de ensayo aislado; ningún dato operativo modificado.");
  }finally{await seed.db.recursiveDelete(recovery.drill);}
  assert.deepEqual((await ref.get()).data(),before);assert.deepEqual((await other.get()).data(),otherBefore);
  console.log("QA respaldo: exportación real, clave correcta, clave incorrecta, alteración, formato inválido y otra empresa; sin escrituras de verificación; simulación con cambios y módulo ausente.");
 }finally{await context.close();}
});

test("owner manages real Firebase access without altering other tenants or owner accounts",{timeout:150000},async()=>{
 const {page,context}=await openPage(390,844);
 const email="new-staff@sambrix-qa.example";
 try{
  await login(page,"owner");await state(page,"owner",BUSINESS);
  await page.waitForFunction(uid=>App.db.clients.some(c=>c.firebaseUid===uid)&&SaaSCloudProduction.isTenantReady(SaaS.session.businessId),{timeout:30000},seed.users.client.uid);
  // Force a save and concurrent refresh; a reload must observe the confirmed write.
  const crmRef=seed.db.doc("businesses/"+BUSINESS+"/state/crm");
  const style="QA concurrent refresh";
  await page.evaluate(async value=>{
   const company=SaaS.session.businessId,client=App.db.clients.find(c=>c.id==="c1");
   client.style=value;
   if(App.persist()===false)throw Error("QA save rejected");
   await Promise.all([SaaSCloudProduction.refreshTenant(company),SaaSCloudProduction.syncForCurrentSession()]);
   await SaaSCloudProduction.awaitTenantWrites(company);
  },style);
  assert.equal((await crmRef.get()).data().payload.clients.find(c=>c.id==="c1").style,style);
  assert.equal(await page.evaluate(()=>App.db.clients.find(c=>c.id==="c1").style),style);
  assert.equal(await page.evaluate(()=>SaaSCloudProduction.isTenantReady(SaaS.session.businessId)),true);
  await clickText(page,"#businessWorkspace button","Personal");
  await clickText(page,"#businessWorkspace button","Usuarios y permisos");
  await page.waitForFunction(()=>document.querySelector("#tenantMembersDialog [role=status]")?.textContent.includes("consultados"),{timeout:25000});
  await page.type("#tenantMembersDialog input[type=text]","Nuevo QA");
  await page.type("#tenantMembersDialog input[type=email]",email);
  await page.type("#tenantMembersDialog input[type=password]","QA-only-123456");
  await page.select("#tenantMemberRole","barber");
  await clickText(page,"#tenantMembersDialog button","Crear acceso");
  await page.waitForFunction(()=>document.querySelector("#tenantMembersDialog [role=status]")?.textContent.includes("Acceso creado")&&document.querySelector("#tenantMembersDialog").textContent.includes("Nuevo QA"),{timeout:30000});
  const docs=await seed.db.collection("businesses/"+BUSINESS+"/members").where("email","==",email).get();assert.equal(docs.size,1);
  const ref=docs.docs[0].ref,uid=ref.id;assert.equal(docs.docs[0].data().role,"barber");
  const profile=await seed.db.doc("platform_users/"+uid).get();assert.equal(profile.data().businessId,BUSINESS);
  await page.evaluate(async(id,uid)=>{await SaaSAuthAdmin.changeBusinessMemberRole(id,uid,"cashier");},BUSINESS,uid);
  assert.equal((await ref.get()).data().role,"cashier");
  await page.evaluate(async(id,uid)=>{await SaaSAuthAdmin.setBusinessMemberActive(id,uid,false);},BUSINESS,uid);
  assert.equal((await ref.get()).data().active,false);
  await page.evaluate(async(id,uid)=>{await SaaSAuthAdmin.setBusinessMemberActive(id,uid,true);},BUSINESS,uid);
  assert.equal((await ref.get()).data().active,true);
  assert.equal(await page.evaluate(async(id,uid)=>{try{await SaaSAuthAdmin.setBusinessMemberActive(id,uid,false);return false;}catch{return true;}},SECOND,seed.users.other.uid),true);
  assert.equal(await page.evaluate(async(id,uid)=>{try{await SaaSAuthAdmin.changeBusinessMemberRole(id,uid,"barber");return false;}catch{return true;}},BUSINESS,seed.users.owner.uid),true);
  assert.equal(await page.evaluate(()=>FirebaseBridge.user.uid),seed.users.owner.uid);
  await page.click("#tenantMembersDialog button");await page.waitForFunction(()=>!document.getElementById("tenantMembersDialog"));
 }finally{await context.close();}
});
for(const role of ["owner","admin","manager","reception","cashier","barber","other"]){
 test("authenticated "+role+" sees only its business and allowed tools",{timeout:90000},async()=>{
 const {page,context}=await openPage(role==="cashier"?390:1366,role==="cashier"?844:900);
 try{
  await login(page,role);const id=role==="other"?SECOND:BUSINESS,expected=role==="other"?"owner":role,s=await state(page,expected,id);
  assert.equal(s.uid,seed.users[role].uid);assert.deepEqual(s.clients.slice().sort(),(role==="other"?["Cliente exclusivo otra empresa"]:["Cliente de prueba","Cliente QA"]).sort());
  await page.waitForSelector("#businessWorkspace",{visible:true});
  // The phone workspace must reveal the modules before the fold, keep More
  // keyboard-accessible and never replace the existing role/plan checks.
  await page.waitForSelector("#businessHeaderMoreBtn",{visible:true});
  if(role==="owner"){
    for(const width of [320,390,768,1366]){
      await page.setViewport({width,height:844});
      assert.equal(await page.evaluate(()=>{const h=document.querySelector("#adminApp > .topbar"),first=document.querySelector("#businessWorkspace .business-tile"),more=document.getElementById("businessHeaderMoreBtn"),r=h.getBoundingClientRect(),tile=first.getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth&&r.height<=140&&tile.top<420&&more.getAttribute("aria-expanded")==="false"&&getComputedStyle(document.getElementById("logoutBtn")).display==="none"&&getComputedStyle(document.querySelector("[data-business-client]")).display!=="none";}),true);
    }
    await page.setViewport({width:390,height:844});
    await clickWhenTenantReady(page,"#businessHeaderMoreBtn",BUSINESS);await page.waitForSelector("#logoutBtn",{visible:true});
    for(const selector of ["#openSupportTicketBtn","#languageSelect","#currencySelect","#adminApp .top-actions .sambrix-install-app"])await page.waitForSelector(selector,{visible:true});
    assert.equal(await page.$eval("#businessHeaderMoreBtn",b=>b.getAttribute("aria-expanded")),"true");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.keyboard.press("Escape");await page.waitForSelector("#logoutBtn",{hidden:true});
    assert.equal(await page.$eval("#businessHeaderMoreBtn",b=>b.getAttribute("aria-expanded")),"false");
    await clickWhenTenantReady(page,"#businessHeaderMoreBtn",BUSINESS);await page.waitForSelector("#logoutBtn",{visible:true});
    await clickWhenTenantReady(page,"#businessHeaderMoreBtn",BUSINESS);await page.waitForSelector("#logoutBtn",{hidden:true});
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector(".business-workspace-grid")).gridTemplateColumns.split(" ").length),2);
    console.log("QA compact company header: 320/390/768/1366, More controls, keyboard close, customer shortcut and mobile module grid");
    await page.click("[data-business-summary]");await page.waitForSelector("#inicio.active",{visible:true});
    for(const target of ["clientes","citas","servicios","caja","inventario","personal","reportes","configuracion","clienteConfig","bookingInbox"]){
      await page.evaluate(id=>App.go(id),target);await page.waitForSelector("#"+target+".active",{visible:true,timeout:15000});
      const layout=await page.evaluate(id=>{const e=document.getElementById(id);return {theme:getComputedStyle(e).getPropertyValue("--bg").trim(),width:document.documentElement.scrollWidth,viewport:innerWidth};},target);
      assert.equal(layout.theme,"#f4f6f8",target+" unified theme");assert.ok(layout.width<=layout.viewport+1,target+" page overflow: "+JSON.stringify(layout));
    }
    await page.click("[data-business-home]");await page.waitForSelector("#businessWorkspace",{visible:true});console.log("QA unified company modules: mobile width and styling");
  }
  const expectedCash=["owner","admin","manager","reception","cashier","other"].includes(role);
  assert.equal(await page.evaluate(()=>SaaS.pageAllowed("caja")),expectedCash);
  assert.equal(await page.evaluate(()=>SaaS.pageAllowed("superadmin")),false);
  await page.evaluate(()=>App.go("superadmin"));assert.notEqual(await page.evaluate(()=>document.querySelector("#adminApp .page.active")?.id),"superadmin");
  if(role==="barber"){await page.evaluate(()=>App.go("caja"));assert.notEqual(await page.evaluate(()=>document.querySelector("#adminApp .page.active")?.id),"caja");}
  if(role==="cashier"){
    await clickText(page,"#businessWorkspace button","Caja y ventas");await clickText(page,"#businessWorkspace button","Caja");
    await page.waitForFunction(()=>document.querySelector("#caja")?.classList.contains("active"),{timeout:15000});
    await page.waitForFunction(()=>Array.from(document.querySelectorAll("#caja button")).some(b=>b.textContent==="Nueva venta de productos"&&b.getBoundingClientRect().width>0&&!b.disabled),{timeout:40000});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await clickText(page,"#caja button","Nueva venta de productos");
    try{await page.waitForSelector("#sambrixShopDialog select",{visible:true,timeout:30000});}catch(e){const d=await page.evaluate(()=>({dialog:document.getElementById("sambrixShopDialog")?.textContent,open:document.getElementById("sambrixShopDialog")?.open,role:SaaS.session?.role,ready:SaaSCloudProduction.isTenantReady(SaaS.session?.businessId),page:document.querySelector("#adminApp .page.active")?.id,toast:document.getElementById("toast")?.textContent}));throw Error("QA POS: "+JSON.stringify(d),{cause:e});}
    await page.select("#sambrixShopDialog select","product1");
    await clickText(page,"#sambrixShopDialog button","Agregar");
    const onConfirm=dialog=>dialog.type()==="confirm"?dialog.accept():dialog.dismiss();
    page.on("dialog",onConfirm);
    try{await clickText(page,"#sambrixShopDialog button","Confirmar cobro recibido");await page.waitForFunction(()=>!document.getElementById("sambrixShopDialog").open&&App.db.sales.some(s=>s.shopOperationId&&s.total===8),{timeout:45000});}
    finally{page.off("dialog",onConfirm);}
    const [finance,inventory]=await Promise.all(["finance","inventory"].map(n=>seed.db.doc("businesses/"+BUSINESS+"/state/"+n).get()));
    const sale=finance.data().payload.sales[0];assert.equal(sale.total,8);assert.equal(sale.createdBy,seed.users.cashier.uid);assert.equal(finance.data().payload.cash[0].saleId,sale.id);assert.equal(inventory.data().payload.products[0].stock,9);
    console.log("QA UI POS: venta desde caja móvil, comprobante, caja e inventario de servidor verificados.");
  }
  await page.evaluate(()=>SaaS.signOutToPortal());
  await page.waitForFunction(()=>SaaS.session.role==="guest"&&document.getElementById("adminApp").classList.contains("hidden"),{timeout:15000});
  console.log("QA UI "+role+": identidad, datos de empresa, permisos y cierre de sesión.");
 }finally{await context.close();}
 });
}

test("support ticket travels from company to SuperAdmin and back with audit",{timeout:180000},async()=>{
 const subject="QA soporte de acceso",response="QA respuesta verificada";
 let ticketId;
 const staff=await openPage();
 try{
  await login(staff.page,"owner");await state(staff.page,"owner",BUSINESS);
  await staff.page.evaluate(()=>SaaS.openSupportTicket());
  const dialog="dialog.cloud-support-dialog[open]";
  await staff.page.waitForSelector(dialog+" textarea",{visible:true});
  await staff.page.type(dialog+" input",subject);
  await staff.page.type(dialog+" textarea","Solicitud ficticia para verificar el circuito de soporte.");
  await clickText(staff.page,dialog+" button","Enviar a SAMBRIX");
  await staff.page.waitForFunction(s=>Array.from(document.querySelectorAll("dialog[open] .cloud-ticket strong")).some(e=>e.textContent===s),{timeout:30000},subject);
  const records=await seed.db.collection("support_cases").where("businessId","==",BUSINESS).get();
  const ticket=records.docs.find(d=>d.data().subject===subject);
  assert.ok(ticket);ticketId=ticket.id;assert.equal(ticket.data().createdBy,seed.users.owner.uid);assert.equal(ticket.data().status,"Abierto");
 }finally{await staff.context.close();}
 const superuser=await openPage();
 try{
  await login(superuser.page,"superadmin");await state(superuser.page,"superadmin","");
  await superuser.page.evaluate(()=>App.go("supportCenter"));
  await superuser.page.waitForFunction(s=>Array.from(document.querySelectorAll("#cloudSupportCases .cloud-ticket strong")).some(e=>e.textContent===s),{timeout:30000},subject);
  await clickText(superuser.page,"#cloudSupportCases button","Atender / responder");
  const dialog="dialog.cloud-support-dialog[open]";
  await superuser.page.waitForSelector(dialog+" textarea",{visible:true});
  await superuser.page.select(dialog+" select","Resuelto");
  await superuser.page.type(dialog+" textarea",response);
  await clickText(superuser.page,dialog+" button","Guardar respuesta");
  await superuser.page.waitForFunction(()=>!document.querySelector("dialog.cloud-support-dialog[open]"),{timeout:30000});
  const ticket=(await seed.db.collection("support_cases").doc(ticketId).get()).data();
  assert.equal(ticket.status,"Resuelto");assert.equal(ticket.response,response);assert.equal(ticket.updatedBy,seed.users.superadmin.uid);
  const events=await seed.db.collection("support_access_events").where("businessId","==",BUSINESS).get();
  assert.ok(events.docs.some(d=>d.data().caseId===ticketId&&d.data().action==="CASE_UPDATE"&&d.data().actorUid===seed.users.superadmin.uid));
 }finally{await superuser.context.close();}
 const again=await openPage(390,844);
 try{
  await login(again.page,"owner");await state(again.page,"owner",BUSINESS);
  await again.page.evaluate(()=>SaaS.openSupportTicket());
  await again.page.waitForFunction(r=>Array.from(document.querySelectorAll("dialog[open] .cloud-reply")).some(e=>e.textContent.includes(r)),{timeout:30000},response);
 }finally{await again.context.close();}
});

test("suspended business cannot enter authenticated workspace",{timeout:90000},async()=>{
 const {page,context}=await openPage();
 try{await login(page,"suspended");await page.waitForFunction(()=>!document.getElementById("loginBtn").disabled&&SaaS.session.role==="guest",{timeout:45000});assert.equal(await page.evaluate(()=>document.getElementById("adminApp").classList.contains("hidden")),true);console.log("QA UI: empresa suspendida bloqueada.");}finally{await context.close();}
});
test("public client mobile layout, booking and owner confirmation with isolated accounts",{timeout:330000},async()=>{
 const {page,context}=await openPage(360,780),owner=await openPage();
 try{
  await ready(page,"/?business="+BUSINESS+"&cliente=app");
  await page.waitForSelector("#sambrixClientV2 .client-home-hero",{visible:true,timeout:30000});
  await page.waitForSelector("#sambrixClientV2 .client-v2-top",{visible:true});
  for(const width of [320,360,430]){await page.setViewport({width,height:780});assert.equal(await page.evaluate(()=>{const root=document.querySelector("#sambrixClientV2"),bar=root.querySelector(".client-v2-toolbar"),nav=root.querySelector("nav"),inside=e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;};return document.documentElement.scrollWidth<=innerWidth&&inside(bar)&&inside(nav)&&[...nav.querySelectorAll("button")].every(e=>inside(e)&&e.getBoundingClientRect().height>=44)&&getComputedStyle(document.getElementById("adminApp")).display==="none";}),true);}
  await page.setViewport({width:360,height:780});
  await clickText(page,"#sambrixClientV2 button","Reservar ahora");await clickText(page,"#sambrixClientV2 button","Corte QA");await clickText(page,"#sambrixClientV2 button","Profesional QA");
  await page.waitForSelector('#sambrixClientV2 input[type="date"]');
  await page.evaluate(()=>{const d=document.querySelector('#sambrixClientV2 input[type="date"]');d.value="2099-06-15";d.dispatchEvent(new Event("change",{bubbles:true}));});
  await clickText(page,"#sambrixClientV2 button","10:00");await page.waitForSelector('#sambrixClientV2 input[type="tel"]');
  await page.waitForSelector("#sambrixClientV2 .client-account-form h3",{visible:true});
  await page.type('#sambrixClientV2 input[type="tel"]',PHONE);await page.type('#sambrixClientV2 input[type="password"]',PIN);
  await clickText(page,"#sambrixClientV2 button","Iniciar sesión");await clickText(page,"#sambrixClientV2 button","Enviar solicitud");
  await page.waitForFunction(()=>document.querySelector("#sambrixClientV2")?.textContent.includes("Pendiente de confirmación"),{timeout:30000});
  const snap=await seed.db.collection("public_businesses").doc(BUSINESS).collection("booking_requests").get();assert.equal(snap.size,1);assert.equal(snap.docs[0].data().clientUid,seed.users.client.uid);
  const requestId=snap.docs[0].id;
  await page.evaluate(()=>{window.qaClientStatusChanges=0;document.addEventListener("sambrix-pwa-client-change",()=>window.qaClientStatusChanges++);});
  await ready(owner.page,"/apps/owner/"+BUSINESS+"/home?empresa=app&business="+BUSINESS);
  await owner.page.waitForSelector("#loginView",{visible:true});await owner.page.type("#loginUser",seed.users.owner.email);await owner.page.type("#loginPin",seed.users.owner.password);await owner.page.click("#loginBtn");await state(owner.page,"owner",BUSINESS);
  // The branded installed app must expose new reservations directly in Citas, not only a separate inbox.
  await owner.page.evaluate(()=>App.go("citas"));
  await owner.page.waitForSelector('[data-public-booking-id="'+requestId+'"]',{visible:true,timeout:30000});
  assert.match(await owner.page.$eval('[data-public-booking-id="'+requestId+'"]',e=>e.textContent),/Nueva reserva.*2099-06-15.*10:00/s);
  // A request created before the business app opens must still become an unread alert.
  await owner.page.waitForFunction(id=>SaaS.notifications.some(n=>n.entityId===id&&n.recipientUid===FirebaseBridge.user.uid&&!n.read&&SaaS.notificationVisible(n))&&Number(document.querySelector("#notifTopBadge").textContent)>0,{timeout:30000},requestId);
  await owner.page.evaluate(()=>App.go("notificationsHub"));await owner.page.waitForSelector("#notificationsHub.active",{visible:true});
  assert.match(await owner.page.$eval("#notificationsList",e=>e.textContent),/Nueva solicitud de reserva/);
  await owner.page.click("#markAllNotificationsBtn");assert.equal(await owner.page.$eval("#notifTopBadge",e=>e.textContent),"0");
  await owner.context.overridePermissions(new URL(owner.page.url()).origin,["notifications"]);
  await owner.page.evaluate(async()=>{await navigator.serviceWorker.ready;window.qaDeviceNotice=[];Object.defineProperty(ServiceWorkerRegistration.prototype,"showNotification",{configurable:true,value:async function(title,opts){window.qaDeviceNotice.push({title,body:opts.body,tag:opts.tag});}});localStorage.setItem("sambrix-device-alerts-v1:owner:"+SaaS.session.businessId,"1");});
  await owner.page.evaluate(()=>App.go("bookingInbox"));
  const approve="#bookingInboxList button[onclick*=\"approvePublicBooking\"]";await owner.page.waitForSelector(approve,{visible:true,timeout:30000});await clickWhenTenantReady(owner.page,approve,BUSINESS);
  await page.waitForSelector('#sambrixClientV2 [data-booking-status="Aprobada"]',{visible:true,timeout:30000});
  assert.equal(await page.$eval('#sambrixClientV2 [data-booking-status="Aprobada"] .client-v2-state',e=>e.textContent),"Confirmada");
  const appointmentDetails='#sambrixClientV2 [data-booking-status="Aprobada"] .client-appointment-actions';await page.waitForSelector(appointmentDetails+" summary",{visible:true});assert.equal(await page.$eval(appointmentDetails,e=>e.open),false);await page.click(appointmentDetails+" summary");await page.waitForSelector(appointmentDetails+' input[type="date"]',{visible:true});await page.click(appointmentDetails+" summary");
  await page.waitForFunction(()=>window.qaClientStatusChanges>0,{timeout:20000});
  const confirmed=(await snap.docs[0].ref.get()).data();assert.equal(confirmed.status,"Aprobada");const schedule=(await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments;assert.equal(schedule.filter(a=>a.publicRequestId===requestId&&a.status==="Confirmada").length,1);
  // Create a separate appointment from the actual company form.
  await owner.page.waitForFunction(uid=>App.db.clients.some(c=>c.firebaseUid===uid),{timeout:30000},seed.users.client.uid);
  const clientId=await owner.page.evaluate(uid=>App.db.clients.find(c=>c.firebaseUid===uid)?.id,seed.users.client.uid);assert.ok(clientId);
  const beforeDirect=await page.evaluate(()=>window.qaClientStatusChanges);
  await owner.page.evaluate(()=>App.go("citas"));await owner.page.waitForSelector("#citas.active",{visible:true,timeout:15000});
  await clickWhenTenantReady(owner.page,"#toggleAppointmentForm",BUSINESS);await owner.page.waitForSelector("#appointmentForm:not(.hidden)",{visible:true});
  await owner.page.select("#apptClient",clientId);await owner.page.select("#apptBarber","p1");await owner.page.select("#apptService","s1");await owner.page.select("#apptStatus","Pendiente");
  await owner.page.evaluate(()=>{document.getElementById("apptDate").value="2099-06-16";document.getElementById("apptTime").value="11:30";});
  await clickWhenTenantReady(owner.page,"#saveAppointmentBtn",BUSINESS);
  const directSelector="#sambrixClientV2 .client-direct-appointment";
  await page.waitForSelector(directSelector,{visible:true,timeout:30000});assert.equal(await page.$eval(directSelector,e=>e.dataset.appointmentStatus),"Pendiente");
  assert.match(await page.$eval(directSelector,e=>e.textContent),/11:30.*Cita agendada por el negocio/);
  assert.equal(await page.$$eval('#sambrixClientV2 [data-booking-status="Aprobada"]',e=>e.length),1);
  await page.waitForFunction(before=>window.qaClientStatusChanges>before,{timeout:20000},beforeDirect);
  const manualId=await page.$eval(directSelector,e=>e.dataset.directAppointmentId);
  const accountRef=seed.db.doc("public_businesses/"+BUSINESS+"/client_accounts/"+seed.users.client.uid);
  const directData=(await accountRef.get()).data().directAppointments;assert.equal(directData.filter(a=>a.id===manualId).length,1);assert.equal(directData[0].note,undefined);assert.ok(directData.find(a=>a.id===manualId).duration>0);
  const alerts="#sambrixClientV2 .client-alerts-button",directNotice="#sambrixClientV2 .client-notification-card[data-notice-key=\"direct:"+manualId+"\"]";
  await page.waitForFunction(sel=>Number(document.querySelector(sel)?.dataset.unread)>=2,{timeout:30000},alerts);
  // Inspect the real badge with unread notices at small phone widths, not just the empty toolbar.
  for(const width of [320,360,430]){await page.setViewport({width,height:780});assert.equal(await page.evaluate(()=>{const root=document.querySelector("#sambrixClientV2"),bar=root.querySelector(".client-v2-toolbar"),lang=bar.querySelector(".client-language"),alerts=bar.querySelector(".client-alerts-button"),badge=bar.querySelector(".client-alert-count"),install=bar.querySelector(".sambrix-install-app");const [b,l,a,c,i]=[bar,lang,alerts,badge,install].map(e=>e.getBoundingClientRect());return getComputedStyle(bar).display==="grid"&&document.documentElement.scrollWidth<=innerWidth&&c.width>=20&&c.left>=a.left&&c.right<=a.right&&c.top>=a.top&&c.bottom<=a.bottom&&l.right<=a.left+1&&i.top>=a.bottom-1&&i.left>=b.left&&i.right<=b.right+1;}),true,"client toolbar at "+width);}
  await page.setViewport({width:360,height:780});await page.click(alerts);await page.waitForSelector(directNotice,{visible:true});
  assert.match(await page.$eval(directNotice,e=>e.textContent),/16 de junio de 2099.*11:30 – \d{2}:\d{2}/);
  await clickText(page,"#sambrixClientV2 .client-v2-content button","Marcar todo leído");assert.equal(await page.$eval(alerts,e=>e.dataset.unread),"0");
  await page.reload({waitUntil:"domcontentloaded"});await page.waitForFunction(()=>window.SambrixClientCloud?.currentClient()?.directAppointments?.length,{timeout:30000});await page.click(alerts);await page.waitForSelector(directNotice,{visible:true});assert.equal(await page.$eval(directNotice,e=>e.dataset.unread),"false");
  await clickText(page,directNotice+" button","Ver cita");await page.waitForSelector(directSelector,{visible:true});
  // Test the actual Citas screen, with a pending appointment created by the business.
  await owner.page.evaluate(()=>App.go("citas"));
  await clickText(page,directSelector+" button","Confirmar asistencia");
  await owner.page.waitForFunction(id=>{const row=[...document.querySelectorAll("#appointmentList [data-business-appointment-id]")].find(e=>e.dataset.businessAppointmentId===id);return row?.textContent.includes("Asistencia confirmada por el cliente")&&App.db.appointments.find(a=>a.id===id)?.status==="Confirmada"&&row.textContent.includes("Finalizar")&&!row.textContent.includes("Pendiente de confirmación");},{timeout:30000},manualId);
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments.find(a=>a.id===manualId).status,"Confirmada");
  await page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes("Asistencia confirmada"),{timeout:30000},directSelector);
  await owner.page.waitForFunction(()=>Number(document.querySelector("#notifTopBadge").textContent)>0&&SaaS.notifications.some(n=>n.title==="Asistencia confirmada por el cliente"&&!n.read&&SaaS.notificationVisible(n))&&window.qaDeviceNotice.some(n=>n.tag==="sambrix-booking"),{timeout:30000});
  await owner.page.click("#openNotificationsBtn");await owner.page.waitForSelector("#notificationsHub.active",{visible:true});
  assert.match(await owner.page.$eval("#notificationsList",e=>e.textContent),/Asistencia confirmada por el cliente/);
  await owner.page.click("#markAllNotificationsBtn");assert.equal(await owner.page.$eval("#notifTopBadge",e=>e.textContent),"0");
  await owner.page.evaluate(()=>App.go("inicio"));
  await page.click(directSelector+" .client-direct-change summary");await page.waitForSelector(directSelector+" .client-direct-change input[type=date]",{visible:true});
  await page.$eval(directSelector+" .client-direct-change input[type=date]",e=>e.value="2099-06-17");
  await page.$eval(directSelector+" .client-direct-change input[type=time]",e=>e.value="12:00");
  await clickText(page,directSelector+" .client-direct-change button","Enviar solicitud");
  await owner.page.waitForFunction(()=>Number(document.querySelector("#notifTopBadge").textContent)>0&&SaaS.notifications.some(n=>n.title==="Solicitud de cambio de horario"&&!n.read&&SaaS.notificationVisible(n)),{timeout:30000});
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments.find(a=>a.id===manualId).time,"11:30");
  await owner.page.click("#openNotificationsBtn");await owner.page.waitForSelector("#notificationsHub.active",{visible:true});
  assert.match(await owner.page.$eval("#notificationsList",e=>e.textContent),/Solicitud de cambio de horario.*2099-06-16.*11:30.*2099-06-17.*12:00/s);
  await owner.page.evaluate(()=>{const n=SaaS.notifications.find(n=>n.title==="Solicitud de cambio de horario"&&!n.read&&SaaS.notificationVisible(n));document.querySelectorAll("#notificationsList .notification-row").forEach(row=>{if(row.textContent.includes("Solicitud de cambio de horario"))row.querySelector("button").click()});});
  await owner.page.waitForSelector("#citas.active",{visible:true});await clickText(owner.page,"#agendaRequests20 button","Aprobar");
  await page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes("12:00"),{timeout:30000},directSelector);
  // A customer cancellation is also an unread notice and must not cancel the appointment until approved.
  await owner.page.waitForFunction(id=>SaaSCloudProduction.isTenantReady(id)&&!SambrixClientIdentity.status().busy,{timeout:30000},BUSINESS);
  await owner.page.evaluate(()=>App.go("inicio"));page.once("dialog",d=>d.accept());
  await clickText(page,directSelector+" button","Solicitar cancelación");
  await owner.page.waitForFunction(()=>Number(document.querySelector("#notifTopBadge").textContent)>0&&SaaS.notifications.some(n=>n.title==="Solicitud de cancelación"&&!n.read&&SaaS.notificationVisible(n)),{timeout:30000});
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments.find(a=>a.id===manualId).status,"Confirmada");
  await owner.page.evaluate(()=>App.go("citas"));await clickText(owner.page,"#agendaRequests20 button","Aprobar");
  await page.waitForFunction(id=>document.querySelector("#sambrixClientV2 .client-direct-appointment[data-direct-appointment-id='"+id+"']")?.dataset.appointmentStatus==="Cancelada",{timeout:30000},manualId);
  await page.waitForFunction(sel=>Number(document.querySelector(sel)?.dataset.unread)>=1,{timeout:30000},alerts);await page.click(alerts);await page.waitForSelector(directNotice,{visible:true});assert.equal(await page.$eval(directNotice,e=>e.dataset.unread),"true");assert.match(await page.$eval(directNotice,e=>e.textContent),/Cita cancelada/);
  // Reload: read attendance/change alerts stay read, cancellation remains unread and no source event is duplicated.
  await owner.page.reload({waitUntil:"domcontentloaded"});await state(owner.page,"owner",BUSINESS);
  await owner.page.waitForFunction(()=>SaaS.notifications.some(n=>n.title==="Solicitud de cancelación"&&!n.read&&SaaS.notificationVisible(n))&&Number(document.querySelector("#notifTopBadge").textContent)>0,{timeout:30000});
  const events=await owner.page.evaluate(()=>SaaS.notifications.filter(n=>n.recipientUid===FirebaseBridge.user.uid&&SaaS.notificationVisible(n)).map(n=>({key:n.key,title:n.title,read:n.read})));
  assert.equal(new Set(events.map(n=>n.key)).size,events.length);assert.equal(events.find(n=>n.title==="Asistencia confirmada por el cliente").read,true);assert.equal(events.find(n=>n.title==="Solicitud de cambio de horario").read,true);assert.equal(events.find(n=>n.title==="Solicitud de cancelación").read,false);
  console.log("QA business alerts: durable booking, attendance, change and cancellation; native notification call; unread count; no duplicates after reload; mobile badge geometry.");
  await clickText(page,"#sambrixClientV2 nav button","Mi cuenta");await page.waitForSelector("#sambrixClientV2 .client-v2-profile",{visible:true});assert.equal(await page.$eval("#sambrixClientV2 details.client-history-link",e=>e.open),false);assert.equal(await page.$eval("#sambrixClientV2 .client-profile-metrics",e=>e.children.length),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&getComputedStyle(document.getElementById("adminApp")).display==="none"),true);
  // Regression: a customer reschedule may remain pending when the business completes the original service.
  // Closing the appointment must not be blocked by the request, and the stale request must release only its tentative hold.
  await owner.page.waitForFunction(id=>SaaSCloudProduction.isTenantReady(id)&&!SambrixClientIdentity.status().busy,{timeout:30000},BUSINESS);
  const staleId=await page.evaluate(async id=>(await SambrixClientCloud.requestBookingChange(id,"reschedule","2099-06-15","11:00")).id,requestId);
  const staleRef=seed.db.doc("public_businesses/"+BUSINESS+"/booking_change_requests/"+staleId);
  const stale=(await staleRef.get()).data();assert.equal(stale.status,"Pendiente");
  const tentativeRef=seed.db.doc("public_businesses/"+BUSINESS+"/booking_slots/"+stale.newSlotId);
  assert.equal((await tentativeRef.get()).data().status,"CambioPendiente");
  const publicApptId=confirmed.appointmentId;
  const sale=await owner.page.evaluate(async id=>{const a=App.db.appointments.find(a=>a.id===id);return await App.commitAppointmentFinalization(id,{method:"Efectivo",amount:a.price});},publicApptId);
  assert.ok(sale?.id,"A pending change must not prevent financial close");
  await owner.page.waitForFunction(id=>SaaS.bookingChangeInbox.some(r=>r.id===id&&r.status==="Rechazada"),{timeout:30000},staleId);
  assert.match((await staleRef.get()).data().reason,/finalizada/);
  assert.equal((await tentativeRef.get()).exists,false);
  assert.equal((await snap.docs[0].ref.get()).data().status,"Finalizada");
  const closed=(await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments.find(a=>a.id===publicApptId);
  assert.equal(closed.status,"Finalizada");assert.equal(closed.time,"10:00");
  const finance=(await seed.db.doc("businesses/"+BUSINESS+"/state/finance").get()).data().payload;
  assert.equal(finance.sales.filter(x=>x.appointmentId===publicApptId).length,1);
  await page.waitForFunction(id=>SambrixClientCloud.changes().some(r=>r.id===id&&r.status==="Rechazada"),{timeout:30000},staleId);
  // Business direct cancellation is explicit and generates no receipt.
  await owner.page.evaluate(()=>App.go("citas"));await owner.page.waitForSelector("#citas.active",{visible:true});
  await clickWhenTenantReady(owner.page,"#toggleAppointmentForm",BUSINESS);
  await owner.page.waitForSelector("#appointmentForm:not(.hidden)",{visible:true});
  await owner.page.select("#apptClient",clientId);await owner.page.select("#apptBarber","p1");await owner.page.select("#apptService","s1");await owner.page.select("#apptStatus","Confirmada");
  await owner.page.evaluate(()=>{document.getElementById("apptDate").value="2099-06-18";document.getElementById("apptTime").value="13:00";});
  await clickWhenTenantReady(owner.page,"#saveAppointmentBtn",BUSINESS);
  await owner.page.waitForFunction(()=>App.db.appointments.some(a=>a.date==="2099-06-18"&&a.time==="13:00"&&a.status==="Confirmada"),{timeout:30000});
  const cancelId=await owner.page.evaluate(()=>App.db.appointments.find(a=>a.date==="2099-06-18"&&a.time==="13:00").id);
  const cancelButton='[data-cancel-appointment="'+cancelId+'"]';
  await owner.page.waitForSelector(cancelButton,{visible:true,timeout:30000});
  owner.page.once("dialog",d=>d.accept());await owner.page.click(cancelButton);
  await owner.page.waitForFunction(id=>App.db.appointments.find(a=>a.id===id)?.status==="Cancelada",{timeout:30000},cancelId);
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/schedule").get()).data().payload.appointments.find(a=>a.id===cancelId).status,"Cancelada");
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/finance").get()).data().payload.sales.filter(x=>x.appointmentId===cancelId).length,0);
  console.log("QA stale request: finalization not blocked, obsolete request closed, tentative hold released, receipt preserved; direct cancellation without charge.");
  // Submit another reservation while the installed business app is already open.
  await owner.page.evaluate(()=>App.go("notificationsHub"));
  await owner.page.click("#markAllNotificationsBtn");
  const liveId=await page.evaluate(async()=>{const r=await SambrixClientCloud.createBooking({serviceId:"s1",barberId:"p1",date:"2099-06-19",time:"10:00",branchId:"branch",note:""});return r.id;});
  await owner.page.waitForFunction(id=>SaaS.notifications.some(n=>n.entityId===id&&!n.read&&SaaS.notificationVisible(n))&&Number(document.querySelector("#notifTopBadge").textContent)>0,{timeout:30000},liveId);
  await owner.page.click("#generateNotificationsBtn");
  await owner.page.waitForFunction(id=>SaaS.bookingInbox.some(r=>r.id===id&&r.status==="Pendiente")&&SaaS.notifications.filter(n=>n.entityId===id&&SaaS.notificationVisible(n)).length===1,{timeout:30000},liveId);
  await owner.page.evaluate(()=>App.go("citas"));
  await owner.page.waitForSelector('[data-public-booking-id="'+liveId+'"]',{visible:true,timeout:30000});
  await owner.page.reload({waitUntil:"domcontentloaded"});await state(owner.page,"owner",BUSINESS);
  await owner.page.evaluate(()=>App.go("citas"));
  await owner.page.waitForSelector('[data-public-booking-id="'+liveId+'"]',{visible:true,timeout:30000});
  assert.equal(await owner.page.evaluate(id=>SaaS.notifications.filter(n=>n.entityId===id&&SaaS.notificationVisible(n)).length,liveId),1);
  console.log("QA installed owner: recovered pending reservation, live reservation, direct agenda row, manual Firebase refresh and reload without duplication.");

  console.log("QA UI CLIENT: layout 320/360/430, solicitud móvil, aprobación del propietario, cambio de estado en vivo y perfil privado verificados en Firestore aislado.");
 }finally{await context.close();await owner.context.close();}
});
test("new app registration syncs without a booking; existing phone requires verified link and retains CRM identity",{timeout:120000},async()=>{
 const owner=await openPage(),client=await openPage(390,844),existing=await openPage(390,844);
 try{
  const crmRef=seed.db.doc("businesses/"+BUSINESS+"/state/crm"),scheduleRef=seed.db.doc("businesses/"+BUSINESS+"/state/schedule");
  const [crmBefore,scheduleBefore]=await Promise.all([crmRef.get(),scheduleRef.get()]);
  const crm=crmBefore.data().payload,schedule=scheduleBefore.data().payload;
  Object.assign(crm.clients.find(c=>c.id==="c1"),{points:30,visits:1,lastVisit:"2026-11-20"});
  schedule.appointments.push({id:"historic-direct-qa",clientId:"c1",serviceId:"s1",barberId:"p1",date:"2026-11-20",time:"09:00",status:"Finalizada",businessId:BUSINESS,branchId:"branch",price:12});
  const seedHistory=seed.db.batch();seedHistory.update(crmRef,{payload:crm,syncRevision:crmBefore.data().syncRevision+1});seedHistory.update(scheduleRef,{payload:schedule,syncRevision:scheduleBefore.data().syncRevision+1});await seedHistory.commit();
  await login(owner.page,"owner");await state(owner.page,"owner",BUSINESS);
  await clickText(owner.page,"#businessWorkspace button","Clientes");await clickText(owner.page,"#businessWorkspace button","Directorio de clientes");
  await ready(client.page,"/?business="+BUSINESS+"&cliente=app");
  await client.page.waitForFunction(()=>window.SambrixClientCloud?.isReady(),{timeout:30000});
  await client.page.evaluate(()=>SambrixClientCloud.register("Nuevo Registro QA","5551112222","12345678"));
  await owner.page.waitForFunction(()=>App.db.clients.some(c=>c.name==="Nuevo Registro QA"),{timeout:30000});
  const current=(await seed.db.doc("businesses/"+BUSINESS+"/state/crm").get()).data().payload.clients;
  assert.equal(current.filter(c=>c.name==="Nuevo Registro QA").length,1);
  assert.equal((await seed.db.doc("businesses/"+SECOND+"/state/crm").get()).data().payload.clients.length,1);
  await ready(existing.page,"/?business="+BUSINESS+"&cliente=app");
  await existing.page.waitForFunction(()=>window.SambrixClientCloud?.isReady(),{timeout:30000});
  await existing.page.evaluate(()=>SambrixClientCloud.register("Cliente anterior QA","5550000000","12345678"));
  const uid=await existing.page.evaluate(()=>SambrixClientCloud.currentUser().uid);
  const code=await existing.page.evaluate(()=>SambrixClientCloud.currentClient().activationCode);
  await owner.page.waitForFunction(()=>document.querySelector("#clientIdentityPanel")?.textContent.includes("Ficha existente: verificar"),{timeout:30000});
  assert.equal((await seed.db.doc("businesses/"+BUSINESS+"/state/crm").get()).data().payload.clients.filter(c=>c.phone==="5550000000").length,1);
  assert.equal(await existing.page.evaluate(()=>SambrixClientCloud.currentClient().linkVerified),false);
  assert.equal(await existing.page.evaluate(()=>SambrixClientCloud.currentClient().points),0);
  assert.equal(await existing.page.evaluate(()=>SambrixClientCloud.currentClient().serviceHistory.length),0);
  const handle=async d=>{if(d.type()==="confirm")await d.accept();else if(d.type()==="prompt")await d.accept(code);else await d.dismiss();};
  owner.page.on("dialog",handle);
  try{await owner.page.evaluate(()=>Array.from(document.querySelectorAll("#clientIdentityPanel .row")).find(r=>r.textContent.includes("Cliente anterior QA")).querySelector("button").click());}
  finally{owner.page.off("dialog",handle);}
  await existing.page.waitForFunction(()=>{const c=SambrixClientCloud.currentClient();return c?.linkVerified===true&&c.points===30&&c.visits===1&&c.serviceHistory.some(h=>h.id==="historic-direct-qa");},{timeout:30000});
  const after=(await seed.db.doc("businesses/"+BUSINESS+"/state/crm").get()).data().payload.clients.filter(c=>c.phone==="5550000000");
  assert.equal(after.length,1);assert.equal(after[0].id,"c1");assert.equal(after[0].firebaseUid,uid);assert.equal(after[0].clientLinkVerified,true);assert.equal(after[0].points,30);
  await owner.page.waitForFunction(()=>SaaSCloudProduction.isTenantReady(SaaS.session.businessId)&&!SambrixClientIdentity.status().busy,{timeout:30000});
  await owner.page.evaluate(()=>App.go("clienteConfig"));
  await owner.page.waitForSelector("#saveClientCustomizationBtn",{visible:true,timeout:20000});
  await owner.page.evaluate(()=>{for(const [id,value] of [["clientBrandName","Studio QA"],["clientHeroTitle","Reserva QA"],["clientThemeMode","soft"],["clientPrimaryColor","#d18ba5"],["clientSecondaryColor","#27394f"]]){const field=document.getElementById(id);field.value=value;field.dispatchEvent(new Event("input",{bubbles:true}));field.dispatchEvent(new Event("change",{bubbles:true}));}});
  const beforePreview=(await seed.db.doc("public_businesses/"+BUSINESS).get()).data().branding;
  const privateBefore=(await seed.db.doc("businesses/"+BUSINESS+"/state/config").get()).data().payload.business.clientApp;
  await owner.page.evaluate(()=>{App.markClientDesignDirty();App.addPromotion();const items=App.clientDesignPromotions();App.updatePromotion(items.length-1,"title","Promoción de prueba QA");App.updatePromotion(items.length-1,"text","Oferta ficticia");});
  const otherBefore=(await seed.db.doc("public_businesses/"+SECOND).get()).data()?.branding;
  await owner.page.evaluate(()=>{for(const [id,value] of [["clientLayout","gallery"],["clientCoverFit","contain"],["clientButtonShape","pill"],["clientPromotionPosition","top"],["clientShowProfessionals","yes"]]){const field=document.getElementById(id);field.value=value;field.dispatchEvent(new Event("input",{bubbles:true}));field.dispatchEvent(new Event("change",{bubbles:true}));}});
  await owner.page.click("#previewClientBtn");
  await owner.page.waitForSelector("#clientDesignerPreview[open] .client-home-services",{visible:true,timeout:15000});
  assert.equal(await owner.page.evaluate(()=>document.querySelector("#clientDesignerPreview .client-preview-root").dataset.clientLayout),"gallery");
  assert.equal(await owner.page.evaluate(()=>document.querySelector("#clientDesignerPreview .client-home-copy h2").textContent),"Reserva QA");
  await clickText(owner.page,"#clientDesignerPreview button","Computadora");
  assert.equal(await owner.page.evaluate(()=>document.querySelector("#clientDesignerPreview .client-designer-frame").dataset.device),"desktop");
  await clickText(owner.page,"#clientDesignerPreview button","Teléfono");
  assert.equal(await owner.page.evaluate(()=>document.querySelector("#clientDesignerPreview .client-designer-frame").dataset.device),"phone");
  assert.deepEqual((await seed.db.doc("public_businesses/"+BUSINESS).get()).data().branding,beforePreview);
  assert.deepEqual((await seed.db.doc("businesses/"+BUSINESS+"/state/config").get()).data().payload.business.clientApp,privateBefore);
  assert.equal(await owner.page.evaluate(()=>document.querySelector("#clientDesignerPreview").textContent.includes("Promoción de prueba QA")),true);
  await clickText(owner.page,"#clientDesignerPreview button","Cerrar");
  await owner.page.click("#saveClientCustomizationBtn");
  await owner.page.waitForFunction(()=>document.body.textContent.includes("Diseño guardado y publicado en Firebase."),{timeout:30000});
  assert.deepEqual((await seed.db.doc("public_businesses/"+SECOND).get()).data()?.branding,otherBefore);
  const published=(await seed.db.doc("public_businesses/"+BUSINESS).get()).data().branding;
  const config=(await seed.db.doc("businesses/"+BUSINESS+"/state/config").get()).data().payload.business.clientApp;
  assert.equal(published.brandName,"Studio QA");assert.equal(config.brandName,"Studio QA");assert.equal(published.theme,"soft");assert.equal(published.primary,"#d18ba5");assert.equal(published.layout,"gallery");assert.equal(config.layout,"gallery");assert.equal(published.coverFit,"contain");assert.equal(published.buttonShape,"pill");
  await existing.page.reload({waitUntil:"domcontentloaded"});
  await existing.page.waitForFunction(()=>document.body.dataset.clientTheme==="soft"&&document.querySelector("#sambrixClientV2 header")?.textContent.includes("Studio QA"),{timeout:30000});
  assert.equal(await existing.page.evaluate(()=>document.querySelector("#sambrixClientV2").dataset.clientLayout),"gallery");
  assert.equal(await existing.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }finally{await owner.context.close();await client.context.close();await existing.context.close();}
});
test("commercial center: grace policy, reminder, verified payment, suspension and reactivation",{timeout:150000},async()=>{
 const {page,context}=await openPage();
 const {commercialDay}=await import("../functions/commercial-suspension.js");
 const today=commercialDay(),daysAgo=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
 const company=seed.db.doc("businesses/"+SECOND),catalog=seed.db.doc("platform/business_catalog"),pub=seed.db.doc("public_businesses/"+SECOND);
 const firstBefore=(await seed.db.doc("businesses/"+BUSINESS).get()).data(),crmBefore=(await seed.db.doc("businesses/"+SECOND+"/state/crm").get()).data().payload;
 const d=(await catalog.get()).data(),due=daysAgo(4);
 const batch=seed.db.batch();batch.update(company,{nextPayment:due});batch.update(catalog,{businesses:d.businesses.map(b=>b.id===SECOND?{...b,nextPayment:due}:b)});await batch.commit();
 const dialog="dialog.cloud-support-dialog[open]",cards="#commercialRoot .cloud-ticket";
 const clickRow=async label=>{await page.waitForFunction((sel,t)=>Array.from(document.querySelectorAll(sel)).some(x=>x.textContent.includes("Empresa Aislada QA")&&Array.from(x.querySelectorAll("button")).some(b=>b.textContent.includes(t))),{timeout:30000},cards,label);await page.evaluate((sel,t)=>Array.from(document.querySelectorAll(sel)).find(x=>x.textContent.includes("Empresa Aislada QA")).querySelectorAll("button")&&Array.from(Array.from(document.querySelectorAll(sel)).find(x=>x.textContent.includes("Empresa Aislada QA")).querySelectorAll("button")).find(b=>b.textContent.includes(t)).click(),cards,label);};
 const fill=async(label,value)=>{await page.waitForFunction((sel,t)=>Array.from(document.querySelectorAll(sel+" label")).some(l=>l.textContent.includes(t)&&l.querySelector("input,select")),{timeout:15000},dialog,label);return page.evaluate((sel,t,v)=>{const x=Array.from(document.querySelectorAll(sel+" label")).find(l=>l.textContent.includes(t))?.querySelector("input,select");if(!x)throw Error("Campo no encontrado: "+t);x.value=v;x.dispatchEvent(new Event("input",{bubbles:true}));x.dispatchEvent(new Event("change",{bubbles:true}));},dialog,label,value);};
 const accept=async d=>{if(d.type()==="confirm")await d.accept();else await d.dismiss();};page.on("dialog",accept);
 const verified=async()=>{await page.waitForFunction(()=>document.querySelector("#commercialRoot [role=status]")?.textContent.includes("Datos comerciales verificados"),{timeout:30000});};
 const closed=async()=>{await page.waitForFunction(sel=>!document.querySelector(sel),{timeout:30000},dialog);await verified();};
 try{
  await login(page,"superadmin");await state(page,"superadmin","");await page.evaluate(()=>App.go("billingOperationsCenter"));await verified();
  await clickText(page,"#commercialRoot button","Política de cobro");await fill("Días de gracia","3");await fill("Motivo","Política QA");await clickText(page,dialog+" button","Guardar política");await closed();
  assert.equal((await seed.db.doc("platform/commercial_policy").get()).data().graceDays,3);
  await clickRow("Recordatorio / seguimiento");await fill("Observación","Contacto QA");await clickText(page,dialog+" button","Registrar contacto realizado");await closed();
  assert.equal((await seed.db.doc("platform/commercial_contact_"+SECOND).get()).data().dueDate,due);
  await clickRow("Suspender por impago");await fill("Motivo","Atraso QA");await clickText(page,dialog+" button","Confirmar suspensión");await closed();
  assert.equal((await company.get()).data().commercialHold,true);assert.equal((await company.get()).data().accessSuspended,true);assert.equal((await pub.get()).data().status,"Suspendido");
  await clickRow("Registrar cobro");await fill("Referencia","QA-COMMERCIAL-UNIQUE");await clickText(page,dialog+" button","Confirmar pago recibido");await closed();
  const receipts=await seed.db.collection("commercial_payments").where("businessId","==",SECOND).get();assert.equal(receipts.size,1);assert.equal(receipts.docs[0].data().amountCents,3000);assert.equal((await company.get()).data().commercialHold,true);
  await clickText(page,"#commercialRoot button","Ingresos registrados");await clickText(page,dialog+" button","Consultar mes");await page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes("1 pagos registrados"),{timeout:30000},dialog);await clickText(page,dialog+" button","Cerrar");
  await clickRow("Revisar reactivación");await fill("Motivo","Pago confirmado QA");await clickText(page,dialog+" button","Confirmar reactivación");await closed();
  assert.equal((await company.get()).data().accessSuspended,false);assert.equal((await company.get()).data().commercialHold,false);assert.equal((await pub.get()).data().status,"Activo");
  const published=await seed.db.collection("businesses/"+SECOND+"/subscription_receipts").get();assert.equal(published.size,1);assert.equal(published.docs[0].data().amountCents,3000);assert.equal(published.docs[0].data().note,undefined);
  await clickRow("Historial / comprobantes");await clickText(page,dialog+" button","Ver comprobante interno");await page.waitForSelector(dialog+" .subscription-receipt",{visible:true});assert.ok((await page.$eval(dialog+" .subscription-receipt",el=>el.textContent)).includes("SAMBRIX"));await clickText(page,dialog+" button","Cerrar");
  await clickText(page,"#commercialRoot button","Métodos de pago");await page.evaluate(sel=>{const x=Array.from(document.querySelectorAll(sel+" label")).find(l=>l.textContent.includes("USDT"))?.querySelector("input");if(x)x.checked=false;},dialog);await clickText(page,dialog+" button","Guardar y publicar condiciones");await closed();
  assert.ok(!(await seed.db.doc("platform/subscription_terms").get()).data().methods.includes("USDT"));
  const owner=await openPage();try{await login(owner.page,"other");await state(owner.page,"owner",SECOND);await clickWhenTenantReady(owner.page,"[data-owner-subscription]",SECOND);await owner.page.waitForFunction(()=>document.querySelector("#ownerSubscriptionDialog")?.textContent.includes("Historial de mensualidades"),{timeout:30000});const receipt=await owner.page.$eval("#ownerSubscriptionDialog",el=>el.textContent);assert.ok(receipt.includes("Empresa Aislada QA"));assert.ok(!receipt.includes("USDT"));assert.ok(!receipt.includes("Estudio SAMBRIX QA"));await clickText(owner.page,"#ownerSubscriptionDialog button","Ver comprobante");await owner.page.waitForSelector("#ownerSubscriptionDialog .subscription-receipt",{visible:true});assert.ok((await owner.page.$eval("#ownerSubscriptionDialog .subscription-receipt",el=>el.textContent)).includes("QA-COMMERCIAL-UNIQUE"));
  await clickText(owner.page,"#ownerSubscriptionDialog button","Volver a mi suscripción");await owner.page.waitForSelector("#ownerSubscriptionDialog select",{visible:true});await owner.page.select("#ownerSubscriptionDialog select","plan-pro");await clickText(owner.page,"#ownerSubscriptionDialog button","Enviar solicitud");await owner.page.waitForFunction(()=>document.querySelector("#ownerSubscriptionDialog")?.textContent.includes("Escribe el motivo del cambio"),{timeout:15000});await owner.page.type('#ownerSubscriptionDialog textarea[aria-label="Comentario"]',"Necesito ajustar mi plan para la prueba QA.");
  owner.page.on("dialog",accept);try{await clickText(owner.page,"#ownerSubscriptionDialog button","Enviar solicitud");await owner.page.waitForFunction(()=>document.querySelector("#ownerSubscriptionDialog")?.textContent.includes("Solicitud registrada en Firebase"),{timeout:30000});}finally{owner.page.off("dialog",accept);}
  const requests=await seed.db.collection("support_cases").where("businessId","==",SECOND).get();assert.ok(requests.docs.some(d=>d.data().subject==="Solicitud de cambio de plan"&&d.data().description.includes("Pro")));assert.equal((await company.get()).data().planId,"plan-premium");
  }finally{await owner.context.close();}
  assert.deepEqual((await seed.db.doc("businesses/"+SECOND+"/state/crm").get()).data().payload,crmBefore);assert.deepEqual((await seed.db.doc("businesses/"+BUSINESS).get()).data(),firstBefore);
 }finally{page.off("dialog",accept);await context.close();}
});
test("scheduled collection review remains off by default, rechecks eligibility and is idempotent",{timeout:60000},async()=>{
 const {createRequire}=await import("node:module"),require=createRequire(new URL("../functions/package.json",import.meta.url));
 const {FieldValue}=require("firebase-admin/firestore"),{suspendOverdueBusinesses}=await import("../functions/commercial-suspension.js");
 const db=seed.db,at=new Date("2026-11-28T12:00:00Z"),cfg=db.doc("platform/config"),policy=db.doc("platform/commercial_policy"),catalog=db.doc("platform/business_catalog");
 const [cs,ps,ls]=await Promise.all([cfg.get(),policy.get(),catalog.get()]);
 const entries=[{id:"qa-auto-due",nextPayment:"2026-11-24"},{id:"qa-auto-grace",nextPayment:"2026-11-25"},{id:"qa-auto-admin",nextPayment:"2026-11-24",accessSuspended:true},{id:"qa-auto-unreviewed",nextPayment:"2026-11-24",commercialAutoEligible:false}].map(b=>({status:"Activo",commercialManaged:true,commercialAutoEligible:true,accessSuspended:false,...b}));
 const batch=db.batch();for(const b of entries){batch.set(db.doc("businesses/"+b.id),b);batch.set(db.doc("public_businesses/"+b.id),{status:"Activo"});batch.set(db.doc("businesses/"+b.id+"/state/crm"),{payload:{clients:[{id:"preserved"}]}});}
 batch.update(catalog,{businesses:[...ls.data().businesses,...entries]});batch.set(policy,{graceDays:3,autoSuspend:true},{merge:true});batch.set(cfg,{commercialAutomationEnabled:false},{merge:true});await batch.commit();
 try{
  assert.deepEqual(await suspendOverdueBusinesses(db,()=>FieldValue.serverTimestamp(),at),{enabled:false,suspended:0});
  await cfg.update({commercialAutomationEnabled:true});
  assert.deepEqual(await suspendOverdueBusinesses(db,()=>FieldValue.serverTimestamp(),at),{enabled:true,suspended:1,failed:0});
  assert.deepEqual(await suspendOverdueBusinesses(db,()=>FieldValue.serverTimestamp(),at),{enabled:true,suspended:0,failed:0});
  for(const b of entries){const current=(await db.doc("businesses/"+b.id).get()).data();assert.equal(current.commercialHold===true,b.id==="qa-auto-due");assert.equal(current.accessSuspended,b.id==="qa-auto-due"||b.accessSuspended);assert.deepEqual((await db.doc("businesses/"+b.id+"/state/crm").get()).data().payload,{clients:[{id:"preserved"}]});}
  const events=await db.collection("support_access_events").where("businessId","==","qa-auto-due").get();assert.equal(events.size,1);
 }finally{await cfg.set(cs.data());if(ps.exists)await policy.set(ps.data());else await policy.delete();await catalog.set(ls.data());}
});

test("company login and referral open the public presentation without sharing a business session",{timeout:120000},async()=>{
 const {page,context}=await openPage(390,844);
 const pathOf=url=>{const u=new URL(url);assert.equal(u.origin,qa.url);return u.pathname+u.search;};
 const registration='dialog.cloud-support-dialog[open]';
 try{
  await ready(page,"/apps/business/home");await page.waitForSelector("#loginView [data-register-company]",{visible:true});
  const [signup,landing]=await page.evaluate(()=>[document.querySelector("[data-register-company]").href,document.querySelector("[data-public-presentation]").href]);
  assert.equal(pathOf(signup),"/?presentacion=1&registro=1");assert.equal(pathOf(landing),"/?presentacion=1");
  await ready(page,pathOf(signup));await page.waitForSelector("#sambrixPortal",{visible:true});await page.waitForSelector(registration+" input",{visible:true});
  assert.equal(await page.evaluate(()=>window.SambrixAppScope),"public");
  assert.ok((await page.$eval(registration,e=>e.textContent)).includes("Código de invitación"));
  await clickText(page,registration+" button","Cerrar");
  await page.click("#portalStartBtn");await page.waitForFunction(()=>location.pathname==="/apps/business/home");await page.waitForSelector("#loginView",{visible:true});
  await page.waitForFunction(()=>window.SaaSAuthAdmin&&window.SaaSCloudProduction&&window.FirebaseBridge);
  await page.type("#loginUser",seed.users.owner.email);await page.type("#loginPin",seed.users.owner.password);await page.click("#loginBtn");assert.equal((await state(page,"owner",BUSINESS)).uid,seed.users.owner.uid);
  await page.waitForSelector("[data-recommend-sambrix]",{visible:true});
  await clickWhenTenantReady(page,"[data-recommend-sambrix]",BUSINESS);await page.waitForSelector("#sambrixRecommendDialog input[readonly]",{visible:true});
  const shared=await page.$eval("#sambrixRecommendDialog input",e=>e.value);assert.equal(pathOf(shared),"/?presentacion=1");assert.ok(!shared.includes(BUSINESS)&&!shared.includes("_vercel_share"));
  await clickText(page,"#sambrixRecommendDialog button","Cerrar");
  await ready(page,pathOf(shared));await page.waitForSelector("#sambrixPortal",{visible:true});
  assert.equal(await page.evaluate(()=>window.SambrixAppScope),"public");assert.equal(await page.evaluate(()=>!!FirebaseBridge.user),false);
  assert.equal(await page.evaluate(()=>document.getElementById("adminApp").classList.contains("hidden")),true);
  await page.click("#portalStartBtn");await page.waitForFunction(()=>location.pathname==="/apps/business/home");assert.equal((await state(page,"owner",BUSINESS)).uid,seed.users.owner.uid);
  console.log("QA referrals: public presentation isolated from the company session, registration invitation, recommendation link and return to business verified.");
 }finally{await context.close();}
});

test("commercial invitation: admin issues, guest submits, admin approves and prepares onboarding without creating a company",{timeout:120000},async()=>{
 const admin=await openPage(),guest=await openPage(390,844),db=seed.db;
 const dialog="dialog.cloud-support-dialog[open]",root="#commercialIntakeRoot";
 const beforeCompanies=(await db.collection("businesses").get()).size,beforePayments=(await db.collection("commercial_payments").get()).size;
 const accept=async d=>{if(d.type()==="confirm")await d.accept();else await d.dismiss();};
 try{
  await ready(admin.page,"/apps/admin/home");await admin.page.waitForSelector("#loginView",{visible:true});await admin.page.type("#loginUser",seed.users.superadmin.email);await admin.page.type("#loginPin",seed.users.superadmin.password);await admin.page.click("#loginBtn");await state(admin.page,"superadmin","");
  await admin.page.evaluate(()=>App.go("saasOnboarding"));
  await admin.page.waitForSelector(root,{visible:true,timeout:20000});
  admin.page.on("dialog",accept);
  try{await clickText(admin.page,root+" button","Crear invitación comercial");await admin.page.waitForSelector(dialog+" input[readonly]",{visible:true,timeout:30000});}finally{admin.page.off("dialog",accept);}
  const url=await admin.page.$eval(dialog+" input[readonly]",e=>e.value),id=new URL(url).searchParams.get("solicitud");
  assert.match(id,/^[a-f0-9]{32}$/);assert.equal(new URL(url).pathname,"/");assert.equal(new URL(url).searchParams.get("presentacion"),"1");
  const inv=(await db.doc("commercial_invites/"+id).get()).data();assert.equal(inv.enabled,true);assert.ok(inv.plans["plan-pro"]);assert.ok(inv.expiresAt.toMillis()>Date.now());
  await clickText(admin.page,dialog+" button","Cerrar");
  await ready(guest.page,new URL(url).pathname+new URL(url).search);await guest.page.waitForSelector("#sambrixPortal",{visible:true});assert.equal(await guest.page.evaluate(()=>window.SambrixAppScope),"public");
  try{await guest.page.waitForSelector(dialog+" form",{visible:true,timeout:30000});}catch(e){const info=await guest.page.evaluate(()=>({url:location.href,dialog:Array.from(document.querySelectorAll("dialog")).filter(d=>d.open).map(d=>d.textContent.slice(0,300)),button:!!document.getElementById("portalApplyBtn"),role:window.SaaS?.session?.role}));throw Error("Invitación no abrió el formulario: "+JSON.stringify(info),{cause:e});}
  await guest.page.type(dialog+' input[autocomplete="organization"]',"Empresa Comercial QA");
  await guest.page.type(dialog+' input[autocomplete="name"]',"Propietario QA");
  await guest.page.type(dialog+' input[type="email"]',"prospecto@sambrix-qa.example");
  await guest.page.type(dialog+' input[type="tel"]',"5552223333");
  await guest.page.evaluate(sel=>{const selects=document.querySelectorAll(sel+" select");selects[0].value="Barbería";selects[1].value="plan-pro";document.querySelector(sel+' input[type="checkbox"]').click();},dialog);
  await clickText(guest.page,dialog+" button","Enviar solicitud");
  await guest.page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes("Solicitud recibida."),{timeout:30000},dialog);
  const application=db.doc("commercial_applications/"+id);
  assert.equal((await application.get()).data().status,"Pendiente");
  await clickText(admin.page,root+" button","Actualizar");
  await admin.page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes("Empresa Comercial QA"),{timeout:30000},root);
  await clickText(admin.page,root+" button","Revisar solicitud");
  await admin.page.waitForSelector(dialog+" select",{visible:true});await admin.page.select(dialog+" select","Aprobada");
  await clickText(admin.page,dialog+" button","Guardar");
  await admin.page.waitForFunction(sel=>!document.querySelector("dialog.cloud-support-dialog[open]")&&document.querySelector(sel)?.textContent.includes("Preparar alta"),{timeout:30000},root);
  assert.equal((await application.get()).data().status,"Aprobada");
  await clickText(admin.page,root+" button","Preparar alta");
  await admin.page.waitForFunction(()=>document.querySelector("#obBusinessName")?.value==="Empresa Comercial QA",{timeout:30000});
  assert.equal(await admin.page.$eval("#obOwnerEmail",e=>e.value),"prospecto@sambrix-qa.example");
  assert.equal((await db.collection("businesses").get()).size,beforeCompanies);
  assert.equal((await db.collection("commercial_payments").get()).size,beforePayments);
  console.log("QA comercial: invitación, solicitud privada, aprobación y alta preparada sin crear empresa ni cobrar.");
 }finally{await admin.context.close();await guest.context.close();}
});

test.after(async()=>{await browser.close();await qa.close();await seed.close();assert.deepEqual(external,[],"No se permite conexión fuera de loopback");assert.deepEqual(failures,[],"Errores JS de la interfaz");});
