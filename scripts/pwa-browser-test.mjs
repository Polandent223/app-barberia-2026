import http from "node:http";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
const entry=await readFile(fileURLToPath(new URL("../index.html",import.meta.url)),"utf8");
const routeScript=entry.match(/<script id="sambrix-install-routing">[\s\S]*?<\/script>/)?.[0];assert.ok(routeScript);
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,"http://localhost"),p=u.pathname;
 if(p==="/index.html"||p==="/"||/^\/apps\/((?:admin|business)(?:\/home)?\/?|(?:owner|client)\/[A-Za-z0-9_-]+(?:\/home)?\/?)$/.test(p)){res.writeHead(200,{"content-type":"text/html","Set-Cookie":"sambrix_qa_auth=1; Path=/; SameSite=Lax"});res.end('<!doctype html><html lang="es"><head><meta name="theme-color" content="#142d40">'+routeScript+'<script type="module" src="/js/saas/pwa-install.js"></script></head><body><div class="portal-header-actions"></div><div class="top-actions"></div><main id="client"></main></body></html>');return;}
 if(!/^\/(?:sambrix-sw\.js|js\/saas\/pwa-install\.js|pwa\/[\w.-]+)$/.test(p)){res.writeHead(404);res.end();return;}
 if(["/pwa/business.webmanifest","/pwa/companies.webmanifest"].includes(p)&&!req.headers.cookie?.includes("sambrix_qa_auth=1")){res.writeHead(403);res.end();return;}
 try{const data=await readFile(fileURLToPath(new URL(".."+p,import.meta.url)));res.writeHead(200,{"content-type":p.endsWith(".js")?"text/javascript":p.endsWith(".webmanifest")?"application/manifest+json":p.endsWith(".png")?"image/png":"image/svg+xml"});res.end(data);}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
 browser=await puppeteer.launch({headless:true,args:["--no-sandbox","--disable-setuid-sandbox"]});
 const context=await browser.createBrowserContext(),page=await context.newPage();
 await context.overridePermissions(origin,["notifications"]);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const click=async label=>{await page.waitForFunction(t=>Array.from(document.querySelectorAll("button")).some(b=>b.textContent.trim()===t),{},label);await page.evaluate(t=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===t).click(),label);};
 await page.goto(origin+"/index.html");
 await page.waitForFunction(()=>navigator.serviceWorker.controller&&window.SambrixPWA);
 assert.equal(await page.$('link[rel="manifest"]'),null);
 await click("Instalar app");await page.waitForFunction(()=>location.pathname==="/apps/business/home");
 await page.waitForFunction(()=>navigator.serviceWorker.controller&&window.SambrixPWA&&document.querySelector('link[rel="manifest"]'));
 let manifest=await page.evaluate(async()=>await(await fetch(document.querySelector('link[rel="manifest"]').href)).json());assert.equal(manifest.name,"SAMBRIX Empresas");
 assert.equal(new URL(manifest.scope,origin+"/pwa/companies.webmanifest").pathname,"/apps/business/");const companiesManifest=manifest;
 await click("Instalar app");await page.waitForFunction(()=>document.querySelector(".sambrix-pwa-dialog [role=status]").textContent.includes("Inicia sesión"));
 await click("Cerrar");
 await page.evaluate(()=>{window.FirebaseBridge={user:{uid:"qa-owner"}};window.SaaS={session:{role:"owner",businessId:"qa-one",user:{uid:"qa-owner"}}};});
 assert.equal(await page.$eval('link[rel="manifest"]',l=>l.crossOrigin),"use-credentials");
 const cdp=await page.target().createCDPSession();const browserManifest=await cdp.send("Page.getAppManifest");assert.equal(JSON.parse(browserManifest.data).name,"SAMBRIX Empresas");await cdp.detach();
 await click("Instalar app");await click("Activar avisos del dispositivo");
 await page.waitForFunction(()=>localStorage.getItem("sambrix-device-alerts-v1:company:qa-one")==="1");
 await click("Probar notificación");await page.waitForFunction(()=>document.querySelector(".sambrix-pwa-dialog [role=status]").textContent.includes("Prueba enviada"));
 await click("Desactivar avisos de esta app");await page.waitForFunction(()=>localStorage.getItem("sambrix-device-alerts-v1:company:qa-one")==="0");
 await page.goto(origin+"/apps/admin/home");await page.waitForFunction(()=>navigator.serviceWorker.controller&&window.SambrixPWA&&document.querySelector('link[rel="manifest"]'));
 const adminManifest=await page.evaluate(async()=>await(await fetch(document.querySelector('link[rel="manifest"]').href)).json());assert.equal(adminManifest.name,"SAMBRIX Admin");assert.equal(new URL(adminManifest.scope,origin+"/pwa/business.webmanifest").pathname,"/apps/admin/");assert.notEqual(adminManifest.id,companiesManifest.id);assert.notEqual(adminManifest.icons[1].src,companiesManifest.icons[1].src);assert.equal(adminManifest.short_name,"S Admin");assert.equal(companiesManifest.short_name,"S Empresas");const img=await page.evaluate(async src=>{const r=await fetch(new URL(src,document.querySelector('link[rel="manifest"]').href));return {type:r.headers.get("content-type"),size:(await r.blob()).size};},adminManifest.icons[1].src);assert.equal(img.type,"image/png");assert.ok(img.size>300);
 await page.evaluate(()=>{window.FirebaseBridge={user:{uid:"qa-admin"}};window.SaaS={session:{role:"superadmin",user:{uid:"qa-admin"}}};});await click("Instalar app");await click("Activar avisos del dispositivo");await page.waitForFunction(()=>localStorage.getItem("sambrix-device-alerts-v1:business")==="1");
 const ids=[];
 for(const name of ["qa-one","qa-two"]){
  await page.goto(origin+"/index.html?cliente=app&business="+name);
  assert.equal(new URL(page.url()).pathname,"/apps/client/"+name+"/home");
  await page.waitForFunction(()=>navigator.serviceWorker.controller&&window.SambrixPWA);
  await page.evaluate(async id=>{window.SambrixPWA.mount(document.getElementById("client"));await window.SambrixPWA.setClientBrand({id,status:"Activo",name:"Empresa "+id,branding:{primary:"#123456"}});},name);
  await page.waitForFunction(()=>document.querySelector('link[rel="manifest"]')?.href.includes("client.webmanifest"));
  assert.equal(await page.$eval('link[rel="manifest"]',l=>l.crossOrigin),"use-credentials");
  const out=await page.evaluate(async()=>{const m=await(await fetch(document.querySelector('link[rel="manifest"]').href)).json(),r=await fetch(m.icons[0].src);return {m,icon:r.headers.get("content-type"),size:(await r.blob()).size};});
  assert.equal(out.m.name,"Empresa "+name);assert.equal(out.m.scope,origin+"/apps/client/"+name+"/");assert.ok(out.m.start_url.startsWith(out.m.scope));assert.ok(out.m.start_url.includes("business="+name));assert.equal(out.icon,"image/png");assert.ok(out.size>300);ids.push(out.m.id);
 }
 assert.notEqual(ids[0],ids[1]);
 const ownerIds=[];
 for(const id of ["qa-one","qa-two"]){
  await page.goto(origin+"/apps/owner/"+id+"/home");
  assert.equal(new URL(page.url()).searchParams.get("business"),id);
  await page.waitForFunction(()=>navigator.serviceWorker.controller&&window.SambrixPWA);
  assert.equal(await page.$('link[rel="manifest"]'),null);
  await page.evaluate(id=>{
   window.FirebaseBridge={user:{uid:"qa-owner"}};
   window.SaaS={session:{role:"owner",user:{uid:"qa-owner"},businessId:id},getContext:()=>({businessId:id}),currentBusiness:()=>({id,name:"Empresa "+id,status:"Activo"}),isSuperAdmin:()=>false};
   window.SaaSCloudProduction={isTenantReady:()=>true};
   window.App={db:{meta:{businessId:id},business:{clientApp:{brandName:"Empresa "+id,primary:"#123456"}}}};
  },id);
  await page.waitForFunction(()=>document.querySelector('link[rel="manifest"]')?.href.includes("owner.webmanifest"));
  const out=await page.evaluate(async()=>{const m=await(await fetch(document.querySelector('link[rel="manifest"]').href)).json();const r=await fetch(m.icons[0].src);return {m,icon:r.headers.get("content-type"),size:(await r.blob()).size};});
  assert.equal(out.m.name,"Empresa "+id+" · Gestión");assert.equal(out.m.scope,origin+"/apps/owner/"+id+"/");assert.ok(out.m.start_url.startsWith(out.m.scope));assert.ok(out.m.start_url.includes("empresa=app"));assert.equal(out.icon,"image/png");assert.ok(out.size>300);ownerIds.push(out.m.id);
  await click("Instalar app");await click("Activar avisos del dispositivo");await page.waitForFunction(id=>localStorage.getItem("sambrix-device-alerts-v1:owner:"+id)==="1",{},id);
  await click("Probar notificación");await page.waitForFunction(()=>document.querySelector(".sambrix-pwa-dialog [role=status]").textContent.includes("Prueba enviada"));
  await page.evaluate(()=>{window.SaaS.session.businessId="other";});
  await page.waitForFunction(()=>!document.querySelector('link[rel="manifest"]'));
 }
 assert.notEqual(ownerIds[0],ownerIds[1]);assert.ok(ownerIds.every(id=>!ids.includes(id)));assert.deepEqual(errors,[]);
 console.log("PWA QA: instalación Business / clientes separados, iconos PNG, permiso, notificación local y desactivación aprobados.");
}finally{await browser?.close();await new Promise(r=>server.close(r));}
