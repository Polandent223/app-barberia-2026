import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {readFileSync,existsSync} from "node:fs";
import {cents,addMonths,renewalDate,paymentAmount,commercialState} from "../js/saas/commercial-core.js";
import {available,slots,dayValid} from "../js/saas/client-booking-core.js";
import {buildCorrection,correctionSummary,refundTotal} from "../js/saas/financial-corrections-core.js";
import {buildShopSale,buildShopReturn} from "../functions/shop-core.js";
import {buildInventoryOperation} from "../js/saas/inventory-core.js";
import {protectHistory} from "../js/saas/protected-history.js";
import {changedParts,assertUnchanged} from "../js/saas/sync-conflict.js";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("exact monetary arithmetic and leap years",()=>{assert.equal(cents("19.99"),1999);assert.equal(paymentAmount("19.99",3),5997);assert.throws(()=>cents("1.001"));assert.equal(addMonths("2028-01-31",1),"2028-02-29");});
test("renewal does not remove suspension",()=>{assert.equal(renewalDate("2026-12-15","2026-11-25",1),"2027-01-15");assert.equal(commercialState({accessSuspended:true,nextPayment:"2027-01-15"},"2026-11-25"),"Bloqueada");});
const now={date:"2026-11-25",time:"09:00"};
const agenda={businessHours:{open:"09:00",close:"19:00"},services:[{id:"s",duration:60}],barbers:[{id:"b",schedule:[{day:3,active:true,start:"10:00",end:"17:00"}]}],busy:[{barberId:"b",date:now.date,time:"12:00",duration:60,status:"Confirmada"}]};
test("booking rejects past dates, overlap, invalid days and outside shifts",()=>{assert.equal(dayValid("2026-02-30"),false);for(const [d,t] of [["2026-11-24","10:00"],[now.date,"11:30"],[now.date,"09:30"],[now.date,"16:30"],["2026-11-26","10:00"]])assert.equal(available(agenda,"s","b",d,t,now),false);assert(slots(agenda,"s","b",now.date,now).includes("13:00"));});
const previous={cash:[{id:"a",amount:10,type:"Ingreso"}],sales:[{id:"b",total:10}]};
test("financial history cannot be edited, deleted or duplicated",()=>{for(const cash of [[],[{...previous.cash[0],amount:1}],[...previous.cash,previous.cash[0]],[...previous.cash,{id:"c",amount:-1,type:"Ingreso"}]])assert.throws(()=>protectHistory("finance",previous,{cash,sales:previous.sales},"a"));assert.equal(protectHistory("finance",previous,{cash:[...previous.cash,{id:"c",amount:5,type:"Ingreso"}],sales:previous.sales},"a").cash.length,2);});
test("stock movement history remains intact",()=>assert.throws(()=>protectHistory("inventory",{stockMoves:[{id:"m",qty:2}]},{stockMoves:[]},"a")));
test("concurrent changes in the same module conflict",()=>{const base={schedule:{appointments:[]},finance:{cash:[]}},next={...base,schedule:{appointments:[{id:"a"}]}};const entries=changedParts(next,base,base);assert.equal(entries.length,1);assert.throws(()=>assertUnchanged(entries,{schedule:{appointments:[{id:"b"}]}}));assert.doesNotThrow(()=>assertUnchanged(entries,{schedule:base.schedule}));});
test("HTML references existing local assets",()=>{const html=read("index.html");for(const m of html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)(?:\?[^"]*)?"/g))assert(existsSync(new URL("../"+m[1],import.meta.url)),m[1]);});
test("cloud bridge imports its exposed commit function",()=>{const main=read("js/saas/saas-cloud-main.js");assert.match(main.split("\n")[0],/waitForTenantCommit/);assert.match(read("js/saas/saas-cloud.js"),/export function waitForTenantCommit/);});
test("single Firestore service and audit collection match",()=>{const rules=read("firestore.rules");assert.equal(rules.split("service cloud.firestore").length,2);assert.equal(rules.split("match /commercial_payments/{paymentId}").length,2);assert.match(rules,/match \/state_events\/\{eventId\}/);assert.match(read("js/saas/saas-cloud.js"),/"state_events"/);});

test("pending drafts are persisted before cloud writes and only removed after confirmation",()=>{const code=read("js/saas/saas-cloud.js");const upload=code.slice(code.indexOf("export function uploadCurrentTenant"));assert(upload.indexOf("persistDraft(job);")<upload.indexOf("await runTransaction"));assert.match(upload,/clearConfirmedDraft\(job\)/);assert.match(code,/fingerprint\(snaps\[i\]\.data\(\)\.payload\)===fingerprint\(p\)/);assert.match(read("js/saas/saas-cloud-main.js"),/overlay\.style\.display="none"/);});

