SaaS.session=SaaS.session||{role:"guest",user:null,businessId:"",branchId:""};

SaaS.ROLE_PAGES={
  superadmin:["*"],
  owner:["inicio","citas","clientes","barberos","caja","inventario","servicios","recibos","reportes","clienteConfig","personal","asistencia","horariosPersonal","rendimientoPersonal","historialPersonal","ausenciasPersonal","nominaPersonal","reservas","bookingInbox","branches","configuracion","notificationsHub"],
  admin:["inicio","citas","clientes","barberos","caja","inventario","servicios","recibos","reportes","clienteConfig","personal","asistencia","horariosPersonal","rendimientoPersonal","historialPersonal","ausenciasPersonal","nominaPersonal","reservas","bookingInbox","branches","notificationsHub"],
  manager:["inicio","citas","clientes","barberos","caja","inventario","servicios","recibos","reportes","reservas","bookingInbox","personal","asistencia","notificationsHub"],
  reception:["inicio","citas","clientes","barberos","caja","recibos","reservas","bookingInbox","notificationsHub"],
  cashier:["inicio","caja","clientes","recibos","inventario"],
  barber:["inicio","citas","clientes","reservas","asistencia"],
  client:[]
};

SaaS.normalizeRole=function(role){role=String(role||"").trim().toLowerCase();const map={"dueño":"owner","dueno":"owner","owner":"owner","administrador":"admin","admin":"admin","gerente":"manager","manager":"manager","cajero":"cashier","cashier":"cashier","barbero":"barber","profesional":"barber","empleado":"barber","barber":"barber","recepción":"reception","recepcion":"reception","recepcionista":"reception","reception":"reception","superadmin":"superadmin","super_admin":"superadmin"};return map[role]||role||"guest"};

// Permisos de escritura por dominio. Deben mantenerse alineados con saas-cloud.js y Firestore.
SaaS.DOMAIN_WRITE_ROLES={
  config:new Set(["superadmin","owner","admin","manager"]),
  crm:new Set(["superadmin","owner","admin","manager","reception","cashier"]),
  schedule:new Set(["superadmin","owner","admin","manager","reception","barber"]),
  finance:new Set(["superadmin","owner","admin","manager","reception","cashier"]),
  inventory:new Set(["superadmin","owner","admin","manager","cashier"]),
  staff:new Set(["superadmin","owner","admin","manager"]),
  attendance:new Set(["superadmin","owner","admin","manager","barber"]),
  history:new Set(["superadmin","owner","admin","manager"])
};
SaaS.canWriteDomain=function(domain){const role=SaaS.normalizeRole(SaaS.session?.role);return !!SaaS.DOMAIN_WRITE_ROLES[String(domain||"").toLowerCase()]?.has(role)};
SaaS.requireDomainWrite=function(domain,message){if(SaaS.canWriteDomain(domain))return true;window.App?.toast?.(message||"No tienes permiso para realizar esta operación");return false};