test("correction preserves original sale and limits accumulated refunds",()=>{
 const finance={cash:[{id:"c",type:"Ingreso",amount:12,saleId:"s",currency:"$",method:"Efectivo"}],sales:[{id:"s",total:12}]};
 const opts={finance,businessId:"qa",sourceId:"c",kind:"REFUND",amount:5,reason:"Motivo comprobado",actor:"owner",correctionId:"a",date:"2026-11-26",previousCents:0};
 const first=buildCorrection(opts);assert.equal(first.cumulativeCents,500);assert.equal(finance.cash.length,1);
 finance.cash.push(first.cashEntry);assert.equal(correctionSummary(finance,"c").remaining,700);
 assert.throws(()=>buildCorrection({...opts,correctionId:"b",previousCents:500,amount:8}));
 assert.throws(()=>buildCorrection({...opts,correctionId:"b",previousCents:500,kind:"VOID",amount:1}));
 const second=buildCorrection({...opts,correctionId:"b",previousCents:500,kind:"VOID",amount:7});finance.cash.push(second.cashEntry);
 assert.equal(refundTotal(finance.cash),12);assert.equal(finance.sales[0].total,12);
});

test("stock operation preserves history, rejects overselling and requires zero before archive",()=>{
  let payload={products:[],stockMoves:[],shopOrders:[]};const opts={businessId:"qa",actor:"owner",productId:"p",reason:"Motivo comprobado",date:"2026-11-26"};
  const run=(kind,operationId,extra={})=>{const r=buildInventoryOperation({...opts,payload,kind,operationId,...extra});payload=r.payload;return r;};
  run("CREATE","a",{values:{name:"Producto",category:"Insumo",stock:99,min:1,cost:2,price:4}});assert.equal(payload.products[0].stock,0);
  run("ENTRY","b",{quantity:10});assert.throws(()=>run("EXIT","c",{quantity:11}));assert.throws(()=>run("ARCHIVE","d"));
  run("EXIT","e",{quantity:10});run("ARCHIVE","f");assert.equal(payload.products[0].archived,true);assert.equal(payload.stockMoves.length,2);
  assert.deepEqual(payload.stockMoves.map(m=>[m.stockBefore,m.stockAfter]),[[0,10],[10,0]]);
});

test("POS computes total from catalog and preserves original inventory on rejected sale",()=>{
 const inventory={products:[{id:"a",name:"A",stock:5,price:3.25},{id:"b",name:"B",stock:3,price:2}],stockMoves:[],shopOrders:[]},finance={sales:[],cash:[]};
 const opts={inventory,finance,config:{business:{currency:"$"}},businessId:"qa",actor:"owner",operationId:"sale",method:"Efectivo",date:"2026-11-26",time:"10:00"};
 assert.throws(()=>buildShopSale({...opts,items:[{id:"a",qty:6}]}));assert.throws(()=>buildShopSale({...opts,items:[{id:"a",qty:1,price:1}]}));assert.throws(()=>buildShopSale({...opts,items:[{id:"a",qty:1},{id:"a",qty:1}]}));
 const result=buildShopSale({...opts,items:[{id:"a",qty:2},{id:"b",qty:1}]});assert.equal(result.record.totalCents,850);assert.equal(result.finance.cash[0].amount,8.5);assert.equal(result.inventory.products[0].stock,3);assert.equal(inventory.products[0].stock,5);
});

test("physical return restores original quantities and preserves sale record",()=>{
 const inventory={products:[{id:"a",name:"A",stock:5,price:3.25},{id:"b",name:"B",stock:3,price:2}],stockMoves:[],shopOrders:[]},finance={sales:[],cash:[]};
 const opts={inventory,finance,config:{business:{currency:"$"}},businessId:"qa",actor:"owner",operationId:"sale",method:"Efectivo",date:"2026-11-26",time:"10:00"};
 const sold=buildShopSale({...opts,items:[{id:"a",qty:2},{id:"b",qty:1}]});
 const args={...opts,inventory:sold.inventory,finance:sold.finance,original:sold.record,operationId:"return",correctionId:"correction",reason:"Mercancía recibida y dinero devuelto"};
 const result=buildShopReturn(args);
 assert.equal(result.inventory.products[0].stock,5);assert.equal(result.inventory.products[1].stock,3);
 assert.deepEqual(result.finance.sales,sold.finance.sales);assert.equal(result.record.cash.amount,8.5);
 assert.equal(result.record.cash.type,"Egreso");assert.throws(()=>buildShopReturn({...args,previousCents:100}));
});