SaaS.resolveFirebaseSession=async function(){const user=window.FirebaseBridge?.user;if(!user){SaaS.session={role:"guest",user:null,businessId:"",branchId:""};return SaaS.session}try{const access=await window.SaaSAuthAdmin?.refreshAccess?.();if(access?.superAdmin){SaaS.session={role:"superadmin",user,businessId:"",branchId:""};return SaaS.session}const resolved=await window.SaaSAuthAdmin?.resolveMyBusiness?.();if(resolved?.membership&&resolved?.business){const m=resolved.membership,b=resolved.business;if(!SaaS.db.businesses.some(x=>x.id===b.id)){SaaS.db.businesses.push(b);SaaS.save?.()}SaaS.session={role:SaaS.normalizeRole(m.role),user,businessId:b.id,branchId:b?.branches?.[0]?.id||""};if(SaaS.getContext()?.businessId!==b.id||SaaS.getContext()?.support||window.App?.db?.meta?.businessId!==b.id)SaaS.switchTenant?.(b.id,{branchId:SaaS.session.branchId,support:false});return SaaS.session}const memberships=await window.SaaSAuthAdmin?.myBusinessMemberships?.()||[];if(memberships.length){const m=memberships[0],b=SaaS.db.businesses.find(x=>x.id===m.businessId);if(b){SaaS.session={role:SaaS.normalizeRole(m.role),user,businessId:m.businessId,branchId:b?.branches?.[0]?.id||""};if(SaaS.getContext()?.businessId!==m.businessId||SaaS.getContext()?.support||window.App?.db?.meta?.businessId!==m.businessId)SaaS.switchTenant?.(m.businessId,{branchId:SaaS.session.branchId,support:false});return SaaS.session}}}catch(e){console.warn("[SAMBRIX session]",e)}SaaS.session={role:"guest",user,businessId:"",branchId:""};return SaaS.session};
SaaS.pageAllowed=function(page){const role=SaaS.session?.role||"guest",pages=SaaS.ROLE_PAGES[role]||[];return pages.includes("*")||pages.includes(page)};
SaaS.defaultPageForRole=function(role){if(role==="superadmin")return "superadmin";if(["owner","admin","manager"].includes(role))return "inicio";if(role==="reception")return "citas";if(role==="cashier")return "caja";if(role==="barber")return "citas";return "inicio"};
SaaS.installPermissionBridge=function(){const A=window.App;if(!A||A.__sambrixPermissionBridge)return;const legacyAllowed=A.allowed?.bind(A);A.allowed=function(page){const role=SaaS.session?.role||"guest";if(role!=="guest")return SaaS.pageAllowed(page);return legacyAllowed?legacyAllowed(page):false};A.__sambrixPermissionBridge=true};
SaaS.installSuperAdminRouteGuard=function(){const A=window.App;if(!A||A.__sambrixSuperAdminRouteGuard)return;const baseGo=A.go?.bind(A);if(!baseGo)return;A.go=function(page){const role=SaaS.session?.role||"guest";if(role==="superadmin"&&["inicio","citas","clientes","barberos","caja","inventario","servicios","usuarios","recibos","autorizaciones","reportes","auditoria","configuracion"].includes(page))page="superadmin";return baseGo(page)};A.__sambrixSuperAdminRouteGuard=true};
SaaS.applyRoleUI=function(){const role=SaaS.session?.role||"guest";document.body.dataset.sambrixRole=role;document.querySelectorAll(".bottom-nav button[data-page]").forEach(btn=>{const page=btn.dataset.page;let show=SaaS.pageAllowed(page);if(role==="superadmin")show=show&&btn.classList.contains("nav-saas");btn.style.display=show?"flex":"none"});const label=document.getElementById("sambrixRoleLabel");if(label)label.textContent=SaaS.roleLabel(role);const tenant=document.getElementById("sambrixTenantLabel");if(tenant)tenant.textContent=role==="superadmin"?"PLATAFORMA SAMBRIX":(SaaS.getCurrentBusiness()?.name||"SIN NEGOCIO")};
SaaS.routeSession=function(){const role=SaaS.session?.role||"guest";if(role==="guest"){SaaS.portal?.show?.();return}SaaS.installPermissionBridge?.();SaaS.installSuperAdminRouteGuard?.();SaaS.portal?.hide?.();document.getElementById("loginView")?.classList.add("hidden");document.getElementById("clientApp")?.classList.add("hidden");document.getElementById("adminApp")?.classList.remove("hidden");SaaS.applyRoleUI();const target=SaaS.defaultPageForRole(role);window.App?.go?.(target);if(role==="superadmin"){document.querySelectorAll(".page").forEach(x=>x.classList.toggle("active",x.id==="superadmin"));document.querySelectorAll(".bottom-nav button").forEach(x=>x.classList.toggle("active",x.dataset.page==="superadmin"));SaaS.renderSuperAdminZeroState?.()}};
SaaS.secureNavigation=function(){SaaS.installPermissionBridge?.();SaaS.installSuperAdminRouteGuard?.();const A=window.App;if(!A||A.__sambrixRoleGuard)return;const old=A.go?.bind(A);if(!old)return;A.go=function(page){if(!SaaS.pageAllowed(page)){document.getElementById("accessDeniedMessage")&&(document.getElementById("accessDeniedMessage").textContent=`El rol ${SaaS.session?.role||"actual"} no tiene acceso a ${page}.`);return old("accessDenied")}return old(page)};A.__sambrixRoleGuard=true};
SaaS.signOutToPortal=async function(){window.SaaSCloudProduction?.resetCloudSession?.();try{if(window.FirebaseBridge?.logoutUser)await window.FirebaseBridge.logoutUser()}catch(e){console.warn("[SAMBRIX logout]",e)}if(window.FirebaseBridge){window.FirebaseBridge.user=null;window.FirebaseBridge.connected=false}SaaS.session={role:"guest",user:null,businessId:"",branchId:""};SaaS.requestedLoginMode="";document.body.dataset.loginMode="";SaaS.bookingInboxUnsub?.();SaaS.bookingInboxUnsub=null;SaaS.bookingChangeUnsub?.();SaaS.bookingChangeUnsub=null;SaaS.bookingInbox=[];SaaS.bookingChangeInbox=[];document.getElementById("adminApp")?.classList.add("hidden");document.getElementById("loginView")?.classList.add("hidden");SaaS.portal?.show?.()};
SaaS.waitForAuthenticatedSession=function(){
 let lastUid="",busy=false,nextRetry=0;
 setInterval(async()=>{
  if(busy)return;
  const uid=window.FirebaseBridge?.user?.uid||"",button=document.getElementById("loginBtn");
  // Manual login owns session resolution; never clear inputs or change roles mid-submit.
  if(button?.disabled&&!button.dataset.sambrixOwnerLocked)return;
  if(!uid){
   if(!lastUid)return;
   lastUid="";nextRetry=0;
   // Explicit signOutToPortal already reset the screen. Do not clear a newly typed login.
   if(SaaS.session?.role==="guest"&&document.getElementById("adminApp")?.classList.contains("hidden"))return;
   window.SaaSCloudProduction?.resetCloudSession?.();SaaS.bookingInboxUnsub?.();SaaS.bookingInboxUnsub=null;SaaS.bookingChangeUnsub?.();SaaS.bookingChangeUnsub=null;SaaS.bookingInbox=[];SaaS.bookingChangeInbox=[];SaaS.session={role:"guest",user:null,businessId:"",branchId:""};document.getElementById("adminApp")?.classList.add("hidden");SaaS.portal?.show?.();return;
  }
  if(uid!==lastUid){lastUid=uid;nextRetry=0;}
  const current=SaaS.session,visible=!document.getElementById("adminApp")?.classList.contains("hidden");
  if(current?.user?.uid===uid&&current.role!=="guest"&&(visible||document.getElementById("sambrixOwnerAccountMismatch")))return;
  if(Date.now()<nextRetry||!window.SaaSAuthAdmin||!window.SaaSCloudProduction)return;
  busy=true;nextRetry=Date.now()+2500;
  try{await SaaS.resolveFirebaseSession();if(uid===window.FirebaseBridge?.user?.uid&&SaaS.session?.role!=="guest")SaaS.routeSession();}catch(e){console.warn("[SAMBRIX session recovery]",e);}finally{busy=false;}
 },700);
};