test("client identity never claims existing private history by phone alone",async()=>{
 const {inspectAccount,makeClient,verifyLink,projection,activationCode,safePublicIdentity}=await import("../js/saas/client-identity-core.js");
 const uid="qa-uid-123456789",p={clientId:"client_"+uid,name:"Cliente QA",phone:"+58 412 1234567",phoneNormalized:"584121234567",status:"Activo"};
 const manual={id:"manual",name:"Cliente anterior",phone:"+58 4121234567",points:30,visits:3,businessId:"one"};
 const clients=[manual],schedule={appointments:[{id:"old",clientId:"manual",status:"Finalizada",date:"2026-11-20",serviceId:"s"}]},config={services:[{id:"s",name:"Manicura"}]};
 assert.equal(inspectAccount(clients,uid,p).kind,"verify");
 assert.throws(()=>verifyLink(clients,uid,p,"manual","wrong","owner","now"));
 assert.equal(manual.firebaseUid,undefined);
 assert.equal(inspectAccount([],uid,p).kind,"new");
 const fresh=makeClient("one","branch",uid,p);assert.equal(fresh.clientLinkVerified,false);
 assert.equal(inspectAccount([fresh,manual],uid,p).kind,"conflict");
 verifyLink(clients,uid,p,"manual",activationCode(uid),"owner","now");
 assert.equal(manual.id,"manual");assert.equal(manual.points,30);
 assert.equal(projection(manual,uid,schedule,config).serviceHistory[0].service,"Manicura");
 assert.equal(projection({...manual,clientLinkVerified:false},uid,schedule,config).serviceHistory.length,0);
 assert.equal(projection({...manual,clientLinkVerified:false},uid,schedule,config).points,0);
 assert.equal(projection(manual,uid,schedule,config,false).serviceHistory.length,0);
 assert.equal(inspectAccount([],uid,{...p,linkedClientId:"manual"}).kind,"conflict");
 assert.equal(safePublicIdentity("<img src=x>","123456789"),false);
 assert.equal(safePublicIdentity("Camila Pérez","0412-1234567"),true);
});

test("client designer normalizes layouts and respects plan capabilities",async()=>{
 const {designOptions}=await import("../js/saas/client-design.js");
 const input={layout:"gallery",coverFit:"contain",buttonShape:"pill",promotionPosition:"top",showProfessionals:true,bookingLabel:"Reserva tu cita"};
 assert.deepEqual(designOptions(input),input);
 assert.deepEqual(designOptions(input,false),{layout:"classic",coverFit:"cover",buttonShape:"rounded",promotionPosition:"after",showProfessionals:false,bookingLabel:""});
 assert.equal(designOptions({layout:"invalid",bookingLabel:"x".repeat(100)}).bookingLabel.length,40);
 assert.equal(designOptions({layout:"invalid"}).layout,"classic");
});

test("commercial policy: due, grace boundary, manual block and real receipts",async()=>{const {billingPolicy,commercialState,eligibleForCollectionHold,monthlyLedger}=await import("../js/saas/commercial-core.js");const {canAutoSuspend,commercialDay}=await import("../functions/commercial-suspension.js");const p=billingPolicy({graceDays:3,firstAlertDays:30,priorityDays:7}),b={id:"qa",status:"Activo",nextPayment:"2026-11-24",commercialManaged:true,commercialAutoEligible:true};assert.equal(commercialState(b,"2026-11-27",p),"En gracia");assert.equal(commercialState(b,"2026-11-28",p),"Vencida");assert.equal(eligibleForCollectionHold({...b,accessSuspended:true},"2026-11-28",p),false);assert.equal(eligibleForCollectionHold(b,"2026-11-28",p),true);assert.equal(eligibleForCollectionHold({...b,nextPayment:""},"2026-11-28",p),false);assert.equal(canAutoSuspend({},p,b,"2026-11-28"),false);const flags={commercialAutomationEnabled:true},auto={...p,autoSuspend:true};assert.equal(canAutoSuspend(flags,auto,b,"2026-11-27"),false);assert.equal(canAutoSuspend(flags,auto,b,"2026-11-28"),true);assert.equal(canAutoSuspend(flags,auto,{...b,commercialAutoEligible:false},"2026-11-28"),false);assert.equal(canAutoSuspend(flags,auto,{...b,accessSuspended:true},"2026-11-28"),false);assert.equal(commercialDay(new Date("2026-11-28T02:00:00Z")),"2026-11-27");assert.deepEqual(monthlyLedger([{paidAt:"2026-11-27",currency:"USD",amountCents:3000,method:"Efectivo"},{paidAt:"2026-12-01",currency:"USD",amountCents:5000}],"2026-11"),{count:1,totalCents:3000,byMethod:{Efectivo:3000}});});

test("customer subscription projects only public billing data and normalizes legacy plan labels",async()=>{const {customerTerms,customerReceipt,receiptMessage,planName}=await import("../js/saas/subscription-core.js");assert.equal(planName({name:"BÃ¡sico"}),"Básico");const terms=customerTerms([{id:"a",name:"BÃ¡sico",price:19,internal:"private"},{id:"b",active:false}],{graceDays:3,firstAlertDays:30,priorityDays:7},{methods:["Transferencia","Fake"],instructions:"  Consultar  ",private:"hidden"});assert.deepEqual(terms,{plans:[{id:"a",name:"Básico",price:19}],policy:{graceDays:3,firstAlertDays:30,priorityDays:7},methods:["Transferencia"],instructions:"Consultar"});const p={businessId:"one",businessName:"QA",planId:"a",planName:"Básico",amountCents:1900,currency:"USD",months:1,paidAt:"2026-11-27",previousDue:"2026-12-01",nextDue:"2027-01-01",method:"Transferencia",reference:"PRIVATE-REF",note:"PRIVATE NOTE",createdBy:"private uid"};const copy=customerReceipt(p);assert.equal(copy.note,undefined);assert.equal(copy.createdBy,undefined);assert.equal(copy.reference,"PRIVATE-REF");const msg=receiptMessage({...p,id:"a".repeat(64)});assert.ok(!msg.includes("PRIVATE"));assert.ok(msg.includes("Básico"));});


test("automatic collections require explicit consent and never suspend ineligible accounts",async()=>{
 const {canAutoSuspend}=await import("../functions/commercial-suspension.js");
 const flags={commercialAutomationEnabled:true},policy={autoSuspend:true,graceDays:3};
 const account={status:"Activo",commercialManaged:true,commercialAutoEligible:true,nextPayment:"2026-11-24"};
 const day="2026-11-28";
 assert.equal(canAutoSuspend(flags,policy,account,day),true);
 for(const patch of [{commercialManaged:false},{commercialAutoEligible:false},{commercialHold:true},{accessSuspended:true},{status:"Inactivo"},{nextPayment:"2026-02-30"},{nextPayment:""}]){
  assert.equal(canAutoSuspend(flags,policy,{...account,...patch},day),false,JSON.stringify(patch));
 }
 for(const patch of [{autoSuspend:false},{graceDays:-1},{graceDays:31},{graceDays:1.5},{graceDays:"3"}]){
  assert.equal(canAutoSuspend(flags,{...policy,...patch},account,day),false,JSON.stringify(patch));
 }
 assert.equal(canAutoSuspend({commercialAutomationEnabled:false},policy,account,day),false);
 assert.equal(canAutoSuspend(flags,policy,account,"2026-11-27"),false);
 assert.equal(canAutoSuspend(flags,policy,account,"invalid"),false);
});

// Run the real notification module against isolated in-memory state.
test("appointment reminders follow business calendar, not UTC or device midnight",()=>{
  const saas={renderAll(){},notifications:[]};
  runInNewContext(read("js/saas/sambrix-notifications.js"),{SaaS:saas});
  const late=new Date("2026-12-27T02:03:00Z");
  assert.equal(saas.notificationTomorrow(late,"America/Sao_Paulo"),"2026-12-27");
  assert.equal(saas.notificationTomorrow(late,"America/Caracas"),"2026-12-27");
  assert.equal(saas.notificationTomorrow(late,"UTC"),"2026-12-28");
  assert.equal(saas.notificationTomorrow(new Date("2026-12-31T23:30:00Z"),"America/Sao_Paulo"),"2027-01-01");
  assert.equal(saas.notificationTitle({type:"appointment",key:"appt:biz:a:2026-12-28",title:"Cita mañana · 10:30"}),"Cita · 2026-12-28 · 10:30");
  assert.equal(saas.notificationTitle({type:"booking",key:"booking:b:1",title:"Nueva solicitud"}),"Nueva solicitud");
});
test("notification inbox and mark-all are restricted to the active business",()=>{
  const nodes=new Map(),document={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{value:"",textContent:"",innerHTML:""});return nodes.get(id);}};
  const n1={id:"1",businessId:"a",type:"appointment",title:"Cita",message:"<img src=x>",active:true,read:false},
        n2={id:"2",businessId:"b",type:"booking",title:"Private second business",active:true,read:false},
        n3={id:"3",businessId:"a",type:"appointment",title:"Inactive",active:false,read:false};
  const saas={session:{role:"owner",businessId:"a"},notifications:[n1,n2,n3],renderAll(){}};
  runInNewContext(read("js/saas/sambrix-notifications.js"),{SaaS:saas,document,localStorage:{setItem(){}}});
  saas.renderNotifications();
  assert.equal(nodes.get("notifUnreadCount").textContent,1);
  assert.equal(nodes.get("notifAppointmentCount").textContent,1);
  assert.match(nodes.get("notificationsList").innerHTML,/&lt;img src=x&gt;/);
  assert.doesNotMatch(nodes.get("notificationsList").innerHTML,/Private second business|Inactive/);
  saas.toggleNotificationRead("2");assert.equal(n2.read,false);
  saas.markAllNotificationsRead();assert.equal(n1.read,true);assert.equal(n2.read,false);
  saas.session={role:"owner",businessId:"b"};saas.renderNotifications();
  assert.match(nodes.get("notificationsList").innerHTML,/Private second business/);
  saas.session={role:"guest",businessId:""};saas.renderNotifications();assert.equal(nodes.get("notifUnreadCount").textContent,0);
});

test("reminders generate only for tomorrow's open appointments in the business calendar",()=>{
  const FixedDate=class extends Date{constructor(...args){super(...(args.length?args:["2026-12-27T02:03:00Z"]));}};
  const records=[],saas={session:{role:"owner",businessId:"a"},db:{businesses:[{id:"a",timezone:"America/Sao_Paulo"}]},getContext:()=>({businessId:"a"}),renderAll(){},loadTenantState:()=>({clients:[],products:[],appointments:[{id:"due",date:"2026-12-27",time:"10:30",status:"Confirmada"},{id:"later",date:"2026-12-28",status:"Confirmada"},{id:"done",date:"2026-12-27",status:"Finalizada"}]}),daysUntil:()=>null};
  runInNewContext(read("js/saas/sambrix-notifications.js"),{SaaS:saas,Date:FixedDate});
  saas.pushNotification=n=>records.push(n);saas.saveNotifications=()=>{};saas.renderNotifications=()=>{};
  saas.generateNotifications();
  assert.equal(records.length,1);assert.equal(records[0].entityId,"due");assert.equal(records[0].title,"Cita · 2026-12-27 · 10:30");
});

test("direct appointments belong only to a verified or app-created client and do not duplicate requests",async()=>{
 const {projection,directAppointmentsChanged,makeClient}=await import("../js/saas/client-identity-core.js");
 const uid="client-uid",p={clientId:"client_"+uid,name:"Cliente QA",phone:"5551234567",phoneNormalized:"5551234567",status:"Activo"};
 const client=makeClient("one","branch",uid,p);
 const item={id:"staff-created",clientId:client.id,businessId:"one",date:"2099-06-16",time:"11:30",status:"Confirmada",serviceId:"s",barberId:"p",note:"Internal note"};
 const config={services:[{id:"s",name:"Manicura",duration:75}],barbers:[{id:"p",name:"Profesional"}]};
 const schedule={appointments:[item,{...item,id:"public_request",publicRequestId:"request"},{...item,id:"different",clientId:"other"},{...item,id:"different-business",businessId:"two"},{...item,id:"bad-date",date:"n/a"}]};
 const direct=projection(client,uid,schedule,config,false).directAppointments;
 assert.deepEqual(direct,[{id:"staff-created",date:"2099-06-16",time:"11:30",status:"Confirmada",duration:75,service:"Manicura",professional:"Profesional"}]);
 assert.equal(projection({...client,firebaseUid:"other"},uid,schedule,config).directAppointments.length,0);
 const existing={...client,id:"legacy",source:"CRM",clientLinkVerified:false};
 const legacy={appointments:[{...item,clientId:existing.id}]};
 assert.equal(projection(existing,uid,legacy,config).directAppointments.length,0);
 assert.equal(projection({...existing,clientLinkVerified:true},uid,legacy,config).directAppointments.length,1);
 assert.equal(directAppointmentsChanged(direct,[{...direct[0],status:"Cancelada"}]),true);
 assert.equal(directAppointmentsChanged(undefined,direct),true);
 assert.equal(directAppointmentsChanged(direct,[]),true);
 assert.equal(directAppointmentsChanged(direct,[{...direct[0]}]),false);
});

test("client notices reflect current appointments, group active dates first, and remember reads per account",async()=>{
 const {appointmentRows,appointmentGroups,timeRange,pendingChange,accountNotices,markerKey,markNotices,readMarkers,unread}=await import("../js/saas/client-notices-core.js");
 const bookings=[{id:"b",date:"2027-01-02",time:"09:00",status:"Finalizada",serviceId:"s1"},{id:"p",date:"2027-01-03",time:"09:00",status:"Pendiente",serviceId:"s1"}];
 const direct=[{id:"a",date:"2027-01-01",time:"10:00",status:"Confirmada",service:"Manicura",professional:"Camila",duration:75}];
 const changes=[{id:"c",bookingRequestId:"b",status:"Pendiente"}];
 const data={services:[{id:"s1",name:"Manicura",duration:45}]};
 const rows=appointmentRows(bookings,direct,data),groups=appointmentGroups(rows,"2026-12-31");
 assert.equal(groups.upcoming[0].key,"direct:a");assert.equal(groups.history[0].key,"request:b");assert.equal(groups.pending[0].key,"request:p");assert.equal(pendingChange(groups.history[0],changes),false);
 assert.deepEqual(timeRange("10:00",75),{start:"10:00",end:"11:15",nextDay:false});
 assert.deepEqual(timeRange("23:45",30),{start:"23:45",end:"00:15",nextDay:true});
 assert.deepEqual(timeRange("09:00",0),{start:"09:00",end:"",nextDay:false});
 const notices=accountNotices(rows,changes);assert.equal(notices.length,2);
 const marker=markNotices({},notices);assert.equal(notices.filter(n=>unread(n,marker)).length,0);
 const changed=accountNotices(appointmentRows(bookings,[{...direct[0],date:"2027-01-04",time:"12:00"}],data),changes);
 assert.equal(changed.filter(n=>unread(n,marker)).length,1);
 assert.equal(changed.find(n=>n.key==="direct:a").date,"2027-01-04");
 const cancelled=accountNotices(appointmentRows(bookings,[{...direct[0],status:"Cancelada"}],data),changes);
 assert.equal(cancelled.find(n=>n.key==="direct:a").title,"Cita cancelada");
 const stored=new Map([[markerKey("style","yexi"),JSON.stringify(marker)]]);
 const storage={getItem:key=>stored.get(key)};
 assert.equal(notices.filter(n=>unread(n,readMarkers(storage,markerKey("style","yexi")))).length,0);
 assert.equal(notices.filter(n=>unread(n,readMarkers(storage,markerKey("other","yexi")))).length,2);
 assert.equal(notices.filter(n=>unread(n,readMarkers(storage,markerKey("style","other")))).length,2);
});

test("direct appointment requests keep the original schedule until business resolution",async()=>{
 const {appointmentRows,pendingChange,accountNotices}=await import("../js/saas/client-notices-core.js");
 const appointment={id:"manual",date:"2099-06-15",time:"10:00",status:"Confirmada",service:"Corte",professional:"Ana",duration:30};
 const row=appointmentRows([], [appointment], {})[0];
 const change={id:"change",directAppointmentId:"manual",type:"reschedule",oldDate:appointment.date,oldTime:appointment.time,newDate:"2099-06-16",newTime:"11:00",status:"Pendiente"};
 assert.equal(pendingChange(row,[change]),true);assert.equal(row.r.time,"10:00");
 assert.equal(pendingChange(row,[{...change,oldTime:"08:00"}]),false);
 const confirmation={...change,id:"confirm",type:"confirm",status:"Aprobada",newDate:"",newTime:""};
 assert.equal(pendingChange(row,[{...confirmation,status:"Pendiente"}]),false);
 assert.ok(accountNotices([row],[confirmation]).some(n=>n.title==="Asistencia confirmada"));
 assert.ok(accountNotices([row],[{...change,status:"Aprobada"}]).some(n=>n.title==="Reprogramación aprobada"&&n.time==="11:00"));
});
