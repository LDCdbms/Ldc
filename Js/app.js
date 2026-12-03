'use strict';
const INITIAL_ROLES = window.WORKER_ROLE_CATALOG || [];
const INITIAL_ADMIN_ROLES = window.DEFAULT_ADMIN_ROLE_TEMPLATES || [];
const INITIAL_DEPARTMENTS = ['Pupils / Children','Youth','Choir','Prayer','Ushering','Evangelism','Pastoral','Media','Welfare','Protocol','Administration','Security','Sanitation','Missions','Finance','Facilities','Other'];
const STORAGE_KEY='latterday_workers_admin_v2';
const AUTH_SESSION_KEY='latterday_workers_auth_session_v1';

// Persist the UI identity and Supabase Auth user ID; live session validity is checked on reload.
function saveAuthSession(user, portal, supabaseUserId=user.id){
  try{localStorage.setItem(AUTH_SESSION_KEY,JSON.stringify({userId:user.id,supabaseUserId,portal,email:user.email,signedInAt:new Date().toISOString(),lastActivityAt:Date.now()}));return true;}
  catch(error){console.warn('Could not persist the sign-in session:',error);return false;}
}
function clearAuthSession(){try{localStorage.removeItem(AUTH_SESSION_KEY);}catch(error){console.warn('Could not clear the sign-in session:',error);}}
const PERMISSIONS=[
 ['view_workers','View workers'],['manage_workers','Edit existing worker records'],['create_workers','Create new worker accounts (must be granted by Admin Owner 1)'],['approve_workers','Approve or suspend worker accounts'],['approve_profile_changes','Review and approve worker profile changes'],
 ['manage_roles','Add or edit worker roles and job descriptions'],['view_roles','View worker role descriptions'],
 ['manage_departments','Add, edit, or remove departments'],['view_departments','View departments'],
 ['view_salary','View private salary amounts'],['manage_salary','Set or change worker salaries'],
 ['manage_attendance','Record and manage attendance'],['view_reports','View and export reports'],['view_audit','View audit log'],['view_branches','View church branches'],['manage_branches','Add and edit church branches'],['view_announcements','View announcements'],['manage_announcements','Create and publish announcements'],['delete_workers','Move workers to deleted archive'],['manage_worker_status','Suspend, sack, reassign, and reactivate workers']
];
const $=s=>document.querySelector(s); const $$=s=>Array.from(document.querySelectorAll(s));
const safe=(v)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slug=(v)=>String(v).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
let db=loadDB(), current=null, activePage='overview', readRoleId=null;
db.branches=db.branches||[];db.announcements=db.announcements||[];db.deletedWorkers=db.deletedWorkers||[];db.announcementReads=db.announcementReads||{};db.profileChangeRequests=db.profileChangeRequests||[];INITIAL_ADMIN_ROLES.forEach(r=>{if(!db.adminRoles.some(x=>x.name===r.name))db.adminRoles.push({...r});});saveDB();
function applyGoOwnerIdentity(store){
    const owner = (store.users || []).find(u => u.isOwner);
    if (!owner) return;
    const previousUsername = String(owner.username || '').trim().toLowerCase();
    const previousEmail = String(owner.email || '').trim().toLowerCase();
    owner.loginAliases = [...new Set([...(owner.loginAliases || []), 'owner', 'owner@church.demo', previousUsername, previousEmail].filter(Boolean))];
    const usernameTaken = store.users.some(u => u.id !== owner.id && String(u.username || '').toLowerCase() === 'ldcgoadmin');
    const emailTaken = store.users.some(u => u.id !== owner.id && String(u.email || '').toLowerCase() === 'ldcdbms@gmail.com');
    if (!usernameTaken) owner.username = 'LDCGOADMIN';
    if (!emailTaken) owner.email = 'ldcdbms@gmail.com';
    owner.fullName = 'LDC G.O';
    owner.displayName = 'LDC G.O';
    owner.officeTitle = 'General Overseer';
    owner.isAdmin = true;
    owner.isOwner = true;
    owner.adminRole = 'Admin Owner 1';
    owner.permissions = ['*'];
    // Supabase Auth owns the credential; no password is stored in the local UI record.
}

function loadDB(){
 try{const old=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');if(old)return migrate(old);}catch(e){}
 const legacy=(()=>{try{return JSON.parse(localStorage.getItem('latterday_workers_demo_v1')||'null')}catch(e){return null}})();
 const d={roles:INITIAL_ROLES.map(r=>({...r})),departments:[...INITIAL_DEPARTMENTS],adminRoles:INITIAL_ADMIN_ROLES.map(r=>({...r})),users:[],audit:[],attendance:[],salaryHistory:[],branches:[],announcements:[],deletedWorkers:[],announcementReads:{},profileChangeRequests:[]};
 d.users.push({id:'owner-1',username:'LDCGOADMIN',email:'ldcdbms@gmail.com',phone:'',fullName:'LDC G.O',displayName:'LDC G.O',officeTitle:'General Overseer',role:'Admin Owner',department:'Administration',salary:null,isAdmin:true,isOwner:true,adminRole:'Admin Owner 1',permissions:['*'],status:'active',createdAt:new Date().toISOString(),roleAcknowledgedAt:null});
 if(legacy?.users){legacy.users.filter(x=>!x.isOwner).forEach((u,i)=>d.users.push({...u,id:u.id||`legacy-${i}-${Date.now()}`,status:u.status||'active',permissions:u.permissions||[],isAdmin:!!u.isAdmin,adminRole:u.adminRole||'',createdAt:u.createdAt||new Date().toISOString()}));}
 applyGoOwnerIdentity(d);
 saveDB(d);return d;
}
function migrate(d){
 d.roles=(d.roles||[]).map(r=>typeof r==='string'?{id:Date.now()+Math.random(),name:r,purpose:'Carries out the responsibilities assigned to this church role.',duties:['Follow the direction of the responsible ministry leader.','Carry out assigned responsibilities reliably and respectfully.','Protect confidential information and follow church policies.'],standards:'Demonstrates integrity, punctuality, confidentiality, and willingness to complete relevant training.'}:r);
 d.departments=d.departments||[...INITIAL_DEPARTMENTS];d.adminRoles=d.adminRoles||INITIAL_ADMIN_ROLES.map(r=>({...r}));d.audit=d.audit||[];d.attendance=d.attendance||[];d.salaryHistory=d.salaryHistory||[];d.branches=d.branches||[];d.announcements=d.announcements||[];d.deletedWorkers=d.deletedWorkers||[];d.announcementReads=d.announcementReads||{};d.profileChangeRequests=d.profileChangeRequests||[];
 d.users=d.users||[];let owner=d.users.find(u=>u.isOwner);if(!owner){owner={id:'owner-1',username:'LDCGOADMIN',email:'ldcdbms@gmail.com',phone:'',fullName:'LDC G.O',displayName:'LDC G.O',officeTitle:'General Overseer',role:'Admin Owner',department:'Administration',salary:null,isAdmin:true,isOwner:true,adminRole:'Admin Owner 1',permissions:['*'],status:'active',createdAt:new Date().toISOString()};d.users.unshift(owner);}else{owner.id=owner.id||'owner-1';owner.isOwner=true;owner.isAdmin=true;owner.permissions=['*'];owner.status='active';}
 d.users.forEach(u=>{u.id=u.id||`user-${Math.random().toString(36).slice(2)}`;u.status=u.status||'active';u.permissions=u.permissions||[];u.createdAt=u.createdAt||new Date().toISOString();if(Object.prototype.hasOwnProperty.call(u,'password'))delete u.password;});
 applyGoOwnerIdentity(d);
 saveDB(d);return d;
}
function saveDB(x=db){try{(x.users||[]).forEach(u=>{if(Object.prototype.hasOwnProperty.call(u,'password'))delete u.password;});localStorage.setItem(STORAGE_KEY,JSON.stringify(x));return true;}catch(e){console.error('Could not save local demo data:',e);setAuthMessage?.('This browser could not save the account. Enable site storage and try again.');return false;}}
function logAction(action,details){db.audit.unshift({at:new Date().toISOString(),actor:current?.username||'System',action,details});db.audit=db.audit.slice(0,500);saveDB();}
function isOwner(){return !!current?.isOwner;}
function hasPermission(p){return !!current&&(current.isOwner||(current.isAdmin&&(!current.adminRole||!!current.adminRoleAcknowledgedAt)&&((current.permissions||[]).includes('*')||(current.permissions||[]).includes(p))));}
function isAdmin(){return !!current?.isAdmin;}
function findRole(name){return db.roles.find(r=>r.name===name)||null;}
function userById(id){return db.users.find(u=>u.id===id);}
function money(v){return v==null?'Not set':'₦'+Number(v).toLocaleString('en-NG');}
function formatDate(v){if(!v)return '—';return new Date(v).toLocaleString('en-NG',{dateStyle:'medium',timeStyle:'short'});}
function selectedAdminRole(u){return db.adminRoles.find(r=>r.name===u.adminRole)||null;}
function rolePdfPath(role){return `assets/job-descriptions/${String(role.id).padStart(3,'0')}-${slug(role.name)}.pdf`;}

// Authentication / registration
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>switchTab(b.dataset.tab)));
function switchTab(which){$$('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===which));$('#loginForm').classList.toggle('hidden',which!=='login');$('#signupForm').classList.toggle('hidden',which!=='signup');$('#authMessage').textContent='';}
function fillSelect(select,items,placeholder){select.innerHTML=`<option value="" disabled selected>${safe(placeholder)}</option>`+items.map(x=>`<option value="${safe(x)}">${safe(x)}</option>`).join('');}
function refreshSignupSelects(){fillSelect($('#signupForm select[name=role]'),db.roles.map(r=>r.name),'Choose worker role');fillSelect($('#signupForm select[name=department]'),db.departments,'Choose department');const b=$('#signupForm select[name=branch]');if(b)b.innerHTML='<option value="">Not assigned yet</option>'+db.branches.filter(x=>x.status!=='inactive').map(x=>`<option value="${safe(x.id)}">${safe(x.name)}</option>`).join('');}
refreshSignupSelects();
$('#signupForm select[name=role]').addEventListener('change',()=>{readRoleId=null;$('#signupRoleAck').checked=false;$('#signupRoleAck').disabled=true;$('#readHint').textContent='Read to the bottom of the description to enable acknowledgement.';const role=findRole($('#signupForm select[name=role]').value);if(!role){$('#signupRoleInfo').classList.add('hidden');return;}$('#signupRoleInfo').classList.remove('hidden');$('#signupRoleTitle').textContent=role.name+' — Job Description';$('#signupRoleBody').innerHTML=roleHtml(role);$('#signupRoleBody').scrollTop=0;$('#signupRolePdf').onclick=()=>downloadRolePdf(role);if($('#signupRoleBody').scrollHeight<=$('#signupRoleBody').clientHeight+2){readRoleId=role.name;$('#signupRoleAck').disabled=false;$('#readHint').textContent='Review the description and confirm that you have read and understood it.';}});
$('#signupRoleBody').addEventListener('scroll',()=>{const el=$('#signupRoleBody');if(el.scrollTop+el.clientHeight>=el.scrollHeight-8){readRoleId=$('#signupForm select[name=role]').value;$('#signupRoleAck').disabled=false;$('#readHint').textContent='You have reached the end. Confirm that you have read and understood the description.';}});
$('#loginForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,values=new FormData(form),email=String(values.get('loginId')||'').trim().toLowerCase(),password=String(values.get('password')||''),button=form.querySelector('button[type=submit]'),locationConsent=form.querySelector('[name=locationConsent]')?.checked===true,locationCapture=window.LDC_LIVE_AUTH?.prepareLocationCapture(locationConsent);if(!window.LDC_LIVE_AUTH){setAuthMessage('Supabase sign-in is not loaded. Check the live-auth scripts and project configuration.');return;}button.disabled=true;button.textContent='Signing in…';try{const result=await window.LDC_LIVE_AUTH.signIn({email,password,portal:'worker',store:db,locationConsent,locationCapture});current=result.user;saveDB();saveAuthSession(current,'worker',result.authUser.id);logAction('Worker signed in through Supabase Auth',current.email);window.location.assign('Workers/overview.html');}catch(error){setAuthMessage(error.message||'Worker sign-in failed.');}finally{button.disabled=false;button.textContent='Sign in to Worker Portal →';}});
const workerPhotoInput=$('#workerProfilePhoto');
async function imageFileToDataUrl(file){
  if(!file) return '';
  if(!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG, or WEBP image.');
  if(file.size>5*1024*1024) throw new Error('Image must be 5 MB or smaller.');
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the selected image.'));reader.readAsDataURL(file);});
  const img=new Image();img.src=data;await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('The selected image could not be opened.'));});
  const max=420,scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/webp',0.78);
}
async function provisionWorkerAuthAccount(worker,password){
  const client=window.LDC_SUPABASE_CLIENT;
  if(!client)throw new Error('The live Supabase connection is unavailable. Reload the page and try again.');
  const {data,error}=await client.functions.invoke('worker-admin-management',{body:{action:'provision_worker',worker,password}});
  if(error){let detail='';try{detail=await error.context?.json?.().then(x=>x.error||x.message||'').catch(()=> '');}catch(_){}throw new Error(detail||error.message||'Could not provision the worker login.');}
  if(data?.error)throw new Error(data.error);
  const row=data?.data?.worker;
  if(!row?.id||!row?.worker_code)throw new Error('Supabase did not return a completed worker profile.');
  return row;
}
function setWorkerCreateMessage(message,isError=false){const el=$('#workerCreateMessage');if(el){el.textContent=message;el.classList.toggle('error',!!isError);el.classList.toggle('success',!isError&&!!message);}}
workerPhotoInput?.addEventListener('change',async()=>{const file=workerPhotoInput.files?.[0];if(!file)return;try{const data=await imageFileToDataUrl(file);$('#workerPhotoPreview').src=data;$('#workerPhotoPreview').hidden=false;$('#workerPhotoPlaceholder').hidden=true;}catch(error){workerPhotoInput.value='';setWorkerCreateMessage(error.message,true);}});
$('#signupForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!current||(!isOwner()&&!hasPermission('create_workers'))){setWorkerCreateMessage('You do not have permission to create worker accounts. Ask Admin Owner 1 to grant this permission.',true);return;}
  const f=new FormData(e.target),pw=String(f.get('password')||''),username=String(f.get('username')||'').trim(),email=String(f.get('email')||'').trim(),phone=String(f.get('phone')||'').trim(),roleName=String(f.get('role')||''),department=String(f.get('department')||''),branchId=String(f.get('branch')||''),location=window.WorkerLocationPicker?.getSelection()||null,locationQuery=$('#workerLocationSearch')?.value.trim()||'',photoFile=f.get('profilePhoto');
  if(!photoFile||!photoFile.size)return setWorkerCreateMessage('A worker profile picture is required before an account can be created.',true);
  if(locationQuery&&!location)return setWorkerCreateMessage('Please choose a location from the worldwide suggestions, or clear the search field.',true);
  if(pw!==f.get('confirm'))return setWorkerCreateMessage('Passwords do not match.',true);
  if(pw.length<8)return setWorkerCreateMessage('Use a password with at least 8 characters.',true);
  if(username.length<3||!email||!phone||!roleName||!department)return setWorkerCreateMessage('Complete all required worker account fields.',true);
  if(db.users.some(u=>u.username.toLowerCase()===username.toLowerCase()||u.email.toLowerCase()===email.toLowerCase()||u.phone===phone))return setWorkerCreateMessage('Username, email, or phone number is already registered.',true);
  if(readRoleId!==roleName||!$('#signupRoleAck').checked)return setWorkerCreateMessage('Please read the complete job description and confirm your acknowledgement.',true);
  const role=findRole(roleName);if(!role)return setWorkerCreateMessage('Please select a valid worker role.',true);
  let photoData='';try{photoData=await imageFileToDataUrl(photoFile);}catch(error){return setWorkerCreateMessage(error.message,true);}
  const payload={username,email:email.toLowerCase(),phone,full_name:String(f.get('fullName')||'').trim()||username,role:roleName,department,branch_id:branchId||null,date_of_birth:f.get('dateOfBirth')||'',marital_status:f.get('maritalStatus')||'',emergency_contact:String(f.get('emergencyContact')||'').trim(),address:location?.formattedAddress||String(f.get('address')||''),country:location?.country||'',state:location?.state||'',local_government:location?.lga||'',town:location?.town||'',street:location?.street||'',postal_code:location?.postalCode||'',latitude:location?.lat??null,longitude:location?.lng??null,location_provider:location?.provider||'',location_reference:location?.reference||'',status:'pending'};
  let provisioned;try{provisioned=await provisionWorkerAuthAccount(payload,pw);}catch(error){setWorkerCreateMessage(error.message||'Could not create the live worker account.',true);return;}
  const u={id:provisioned.id,supabaseUserId:provisioned.id,supabaseProvisioned:true,workerId:provisioned.worker_code,username,email:payload.email,phone,fullName:payload.full_name,profilePhotoData:photoData,dateOfBirth:payload.date_of_birth,maritalStatus:payload.marital_status,address:payload.address,country:payload.country,state:payload.state,localGovernment:payload.local_government,town:payload.town,street:payload.street,postalCode:payload.postal_code,latitude:payload.latitude,longitude:payload.longitude,locationLabel:location?.label||'',locationProvider:location?.provider||'',locationReference:location?.reference||'',emergencyContact:payload.emergency_contact,role:roleName,department,branchId:branchId||null,salary:null,isAdmin:false,isOwner:false,permissions:[],status:provisioned.approval_status||'pending',createdAt:new Date().toISOString(),createdBy:current.username,createdById:current.id,roleAcknowledgedAt:new Date().toISOString()};
  db.users.push(u);saveDB();logAction('Worker account provisioned in Supabase Auth',`${u.workerId} · ${username} · ${roleName}`);e.target.reset();window.WorkerLocationPicker?.reset();$('#signupRoleInfo').classList.add('hidden');$('#workerPhotoPreview').hidden=true;$('#workerPhotoPlaceholder').hidden=false;setWorkerCreateMessage(`Worker account ${u.workerId} was created in Supabase Auth. Give the worker the temporary password securely and ask them to change it after signing in.`);renderStats();
});
function cryptoRandom(){return (globalThis.crypto?.getRandomValues?Array.from(crypto.getRandomValues(new Uint32Array(2))).map(x=>x.toString(36)).join(''):Math.random().toString(36).slice(2));}
function setAuthMessage(m){$('#authMessage').textContent=m;}

// Dashboard navigation and permissions
function setDashboardNav(open){
  const nav=$('#dashboardSideNav'),backdrop=$('#dashboardNavBackdrop'),button=$('#dashboardMenuBtn'),layout=$('.portal-layout');
  if(!nav||!layout)return;
  const isOpen=!!open,small=window.matchMedia('(max-width: 900px)').matches;
  if(small){
    layout.classList.remove('sidebar-collapsed');
    nav.classList.toggle('open',isOpen);
    backdrop?.classList.toggle('visible',isOpen);
    document.body.classList.toggle('dashboard-nav-open',isOpen);
  }else{
    nav.classList.remove('open');backdrop?.classList.remove('visible');document.body.classList.remove('dashboard-nav-open');
    layout.classList.toggle('sidebar-collapsed',!isOpen);
    try{localStorage.setItem('ldc-legacy-sidebar-collapsed',isOpen?'0':'1');}catch(_){}
  }
  button?.setAttribute('aria-expanded',String(isOpen));
  button?.setAttribute('aria-label',isOpen?(small?'Close menu':'Hide menu'):(small?'Open menu':'Show menu'));
  const label=button?.querySelector('span');if(label)label.textContent=small?'Menu':(isOpen?'Hide menu':'Show menu');
}
function syncDashboardNavViewport(){
  const nav=$('#dashboardSideNav'),backdrop=$('#dashboardNavBackdrop'),button=$('#dashboardMenuBtn'),layout=$('.portal-layout');
  if(!nav||!layout)return;
  const small=window.matchMedia('(max-width: 900px)').matches;
  if(small){layout.classList.remove('sidebar-collapsed');nav.classList.remove('open');backdrop?.classList.remove('visible');document.body.classList.remove('dashboard-nav-open');button?.setAttribute('aria-expanded','false');button?.setAttribute('aria-label','Open menu');const label=button?.querySelector('span');if(label)label.textContent='Menu';}
  else{nav.classList.remove('open');backdrop?.classList.remove('visible');document.body.classList.remove('dashboard-nav-open');let collapsed=false;try{collapsed=localStorage.getItem('ldc-legacy-sidebar-collapsed')==='1';}catch(_){}layout.classList.toggle('sidebar-collapsed',collapsed);button?.setAttribute('aria-expanded',String(!collapsed));button?.setAttribute('aria-label',collapsed?'Show menu':'Hide menu');const label=button?.querySelector('span');if(label)label.textContent=collapsed?'Show menu':'Hide menu';}
}
$('#dashboardMenuBtn')?.addEventListener('click',()=>{const nav=$('#dashboardSideNav'),layout=$('.portal-layout'),small=window.matchMedia('(max-width: 900px)').matches;const currentlyVisible=small?!!nav?.classList.contains('open'):!layout?.classList.contains('sidebar-collapsed');setDashboardNav(!currentlyVisible);});
$('#dashboardNavClose')?.addEventListener('click',()=>setDashboardNav(false));
$('#dashboardNavBackdrop')?.addEventListener('click',()=>setDashboardNav(false));
document.addEventListener('keydown',e=>{if(e.key==='Escape')setDashboardNav(false);});
window.addEventListener('resize',syncDashboardNavViewport);
syncDashboardNavViewport();
$$('.nav-item').forEach(b=>b.addEventListener('click',()=>goPage(b.dataset.page)));
$$('[data-go]').forEach(b=>b.addEventListener('click',()=>goPage(b.dataset.go)));
function goPage(name){if(!canOpenPage(name)){alert('Your administrator role does not include permission to access this section.');return;}if(window.matchMedia('(max-width: 900px)').matches)setDashboardNav(false);activePage=name;$$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===name));$$('.page').forEach(p=>p.classList.toggle('active',p.id===`page-${name}`));renderPage(name);window.scrollTo({top:0,behavior:'smooth'});}
function canOpenPage(name){const map={workers:'view_workers',administrators:'owner',adminRoles:'owner',workerRoles:null,departments:'view_departments',salaries:'view_salary',attendance:'manage_attendance',reports:'view_reports',audit:'view_audit',myRole:null,overview:null};if(map[name]==='owner')return isOwner();if(!map[name])return true;return hasPermission(map[name]);}
function showDashboard(){ $('#authView').classList.add('hidden');$('#dashboardView').classList.remove('hidden');$('#logoutBtn').classList.remove('hidden');$('#sessionName').classList.remove('hidden');$('#sessionName').textContent=current.username;$('#helloTitle').textContent=`Welcome, ${current.username}`;$('#welcomeText').textContent=current.isOwner?'Primary owner access — full control of the workers database.':current.isAdmin?`Administrator · ${current.adminRole||'No role title'}`:`Your assigned role is ${current.role}.`;$('#accountStatus').textContent=current.isOwner?'ADMIN OWNER 1':current.isAdmin?'ADMINISTRATOR':current.status==='pending'?'PENDING APPROVAL':'WORKER';$('#accountStatus').className='status-pill '+(current.status==='pending'?'pending':'');$('#ownerBanner').classList.toggle('hidden',!isOwner());$('#newWorkerBtn').classList.toggle('hidden',!hasPermission('manage_workers'));$$('[data-owner="true"]').forEach(el=>el.classList.toggle('hidden',!isOwner()));$$('[data-permission]').forEach(el=>el.classList.toggle('hidden',!hasPermission(el.dataset.permission)));$$('[data-go]').forEach(el=>el.classList.toggle('hidden',el.dataset.owner==='true'&&!isOwner()||(el.dataset.permission&&!hasPermission(el.dataset.permission))));renderStats();goPage('overview');}
function renderStats(){const workers=db.users.filter(u=>!u.isOwner);$('#workersCount').textContent=workers.length;$('#departmentsCount').textContent=db.departments.length;$('#adminsCount').textContent=db.users.filter(u=>u.isAdmin&&!u.isOwner).length;$('#pendingCount').textContent=workers.filter(u=>u.status==='pending').length;$('#overviewGreeting').textContent=current.isOwner?'Welcome, LDC G.O':`Welcome, ${current.fullName||current.username}`;$('#overviewDescription').textContent=current.isAdmin?'Use your assigned administration permissions to carry out church database responsibilities.':'Review your assigned role, job description, and account status.';}
function renderPage(name){renderStats();switch(name){case'workers':renderWorkers();break;case'administration':break;case'administrators':renderAdmins();break;case'adminRoles':renderAdminRoles();break;case'workerRoles':renderWorkerRoles();break;case'departments':renderDepartments();break;case'salaries':renderSalaries();break;case'attendance':renderAttendance();break;case'reports':renderReports();break;case'audit':renderAudit();break;case'myRole':renderMyRole();break;}}

// Workers directory / admin actions
$('#workerSearch').addEventListener('input',renderWorkers);
function renderWorkers(){const q=($('#workerSearch').value||'').toLowerCase();const ws=db.users.filter(u=>!u.isOwner&&(`${u.username} ${u.fullName||''} ${u.workerId||''} ${u.email} ${u.role} ${u.department} ${u.phone}`).toLowerCase().includes(q));$('#workersTable').innerHTML=ws.length?ws.map(u=>`<tr><td><span class="worker-name">${safe(u.fullName||u.username)}</span><div class="subline">${safe(u.workerId||'')} · @${safe(u.username)} · ${safe(u.email)} · ${safe(u.phone)}</div></td><td>${safe(u.role)}</td><td>${safe(u.department)}</td><td><span class="tag ${safe(u.status)}">${safe(u.status)}</span></td><td>${u.roleAcknowledgedAt?'<span class="tag active">Read & acknowledged</span>':'<span class="tag pending">Not acknowledged</span>'}</td><td class="row-actions">${hasPermission('manage_workers')?`<button onclick="editWorker('${u.id}')">Edit</button>`:''}${hasPermission('approve_workers')&&u.status==='pending'?`<button onclick="approveWorker('${u.id}')">Approve</button>`:''}${hasPermission('approve_workers')&&u.status==='active'?`<button onclick="suspendWorker('${u.id}')" class="danger">Suspend</button>`:''}<button onclick="viewWorkerRole('${u.id}')">Job details</button></td></tr>`).join(''):'<tr><td class="empty" colspan="6">No workers found.</td></tr>';}
window.approveWorker=id=>{if(!hasPermission('approve_workers'))return;const u=userById(id);if(!u)return;u.status='active';saveDB();logAction('Worker approved',u.username);renderWorkers();renderStats();};
window.suspendWorker=id=>{if(!isOwner())return alert('Only Admin Owner 1 can suspend a worker.');window.ownerWorkerAction(id,'suspend');};
window.editWorker=id=>{
  if(!hasPermission('manage_workers'))return;
  const u=userById(id);if(!u)return;
  openModal(`Edit worker details: ${u.username}`,`<div class="form-grid"><label>Username<input id="editUsername" value="${safe(u.username)}" required></label><label>Full name<input id="editFullName" value="${safe(u.fullName||'')}" required></label><label>Email<input id="editEmail" type="email" value="${safe(u.email)}" required></label><label>Phone<input id="editPhone" value="${safe(u.phone)}" required></label><label>Date of birth<input id="editDob" type="date" value="${safe(u.dateOfBirth||'')}"></label><label>Marital status<select id="editMarital"><option value="">Prefer not to say</option>${['Single','Married','Widowed','Divorced'].map(x=>`<option ${u.maritalStatus===x?'selected':''}>${x}</option>`).join('')}</select></label><label>Emergency contact<input id="editEmergency" value="${safe(u.emergencyContact||'')}"></label><label>Home address<input id="editAddress" value="${safe(u.address||'')}"></label></div><p class="modal-help">Worker role, department, branch and employment status are controlled through the assignment and employment registers so their history is preserved. Only Admin Owner 1 can approve final employment status changes.</p>`,[{label:'Save worker details',kind:'primary',run:()=>{
    const username=$('#editUsername').value.trim(),fullName=$('#editFullName').value.trim(),email=$('#editEmail').value.trim(),phone=$('#editPhone').value.trim();
    if(!username||!fullName||!email||!phone)return alert('Username, full name, email and phone are required.');
    const duplicate=db.users.find(x=>x.id!==u.id&&(x.username.toLowerCase()===username.toLowerCase()||x.email.toLowerCase()===email.toLowerCase()||x.phone===phone));
    if(duplicate)return alert('Another account already uses that username, email or phone number.');
    Object.assign(u,{username,fullName,email,phone,dateOfBirth:$('#editDob').value,maritalStatus:$('#editMarital').value,emergencyContact:$('#editEmergency').value.trim(),address:$('#editAddress').value.trim()});
    saveDB();logAction('Worker personal details updated by administrator',u.username);closeModal();renderWorkers();renderStats();
  }}]);
};
$('#newWorkerBtn').onclick=()=>{if(!isOwner()&&!hasPermission('create_workers'))return alert('Admin Owner 1 must grant you permission to create worker accounts.');goPage('registerWorker');window.WorkerLocationPicker?.open();};

// Admin team: only owner can appoint or manage admins. Unlimited workers can be promoted.
$('#addAdminBtn').onclick=()=>{if(!isOwner())return;const candidates=db.users.filter(u=>!u.isOwner&&!u.isAdmin&&u.status==='active');if(!candidates.length){alert('There are no eligible worker accounts yet. A person must create a worker account before being appointed as an administrator.');return;}const roleOptions=db.adminRoles.map(r=>`<option value="${safe(r.name)}">${safe(r.name)}</option>`).join('');openModal('Appoint administrator',`<p class="modal-help">Select an existing worker and assign an administrator role. You can repeat this process for as many administrators as the church needs.</p><label>Worker account<select id="adminCandidate">${candidates.map(u=>`<option value="${u.id}">${safe(u.username)} — ${safe(u.role)} (${safe(u.email)})</option>`).join('')}</select></label><label>Administrator role<select id="adminRoleChoice">${roleOptions}</select></label><div id="adminRolePreview" class="modal-help"></div>`,[{label:'Appoint administrator',kind:'primary',run:()=>{const u=userById($('#adminCandidate').value),r=db.adminRoles.find(x=>x.name===$('#adminRoleChoice').value);if(!u||!r)return;u.isAdmin=true;u.adminRole=r.name;u.permissions=[...r.permissions];u.adminRoleAcknowledgedAt=null;u.status='active';saveDB();logAction('Administrator appointed',`${u.username} appointed as ${r.name}`);closeModal();renderAdmins();renderStats();alert(`${u.username} has been appointed as an administrator.`);}}]);$('#adminRoleChoice').onchange=()=>{const r=db.adminRoles.find(x=>x.name===$('#adminRoleChoice').value);$('#adminRolePreview').textContent=r?`${r.description} Permissions: ${r.permissions.map(permissionLabel).join(', ')}`:'';};$('#adminRoleChoice').dispatchEvent(new Event('change'));};
function renderAdmins(){if(!isOwner())return;const admins=db.users.filter(u=>u.isAdmin&&!u.isOwner);$('#adminTotal').textContent=`${admins.length} administrators`;$('#adminsTable').innerHTML=admins.length?admins.map(u=>`<tr><td><span class="worker-name">${safe(u.username)}</span><div class="subline">${safe(u.email)}</div></td><td>${safe(u.adminRole||'Custom permissions')}</td><td><span class="subline">${(u.permissions||[]).map(permissionLabel).join(', ')||'No permissions'}</span></td><td><span class="tag ${u.status}">${safe(u.status)}</span></td><td class="row-actions"><button onclick="changeAdminRole('${u.id}')">Change role</button><button onclick="editAdminPermissions('${u.id}')">Permissions</button><button class="danger" onclick="removeAdmin('${u.id}')">Remove admin</button></td></tr>`).join(''):'<tr><td colspan="5" class="empty">No additional administrators have been appointed yet.</td></tr>';}
window.changeAdminRole=id=>{if(!isOwner())return;const u=userById(id);if(!u||u.isOwner)return;openModal(`Change administrator role — ${u.username}`,`<label>Administrator role<select id="changeAdminRole">${db.adminRoles.map(r=>`<option ${r.name===u.adminRole?'selected':''}>${safe(r.name)}</option>`).join('')}</select></label><p class="modal-help">Choosing a role replaces the administrator’s current permission set with the permissions in that role template.</p>`,[{label:'Update role',kind:'primary',run:()=>{const r=db.adminRoles.find(x=>x.name===$('#changeAdminRole').value);if(!r)return;u.adminRole=r.name;u.permissions=[...r.permissions];u.adminRoleAcknowledgedAt=null;saveDB();logAction('Administrator role changed',`${u.username}: ${r.name}`);closeModal();renderAdmins();}}]);};
window.editAdminPermissions=id=>{if(!isOwner())return;const u=userById(id);if(!u||u.isOwner)return;openModal(`Edit permissions — ${u.username}`,permissionCheckboxes(u.permissions||[])+`<p class="modal-help">Custom permission changes do not alter other administrators. Only Admin Owner 1 can change these permissions.</p>`,[{label:'Save permissions',kind:'primary',run:()=>{u.permissions=readPermissionChecks();u.adminRoleAcknowledgedAt=null;saveDB();logAction('Administrator permissions changed',u.username);closeModal();renderAdmins();}}]);};
window.removeAdmin=id=>{if(!isOwner())return;const u=userById(id);if(!u||u.isOwner)return;if(!confirm(`Remove administrator access from ${u.username}? Their worker account will remain.`))return;u.isAdmin=false;u.adminRole='';u.permissions=[];u.adminRoleAcknowledgedAt=null;saveDB();logAction('Administrator removed',u.username);renderAdmins();renderStats();};

// Administrator roles and permission templates
$('#addAdminRoleBtn').onclick=()=>{if(!isOwner())return;adminRoleEditor();};
function adminRoleEditor(existing=null){const currentPerm=existing?.permissions||[];openModal(existing?'Edit administrator role':'Create administrator role',`<label>Administrator role name<input id="adminRoleName" value="${safe(existing?.name||'')}" placeholder="e.g. Membership Records Administrator"></label><label>Job description / role purpose<textarea id="adminRoleDescription" placeholder="Explain the role's purpose and main responsibilities.">${safe(existing?.description||'')}</textarea></label><label>Main duties (one per line)<textarea id="adminRoleDuties">${safe((existing?.duties||[]).join(String.fromCharCode(10)))}</textarea></label><label>Expected standards<textarea id="adminRoleStandards">${safe(existing?.standards||'')}</textarea></label><h3>Permissions granted by this role</h3>${permissionCheckboxes(currentPerm)}<p class="modal-help">Permissions control what this administrator can see and do. No role can grant owner powers such as appointing administrators or changing the owner account. An administrator must read and acknowledge their assigned admin role before its permissions become active.</p>`,[{label:existing?'Save role':'Create role',kind:'primary',run:()=>{const name=$('#adminRoleName').value.trim(),description=$('#adminRoleDescription').value.trim(),duties=$('#adminRoleDuties').value.split(String.fromCharCode(10)).map(x=>x.trim()).filter(Boolean),standards=$('#adminRoleStandards').value.trim(),permissions=readPermissionChecks();if(!name||!description||!duties.length||!standards){alert('Enter a role name, purpose, at least one duty, and expected standards.');return;}if(db.adminRoles.some(r=>r.name.toLowerCase()===name.toLowerCase()&&r!==existing)){alert('An administrator role with this name already exists.');return;}if(existing){const old=existing.name;existing.name=name;existing.description=description;existing.duties=duties;existing.standards=standards;existing.permissions=permissions;existing.custom=true;db.users.filter(u=>u.isAdmin&&u.adminRole===old).forEach(u=>{u.adminRole=name;u.permissions=[...permissions];u.adminRoleAcknowledgedAt=null;});}else db.adminRoles.push({name,description,duties,standards,permissions,custom:true});saveDB();logAction(existing?'Administrator role updated':'Administrator role created',name);closeModal();renderAdminRoles();}}]);}
function renderAdminRoles(){if(!isOwner())return;$('#adminRolesGrid').innerHTML=db.adminRoles.map((r,i)=>`<article class="admin-role-card"><h3>${safe(r.name)}</h3><p>${safe(r.description)}</p><ul class="role-duty-list">${(r.duties||[]).slice(0,3).map(d=>`<li>${safe(d)}</li>`).join('')}</ul><div class="permission-chips">${r.permissions.map(p=>`<span class="permission-chip">${safe(permissionLabel(p))}</span>`).join('')||'<span class="permission-chip">No permissions selected</span>'}</div><div class="role-card-actions"><button class="view" onclick="editAdminRole(${i})">Edit role & permissions</button><button class="view" onclick="showAdminRoleDetails(${i})">View assigned admins</button><button class="download" onclick="downloadAdminRoleByIndex(${i})">Download PDF</button></div></article>`).join('');}
window.editAdminRole=i=>{if(isOwner())adminRoleEditor(db.adminRoles[i]);};
window.showAdminRoleDetails=i=>{if(!isOwner())return;const r=db.adminRoles[i],assigned=db.users.filter(u=>u.isAdmin&&u.adminRole===r.name);openModal(r.name,`<p>${safe(r.description)}</p><h3>Assigned administrators (${assigned.length})</h3>${assigned.length?`<ul>${assigned.map(u=>`<li>${safe(u.username)} — ${safe(u.email)}</li>`).join('')}</ul>`:'<p class="muted">No administrators currently use this role.</p>'}`);};
function permissionCheckboxes(selected){return `<div class="permission-grid">${PERMISSIONS.map(([key,label])=>`<label class="permission-option"><input type="checkbox" name="permCheck" value="${key}" ${selected.includes(key)?'checked':''}> <span>${safe(label)}</span></label>`).join('')}</div>`;}
function readPermissionChecks(){return $$('input[name="permCheck"]:checked').map(x=>x.value);}
function permissionLabel(p){return PERMISSIONS.find(x=>x[0]===p)?.[1]||p;}

window.downloadAdminRoleByIndex=i=>{const role=db.adminRoles[i];if(role)downloadAdminRolePdf(role);};
function adminRolePdfPath(role){return `assets/admin-role-descriptions/${role.pdfFile||`${String(db.adminRoles.indexOf(role)+1).padStart(2,'0')}-${slug(role.name)}.pdf`}`;}
function adminRolePrintHtml(role){return `<!doctype html><html><head><meta charset="utf-8"><title>${safe(role.name)} - Administrator Job Description</title><style>body{font:14px Arial,sans-serif;color:#263244;line-height:1.6;margin:38px}h1{font-size:23px;color:#162b48}h2{font-size:16px;color:#38216c;margin-top:24px}small{color:#69778a}li{margin-bottom:8px}</style></head><body><small>THE LATTER DAY CHURCH OF CHRIST · WORKERS DATABASE</small><h1>${safe(role.name)}</h1><h2>Role purpose</h2><p>${safe(role.description)}</p><h2>Main duties</h2><ol>${(role.duties||[]).map(d=>`<li>${safe(d)}</li>`).join('')}</ol><h2>Expected standards</h2><p>${safe(role.standards||'Follow church policies and maintain confidentiality.')}</p><h2>Permission boundaries</h2><p>This administrator may only use permissions assigned by Admin Owner 1. This role does not grant the right to appoint or remove administrators or change the owner account.</p><h2>Acknowledgement</h2><p>I have read and understood this administrator role description and the permissions assigned to me.</p><p>Name: ______________________________ Signature: ______________________________ Date: __________</p><script>window.onload=()=>window.print()<\/script></body></html>`;}
function downloadAdminRolePdf(role){const idx=db.adminRoles.indexOf(role),builtIn=idx>=0&&(idx<7||!!role.pdfFile)&&!role.custom;if(builtIn){const a=document.createElement('a');a.href=adminRolePdfPath(role);a.download=`${slug(role.name)}-administrator-job-description.pdf`;document.body.appendChild(a);a.click();a.remove();}else{const w=window.open('','_blank');if(!w){alert('Allow pop-ups to print or save this administrator role as PDF.');return;}w.document.open();w.document.write(adminRolePrintHtml(role));w.document.close();}}

// Worker role library: each role has duties and a downloadable PDF.
$('#roleSearch').addEventListener('input',renderWorkerRoles);
function renderWorkerRoles(){const q=($('#roleSearch').value||'').toLowerCase();const roles=db.roles.filter(r=>(r.name+' '+r.purpose).toLowerCase().includes(q));$('#roleCount').textContent=`${roles.length} of ${db.roles.length} roles`;$('#workerRolesGrid').innerHTML=roles.map(r=>`<article class="worker-role-card"><h3>${safe(r.name)}</h3><p class="role-purpose">${safe(r.purpose)}</p><ul class="role-duty-list">${r.duties.slice(0,2).map(d=>`<li>${safe(d)}</li>`).join('')}</ul><div class="role-card-actions"><button class="view" onclick="viewRoleDetails('${safe(String(r.id))}')">Read full duties</button><button class="download" onclick="downloadRoleById('${safe(String(r.id))}')">Download PDF</button>${hasPermission('manage_roles')?`<button class="view" onclick="editWorkerRole('${safe(String(r.id))}')">Edit</button>`:''}</div></article>`).join('')||'<div class="empty">No matching roles.</div>';}
window.viewRoleDetails=id=>{const role=db.roles.find(r=>String(r.id)===String(id));if(role)openModal(role.name,roleHtml(role),[{label:'Download PDF',kind:'primary',run:()=>downloadRolePdf(role)}]);};
window.downloadRoleById=id=>{const role=db.roles.find(r=>String(r.id)===String(id));if(role)downloadRolePdf(role);};
$('#addWorkerRoleBtn').onclick=()=>{if(hasPermission('manage_roles'))workerRoleEditor();};
function workerRoleEditor(existing=null){openModal(existing?'Edit worker role':'Add worker role',`<label>Role title<input id="workerRoleName" value="${safe(existing?.name||'')}" placeholder="e.g. Assistant Welfare Coordinator"></label><label>Role purpose<textarea id="workerRolePurpose">${safe(existing?.purpose||'')}</textarea></label><label>Main duties (one per line)<textarea id="workerRoleDuties">${safe((existing?.duties||[]).join('\n'))}</textarea></label><label>Expected standards and suitability<textarea id="workerRoleStandards">${safe(existing?.standards||'')}</textarea></label><p class="modal-help">Workers will be required to read and acknowledge this description when selecting the role. A printable PDF will be available from the role library.</p>`,[{label:existing?'Save role':'Add role',kind:'primary',run:()=>{const name=$('#workerRoleName').value.trim(),purpose=$('#workerRolePurpose').value.trim(),duties=$('#workerRoleDuties').value.split('\n').map(x=>x.trim()).filter(Boolean),standards=$('#workerRoleStandards').value.trim();if(!name||!purpose||!duties.length||!standards){alert('Complete the title, purpose, at least one duty, and standards.');return;}if(db.roles.some(r=>r.name.toLowerCase()===name.toLowerCase()&&r!==existing)){alert('This worker role already exists.');return;}if(existing){const oldName=existing.name;existing.name=name;existing.purpose=purpose;existing.duties=duties;existing.standards=standards;existing.custom=true;db.users.filter(u=>u.role===oldName).forEach(u=>{u.role=name;u.roleAcknowledgedAt=null;});}else db.roles.push({id:`custom-${cryptoRandom()}`,name,purpose,duties,standards,custom:true});saveDB();refreshSignupSelects();logAction(existing?'Worker role updated':'Worker role created',name);closeModal();renderWorkerRoles();}}]);}
window.editWorkerRole=id=>{if(!hasPermission('manage_roles'))return;const r=db.roles.find(x=>String(x.id)===String(id));if(r)workerRoleEditor(r);};
function roleHtml(role){return `<h4>${safe(role.name)}</h4><p><b>Role purpose</b><br>${safe(role.purpose)}</p><b>Main duties and responsibilities</b><ul>${role.duties.map(d=>`<li>${safe(d)}</li>`).join('')}</ul><b>Expected standards and suitability</b><p>${safe(role.standards)}</p><p class="tiny muted">Role descriptions may be updated by authorized church leadership. Salary is determined separately by church administration.</p>`;}
function rolePrintHtml(role){return `<!doctype html><html><head><meta charset="utf-8"><title>${safe(role.name)} - Job Description</title><style>body{font:14px Arial,sans-serif;color:#263244;line-height:1.6;margin:38px}h1{font-size:23px;color:#162b48;margin-bottom:3px}h2{font-size:16px;color:#38216c;margin-top:24px}small{color:#69778a}li{margin-bottom:8px}.line{border-top:1px solid #ddd;margin:25px 0}</style></head><body><small>THE LATTER DAY CHURCH OF CHRIST · WORKERS DATABASE</small><h1>${safe(role.name)}</h1><h2>Role purpose</h2><p>${safe(role.purpose)}</p><h2>Main duties and responsibilities</h2><ol>${role.duties.map(d=>`<li>${safe(d)}</li>`).join('')}</ol><h2>Expected standards and suitability</h2><p>${safe(role.standards)}</p><h2>Worker acknowledgement</h2><p>I confirm that I have read and understood this role description. I agree to carry out the assigned duties, follow church policies and safeguarding requirements, maintain confidentiality, and seek guidance where a responsibility is unclear.</p><p>Worker name: __________________________________________</p><p>Signature: ______________________________ Date: __________________</p><div class="line"></div><small>This role description is a guide to normal duties. The church may update responsibilities or assign reasonable related duties through authorized leadership.</small><script>window.onload=()=>window.print()<\/script></body></html>`;}
function downloadRolePdf(role){const builtIn=Number.isInteger(Number(role.id))&&!role.custom;if(builtIn){const a=document.createElement('a');a.href=rolePdfPath(role);a.download=`${slug(role.name)}-job-description.pdf`;document.body.appendChild(a);a.click();a.remove();}else{const w=window.open('','_blank');if(!w){alert('Allow pop-ups to print or save this job description as PDF.');return;}w.document.open();w.document.write(rolePrintHtml(role));w.document.close();} }

// Departments
$('#addDepartmentBtn').onclick=()=>{if(!hasPermission('manage_departments'))return;const name=prompt('New department name:');if(!name?.trim())return;if(db.departments.some(x=>x.toLowerCase()===name.trim().toLowerCase()))return alert('That department already exists.');db.departments.push(name.trim());saveDB();refreshSignupSelects();logAction('Department created',name.trim());renderDepartments();};
function renderDepartments(){if(!hasPermission('view_departments'))return;$('#departmentsList').innerHTML=db.departments.map(d=>`<div class="department-chip"><span>${safe(d)}</span>${hasPermission('manage_departments')?`<button onclick="removeDepartment('${encodeURIComponent(d)}')" aria-label="Remove ${safe(d)}">×</button>`:''}</div>`).join('');}
window.removeDepartment=encodedName=>{if(!hasPermission('manage_departments'))return;const name=decodeURIComponent(encodedName);if(db.users.some(u=>u.department===name))return alert('This department is assigned to workers. Transfer those workers before removing it.');if(!confirm(`Remove department ${name}?`))return;db.departments=db.departments.filter(d=>d!==name);saveDB();refreshSignupSelects();logAction('Department removed',name);renderDepartments();};

// Salary management
$('#salarySearch').addEventListener('input',renderSalaries);
function renderSalaries(){if(!hasPermission('view_salary'))return;const q=($('#salarySearch').value||'').toLowerCase();const ws=db.users.filter(u=>!u.isOwner&&(`${u.username} ${u.role} ${u.department}`).toLowerCase().includes(q));$('#salaryTable').innerHTML=ws.map(u=>`<tr><td>${safe(u.fullName||u.username)}<div class="subline">${safe(u.workerId||'')} · ${safe(u.email)}</div></td><td>${safe(u.role)}</td><td>${safe(u.department)}</td><td class="salary">${money(u.salary)}</td><td>${hasPermission('manage_salary')?`<button class="mini-button" onclick="setWorkerSalary('${u.id}')">Set / update</button>`:''}<button class="mini-button" onclick="viewSalaryHistory('${u.id}')">History</button></td></tr>`).join('')||'<tr><td colspan="5" class="empty">No workers found.</td></tr>';}
window.setWorkerSalary=id=>{if(!hasPermission('manage_salary'))return;const u=userById(id);if(!u)return;openModal(`Set salary — ${u.username}`,`<p class="modal-help">Only authorized administration can set or change this worker’s salary. Every change is recorded in the demo audit log.</p><label>Salary amount (NGN)<input id="salaryValue" type="number" min="0" step="0.01" value="${u.salary??''}" placeholder="Enter amount"></label>`,[{label:'Save salary',kind:'primary',run:()=>{const raw=$('#salaryValue').value,n=Number(raw);if(raw===''||!Number.isFinite(n)||n<0){alert('Enter a valid non-negative salary amount.');return;}db.salaryHistory.push({workerId:u.id,oldSalary:u.salary,newSalary:n,changedBy:current.username,changedAt:new Date().toISOString()});u.salary=n;u.salaryUpdatedAt=new Date().toISOString();saveDB();logAction('Worker salary updated',`${u.username}: ${money(n)}`);closeModal();renderSalaries();}}]);};

window.viewSalaryHistory=id=>{if(!hasPermission('view_salary'))return;const u=userById(id);if(!u)return;const rows=db.salaryHistory.filter(x=>x.workerId===id).sort((a,b)=>new Date(b.changedAt)-new Date(a.changedAt));openModal(`Salary history — ${u.username}`,rows.length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Previous</th><th>New salary</th><th>Changed by</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${safe(formatDate(x.changedAt))}</td><td>${money(x.oldSalary)}</td><td class="salary">${money(x.newSalary)}</td><td>${safe(x.changedBy)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">No salary changes have been recorded for this worker.</p>');};

// Attendance / reporting / audit
function renderAttendance(){const ws=db.users.filter(u=>!u.isOwner&&u.status==='active');$('#attendanceTable').innerHTML=ws.map(u=>`<tr><td>${safe(u.fullName||u.username)}<div class="subline">${safe(u.workerId||'')}</div></td><td>${safe(u.role)}</td><td>${safe(u.department)}</td><td><select data-attendee="${u.id}"><option value="Present">Present</option><option value="Absent">Absent</option><option value="Excused">Excused</option></select></td></tr>`).join('')||'<tr><td colspan="4" class="empty">No active workers available.</td></tr>';$('#attendanceDate').value=new Date().toISOString().slice(0,10);}
$('#saveAttendanceBtn').onclick=()=>{if(!hasPermission('manage_attendance'))return;const event=$('#attendanceEvent').value.trim();if(!event)return alert('Enter a meeting or service name.');const date=$('#attendanceDate').value;if(!date)return alert('Choose an attendance date.');const records=$$('[data-attendee]').map(el=>({workerId:el.dataset.attendee,status:el.value}));db.attendance.push({event,date,records,recordedBy:current.username,recordedAt:new Date().toISOString()});saveDB();logAction('Attendance recorded',`${event} · ${date} · ${records.length} workers`);alert('Attendance saved.');};
function renderReports(){const workers=db.users.filter(u=>!u.isOwner),cards=[['Total workers',workers.length],['Active workers',workers.filter(u=>u.status==='active').length],['Pending approval',workers.filter(u=>u.status==='pending').length],['Administrators',db.users.filter(u=>u.isAdmin&&!u.isOwner).length],['Worker roles',db.roles.length],['Departments',db.departments.length],['Role acknowledged',workers.filter(u=>u.roleAcknowledgedAt).length],['Attendance sessions',db.attendance.length],['Salary records',workers.filter(u=>u.salary!=null).length]];$('#reportCards').innerHTML=cards.map(([n,v])=>`<div class="report-card"><span>${safe(n)}</span><strong>${v}</strong></div>`).join('');}
$('#exportWorkersBtn').onclick=()=>{if(!hasPermission('view_reports'))return;const rows=[['Worker ID','Username','Full name','Email','Phone','Date of birth','Marital status','Address','Emergency contact','Role','Department','Status','Role acknowledged','Salary'] ,...db.users.filter(u=>!u.isOwner).map(u=>[u.workerId||'',u.username,u.fullName||'',u.email,u.phone,u.dateOfBirth||'',u.maritalStatus||'',u.address||'',u.emergencyContact||'',u.role,u.department,u.status,u.roleAcknowledgedAt?'Yes':'No',hasPermission('view_salary')?u.salary??'':'Restricted'])];const csv=rows.map(r=>r.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(',')).join('\n');downloadBlob(csv,'church-workers-report.csv','text/csv');logAction('Workers exported','CSV report');};
function renderAudit(){if(!hasPermission('view_audit'))return;$('#auditTable').innerHTML=db.audit.length?db.audit.map(a=>`<tr><td>${safe(formatDate(a.at))}</td><td>${safe(a.actor)}</td><td>${safe(a.action)}</td><td>${safe(a.details)}</td></tr>`).join(''):'<tr><td colspan="4" class="empty">No recorded actions yet.</td></tr>';}
function renderMyRole(){const workerRole=findRole(current.role),adminRole=current.isAdmin?db.adminRoles.find(r=>r.name===current.adminRole):null;let html='';if(adminRole){html+=`<section class="section-panel"><h2 class="job-detail-title">Administrator role: ${safe(adminRole.name)}</h2><p class="job-detail-text">${safe(adminRole.description)}</p><div id="myAdminRoleReadPanel" class="job-scroll"><h4>Main duties</h4><ol>${(adminRole.duties||[]).map(d=>`<li>${safe(d)}</li>`).join('')}</ol><h4>Expected standards</h4><p>${safe(adminRole.standards||'Follow church policy, confidentiality, and delegated authority.')}</p><h4>Permissions assigned</h4><ul>${(current.permissions||[]).map(p=>`<li>${safe(permissionLabel(p))}</li>`).join('')}</ul><p><b>Boundary:</b> Only Admin Owner 1 can appoint or remove administrators or change owner-level access.</p></div><div class="role-ack-state">${current.adminRoleAcknowledgedAt?`You acknowledged this administrator role on ${safe(formatDate(current.adminRoleAcknowledgedAt))}.`:'Read this administrator role to the end and acknowledge it before your administrator permissions become active.'}</div><div class="role-card-actions"><button class="primary" id="myAdminRoleDownload">Download administrator role PDF</button>${!current.adminRoleAcknowledgedAt?'<label class="ack-label"><input id="myAdminRoleAckCheck" type="checkbox" disabled> I have read and understood this administrator role.</label><button class="secondary" id="myAdminRoleAcknowledge" disabled>Acknowledge administrator role</button>':''}</div></section>`;}if(workerRole){html+=`<section class="section-panel"><h2 class="job-detail-title">Worker role: ${safe(workerRole.name)}</h2><p class="job-detail-text">${safe(workerRole.purpose)}</p><div id="myRoleReadPanel" class="job-scroll">${roleHtml(workerRole)}</div><div class="role-ack-state">${current.roleAcknowledgedAt?`You acknowledged this job description on ${safe(formatDate(current.roleAcknowledgedAt))}.`:'Your worker role description has not been acknowledged.'}</div><button class="primary" id="myRoleDownload">Download job description PDF</button>${!current.roleAcknowledgedAt?'<label class="ack-label"><input id="myRoleAckCheck" type="checkbox" disabled> I have read and understood this job description.</label><button class="secondary" id="myRoleAcknowledge" disabled>Acknowledge worker role</button>':''}</section>`;}$('#myRoleCard').innerHTML=html||'<p class="muted">No role description is currently assigned to your account. Contact church administration.</p>';
if(adminRole){$('#myAdminRoleDownload').onclick=()=>downloadAdminRolePdf(adminRole);if(!current.adminRoleAcknowledgedAt){const panel=$('#myAdminRoleReadPanel'),check=$('#myAdminRoleAckCheck'),button=$('#myAdminRoleAcknowledge'),ready=()=>{check.disabled=false;};if(panel.scrollHeight<=panel.clientHeight+2)ready();panel.addEventListener('scroll',()=>{if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-8)ready();});check.onchange=()=>button.disabled=!check.checked;button.onclick=()=>{if(!check.checked)return;current.adminRoleAcknowledgedAt=new Date().toISOString();saveDB();logAction('Administrator role acknowledged',`${current.username}: ${adminRole.name}`);renderMyRole();showDashboard();};}}
if(workerRole){$('#myRoleDownload').onclick=()=>downloadRolePdf(workerRole);if(!current.roleAcknowledgedAt){const panel=$('#myRoleReadPanel'),check=$('#myRoleAckCheck'),button=$('#myRoleAcknowledge'),ready=()=>{check.disabled=false;};if(panel.scrollHeight<=panel.clientHeight+2)ready();panel.addEventListener('scroll',()=>{if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-8)ready();});check.onchange=()=>button.disabled=!check.checked;button.onclick=()=>{if(!check.checked)return;current.roleAcknowledgedAt=new Date().toISOString();saveDB();logAction('Worker acknowledged job description',`${current.username}: ${workerRole.name}`);renderMyRole();};}}}

// Modal utilities
function openModal(title,body,actions=[]){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=body;$('#modalActions').innerHTML='';actions.forEach(a=>{const b=document.createElement('button');b.className=a.kind==='primary'?'primary':'secondary';b.textContent=a.label;b.onclick=a.run;$('#modalActions').appendChild(b);});$('#modalBackdrop').classList.remove('hidden');}
function closeModal(){$('#modalBackdrop').classList.add('hidden');$('#modalBody').innerHTML='';$('#modalActions').innerHTML='';}
$('#modalClose').onclick=closeModal;$('#modalBackdrop').addEventListener('click',e=>{if(e.target===$('#modalBackdrop'))closeModal();});
function downloadBlob(content,name,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
$('#logoutBtn').onclick=async()=>{if(current)logAction('Signed out','Account logout');setDashboardNav(false);document.body.classList.remove('worker-session');$('#dashboardMenuBtn')?.classList.add('hidden');await window.LDC_LIVE_AUTH?.signOut();clearAuthSession();current=null;$('#dashboardView').classList.add('hidden');$('#authView').classList.remove('hidden');$('#logoutBtn').classList.add('hidden');$('#sessionName').classList.add('hidden');switchTab('login');};

// Initial state
if(db.users.some(u=>u.isOwner)&&!db.audit.some(x=>x.action==='Demo initialized')){db.audit.unshift({at:new Date().toISOString(),actor:'System',action:'Demo initialized',details:'Initial owner account and role catalogue prepared'});saveDB();}


// ===== Extended administration: separate admin login, branches, announcements and worker lifecycle =====
function switchTab(which){
  $$('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===which));
  $('#loginForm').classList.toggle('hidden',which!=='login');
  const af=$('#adminLoginForm');if(af)af.classList.toggle('hidden',which!=='admin');
  $('#authMessage').textContent='';
}
const publicAdminLoginForm=$('#adminLoginForm');
if(publicAdminLoginForm)publicAdminLoginForm.addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,f=new FormData(form),email=String(f.get('loginId')||'').trim().toLowerCase(),password=String(f.get('password')||''),button=form.querySelector('button[type=submit]');
  if(!window.LDC_LIVE_AUTH){setAuthMessage('Supabase sign-in is not loaded. Check the live-auth scripts and project configuration.');return;}
  button.disabled=true;button.textContent='Signing in…';
  try{const result=await window.LDC_LIVE_AUTH.signIn({email,password,portal:'admin',store:db});current=result.user;saveDB();saveAuthSession(current,'admin',result.authUser.id);logAction('Administrator signed in through Supabase Auth',current.email);window.location.assign('Admin/overview.html');}
  catch(error){setAuthMessage(error.message||'Administrator sign-in failed.');}
  finally{button.disabled=false;button.textContent='Sign in to Admin Portal →';}
});
// Route worker and administrator login buttons to their own distinct forms.
$$('.tab').forEach(b=>b.addEventListener('click',()=>switchTab(b.dataset.tab)));

function canOpenPage(name){
  const map={workers:'view_workers',administrators:'owner',adminRoles:'owner',workerRoles:null,departments:'view_departments',branches:'view_branches',announcements:null,deletedWorkers:'owner',salaries:'view_salary',attendance:'manage_attendance',reports:'view_reports',audit:'view_audit',myRole:null,overview:null};
  if(map[name]==='owner')return isOwner();if(map[name]===null)return true;return hasPermission(map[name]);
}
function renderPage(name){
  renderStats();
  switch(name){case'workers':renderWorkers();break;case'administrators':renderAdmins();break;case'adminRoles':renderAdminRoles();break;case'workerRoles':renderWorkerRoles();break;case'departments':renderDepartments();break;case'branches':renderBranches();break;case'announcements':renderAnnouncements();break;case'deletedWorkers':renderDeletedWorkers();break;case'salaries':renderSalaries();break;case'attendance':renderAttendance();break;case'reports':renderReports();break;case'audit':renderAudit();break;case'myRole':renderMyRole();break;}
  if(name==='overview')renderOverviewAnnouncements();
}
function renderWorkers(){
  const q=($('#workerSearch').value||'').toLowerCase();
  const ws=db.users.filter(u=>!u.isOwner&&(`${u.username} ${u.fullName||''} ${u.workerId||''} ${u.email} ${u.role} ${u.department} ${u.phone}`).toLowerCase().includes(q));
  $('#workersTable').innerHTML=ws.length?ws.map(u=>{
    const branch=db.branches.find(b=>b.id===u.branchId);const status=u.status||'active';
    let actions='';
    if(hasPermission('manage_workers'))actions+=`<button onclick="editWorker('${u.id}')">Edit</button>`;
    if(hasPermission('approve_workers')&&status==='pending')actions+=`<button onclick="approveWorker('${u.id}')">Approve</button>`;
    if(isOwner()){
      if(status==='active')actions+=`<button class="danger" onclick="ownerWorkerAction('${u.id}','suspend')">Suspend</button>`;
      if(['active','suspended','inactive','transferred'].includes(status))actions+=`<button class="danger" onclick="ownerWorkerAction('${u.id}','sack')">Sack</button>`;
      if(['suspended','inactive','transferred','retired','sacked'].includes(status))actions+=`<button onclick="ownerWorkerAction('${u.id}','reactivate')">Reactivate</button>`;
      actions+=`<button onclick="reassignWorker('${u.id}')">Reassign</button><button onclick="viewWorkerStatusHistory('${u.id}')">Status history</button><button class="danger" onclick="archiveWorker('${u.id}')">Delete</button>`;
    }
    actions+=`<button onclick="viewWorkerRole('${u.id}')">Job details</button>`;
    return `<tr><td><span class="worker-name">${safe(u.fullName||u.username)}</span><div class="subline">${safe(u.workerId||'')} · @${safe(u.username)} · ${safe(u.email)} · ${safe(u.phone)}</div></td><td>${safe(u.role)}</td><td>${safe(u.department)}<div class="subline">${safe(branch?.name||'No branch assigned')}</div></td><td><span class="tag ${safe(status)}">${safe(status)}</span></td><td>${u.roleAcknowledgedAt?'<span class="tag active">Read & acknowledged</span>':'<span class="tag pending">Not acknowledged</span>'}</td><td class="row-actions">${actions}</td></tr>`;
  }).join(''):'<tr><td class="empty" colspan="6">No workers found.</td></tr>';
}
function renderOverviewAnnouncements(){
  const list=$('#overviewAnnouncementList');if(!list)return;
  const items=visibleAnnouncements().slice(0,3);
  list.innerHTML=items.length?items.map(a=>`<article class="announcement-card"><div class="announcement-meta">${safe(formatDate(a.createdAt))} · ${safe(a.createdBy||'Church administration')}</div><h4>${safe(a.title)}</h4><p>${safe(a.body)}</p></article>`).join(''):'<p class="muted">No announcements have been published for your account yet.</p>';
}

// Branches: choose coordinates by clicking the map or searching OpenStreetMap.
let branchMap=null,branchMarker=null,branchEditorSeed=null,leafletLoading=null;
function loadLeaflet(){
  if(window.L)return Promise.resolve(true);if(leafletLoading)return leafletLoading;
  leafletLoading=new Promise(resolve=>{let finished=false;const done=value=>{if(!finished){finished=true;resolve(value);}};
    if(!document.getElementById('leaflet-css')){const css=document.createElement('link');css.id='leaflet-css';css.rel='stylesheet';css.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';document.head.appendChild(css);}
    const script=document.createElement('script');script.async=true;script.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';script.onload=()=>done(!!window.L);script.onerror=()=>done(false);document.head.appendChild(script);setTimeout(()=>done(false),8500);
  }).then(ok=>{leafletLoading=null;return ok;});return leafletLoading;
}
function showMapUnavailable(){const m=$('#branchMap');if(m)m.innerHTML='<div class="map-fallback">Interactive map needs an internet connection. You can still enter the branch address and map coordinates manually below.</div>';}
async function ensureBranchMap(seed=null){
  const node=$('#branchMap');if(!node)return false;
  if(!window.L){const loaded=await loadLeaflet();if(!loaded||!window.L){showMapUnavailable();return false;}}
  const start=seed?.lat!=null?[Number(seed.lat),Number(seed.lng)]:[6.5244,3.3792];
  if(branchMap){setTimeout(()=>branchMap.invalidateSize(),100);if(seed?.lat!=null)setBranchMarker(start[0],start[1]);return;}
  branchMap=L.map('branchMap').setView(start,seed?.lat!=null?14:6);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(branchMap);
  branchMap.on('click',e=>setBranchMarker(e.latlng.lat,e.latlng.lng));
  if(seed?.lat!=null)setBranchMarker(start[0],start[1]);
  setTimeout(()=>branchMap.invalidateSize(),250);return true;
}
function setBranchMarker(lat,lng){
  if(!branchMap)return;const point=[Number(lat),Number(lng)];
  if(branchMarker)branchMarker.setLatLng(point);else branchMarker=L.marker(point,{draggable:true}).addTo(branchMap);
  branchMarker.off('dragend').on('dragend',e=>{const p=e.target.getLatLng();$('#branchLat').value=p.lat.toFixed(7);$('#branchLng').value=p.lng.toFixed(7);});
  $('#branchLat').value=point[0].toFixed(7);$('#branchLng').value=point[1].toFixed(7);branchMap.setView(point,Math.max(branchMap.getZoom(),14));
}
async function searchBranchMap(){
  const q=$('#branchMapSearch').value.trim();if(!q)return alert('Enter a place, address, town, or landmark to search.');
  try{const ready=await ensureBranchMap();if(!ready)return alert('Map service is unavailable. Enter coordinates manually or try again with internet access.');const res=await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+encodeURIComponent(q),{headers:{'Accept-Language':'en'}});if(!res.ok)throw new Error('Map search unavailable');const rows=await res.json();if(!rows.length)return alert('No matching place found. Try a nearby landmark or town.');const r=rows[0];if(!window.L||!branchMap)return alert('Map library is unavailable.');setBranchMarker(Number(r.lat),Number(r.lon));branchMap.setView([Number(r.lat),Number(r.lon)],15);$('#branchLocation').value=r.display_name||q;}catch(e){alert('Could not search the map right now. You can still select a point directly on the map or enter coordinates.');}
}
function openBranchEditor(existing=null){
  if(!hasPermission('manage_branches'))return;branchEditorSeed=existing;if(branchMap){branchMap.remove();branchMap=null;branchMarker=null;}
  const b=existing||{};
  openModal(existing?'Edit church branch':'Add church branch',`<label>Branch name<input id="branchName" maxlength="120" value="${safe(b.name||'')}" placeholder="e.g. Aba Central Branch"></label><label>Location / map search<input id="branchLocation" value="${safe(b.location||'')}" placeholder="Describe or search for the branch location"></label><div class="map-search-row"><input id="branchMapSearch" placeholder="Search town, landmark, address"><button type="button" class="secondary" id="branchMapSearchBtn">Search map</button></div><div id="branchMap" class="branch-map"></div><div class="form-grid"><label>Country<input id="branchCountry" value="${safe(b.country||'Nigeria')}" required></label><label>State<input id="branchState" value="${safe(b.state||'')}" required></label><label>Local government<input id="branchLga" value="${safe(b.lga||'')}" required></label><label>Town / village<input id="branchTown" value="${safe(b.town||'')}" required></label></div><label>Church street address<input id="branchStreet" value="${safe(b.street||'')}" required placeholder="House number, street, landmark"></label><div class="form-grid"><label>Latitude<input id="branchLat" type="number" step="any" value="${safe(b.lat??'')}" placeholder="Choose on map"></label><label>Longitude<input id="branchLng" type="number" step="any" value="${safe(b.lng??'')}" placeholder="Choose on map"></label></div><p class="modal-help">Click the map to place a pin. Drag the pin to adjust. The map is provided by OpenStreetMap; coordinates can also be entered manually.</p>`,[{label:existing?'Save branch':'Create branch',kind:'primary',run:()=>{
    const name=$('#branchName').value.trim(),country=$('#branchCountry').value.trim(),state=$('#branchState').value.trim(),lga=$('#branchLga').value.trim(),town=$('#branchTown').value.trim(),street=$('#branchStreet').value.trim(),lat=$('#branchLat').value===''?null:Number($('#branchLat').value),lng=$('#branchLng').value===''?null:Number($('#branchLng').value);
    if(!name||!country||!state||!lga||!town||!street){alert('Complete the branch name, country, state, local government, town/village, and street address.');return;}
    if((lat==null)!==(lng==null)||((lat!=null)&&(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180))){alert('Enter valid map latitude and longitude, or leave both blank.');return;}
    if(db.branches.some(x=>x.name.toLowerCase()===name.toLowerCase()&&x.id!==existing?.id)){alert('A branch with this name already exists.');return;}
    const data={id:existing?.id||`branch-${cryptoRandom()}`,name,location:$('#branchLocation').value.trim(),country,state,lga,town,street,lat,lng,status:'active',updatedAt:new Date().toISOString()};
    if(existing)Object.assign(existing,data);else db.branches.push({...data,createdAt:new Date().toISOString(),createdBy:current.username});
    saveDB();logAction(existing?'Church branch updated':'Church branch created',`${name} · ${town}, ${state}, ${country}`);closeModal();branchMap=null;branchMarker=null;refreshSignupSelects();renderBranches();
  }}]);
  $('#branchMapSearchBtn').onclick=searchBranchMap;
  setTimeout(()=>ensureBranchMap(b),80);
}
function renderBranches(){
  const grid=$('#branchesGrid');if(!grid)return;
  grid.innerHTML=db.branches.length?db.branches.map(b=>`<article class="branch-card"><div class="branch-card-top"><span class="tag ${b.status==='inactive'?'suspended':'active'}">${safe(b.status||'active')}</span><h3>${safe(b.name)}</h3></div><p>${safe(b.street)}<br>${safe(b.town)}, ${safe(b.lga)}, ${safe(b.state)}, ${safe(b.country)}</p><p class="subline">${safe(b.location||'')} ${b.lat!=null?`· ${Number(b.lat).toFixed(5)}, ${Number(b.lng).toFixed(5)}`:''}</p><div class="role-card-actions">${hasPermission('manage_branches')?`<button class="view" onclick="editBranch('${b.id}')">Edit</button><button class="view" onclick="toggleBranch('${b.id}')">${b.status==='inactive'?'Reactivate':'Deactivate'}</button>`:''}</div></article>`).join(''):'<div class="panel empty">No church branches have been added yet.</div>';
}
window.editBranch=id=>{const b=db.branches.find(x=>x.id===id);if(b)openBranchEditor(b);};
window.toggleBranch=id=>{if(!hasPermission('manage_branches'))return;const b=db.branches.find(x=>x.id===id);if(!b)return;b.status=b.status==='inactive'?'active':'inactive';b.updatedAt=new Date().toISOString();saveDB();logAction('Church branch status changed',`${b.name}: ${b.status}`);renderBranches();refreshSignupSelects();};
$('#addBranchBtn').onclick=()=>openBranchEditor();

// Announcements are visible to the audience selected by authorized administrators.
function visibleAnnouncements(){return db.announcements.filter(a=>{const audience=a.audience||'all',matches=audience==='all'||(audience==='workers'&&!current.isAdmin&&!current.isOwner)||(audience==='admins'&&(current.isAdmin||current.isOwner));return matches&&(!a.branchId||isOwner()||a.branchId===current.branchId);}).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));}
function renderAnnouncements(){
  const composer=$('#announcementComposer');if(composer)composer.classList.toggle('hidden',!hasPermission('manage_announcements'));
  const branchSelect=$('#announcementBranch');if(branchSelect)branchSelect.innerHTML='<option value="">All branches</option>'+db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${safe(b.id)}">${safe(b.name)}</option>`).join('');
  const items=visibleAnnouncements(),list=$('#announcementsList');if(!list)return;
  list.innerHTML=items.length?items.map(a=>{const seen=(a.readBy||[]).includes(current.id);return `<article class="announcement-card"><div class="announcement-meta">${safe(formatDate(a.createdAt))} · ${safe(a.createdBy||'Church administration')} · ${safe(a.audience==='admins'?'Administrators only':a.audience==='workers'?'Workers only':'All workers and administrators')}</div><h3>${safe(a.title)}</h3><p>${safe(a.body).replace(/\n/g,'<br>')}</p>${a.branchId?`<div class="subline">Branch: ${safe(db.branches.find(b=>b.id===a.branchId)?.name||'Branch removed')}</div>`:''}${isOwner()?`<div class="subline">Read receipts: ${(a.readBy||[]).length} accounts marked this as read.</div>`:''}<div class="role-card-actions"><button class="view" onclick="markAnnouncementRead('${a.id}')">${seen?'Read ✓':'Mark as read'}</button>${isOwner()?`<button class="view" onclick="deleteAnnouncement('${a.id}')">Delete</button>`:''}</div></article>`;}).join(''):'<div class="panel empty">No announcements are currently available for your account.</div>';
}
$('#sendAnnouncementBtn').onclick=()=>{
  if(!hasPermission('manage_announcements'))return;const title=$('#announcementTitle').value.trim(),body=$('#announcementBody').value.trim();if(!title||!body)return alert('Enter both an announcement title and message.');
  const a={id:`announcement-${cryptoRandom()}`,title,body,audience:$('#announcementAudience').value,branchId:$('#announcementBranch').value||null,createdAt:new Date().toISOString(),createdBy:current.username,createdById:current.id,readBy:[]};
  db.announcements.push(a);saveDB();logAction('Announcement published',`${title} · ${a.audience} · ${a.branchId||'all branches'}`);$('#announcementTitle').value='';$('#announcementBody').value='';renderAnnouncements();renderOverviewAnnouncements();alert('Announcement published to the selected recipients.');
};
window.markAnnouncementRead=id=>{const a=db.announcements.find(x=>x.id===id);if(!a)return;a.readBy=a.readBy||[];if(!a.readBy.includes(current.id))a.readBy.push(current.id);saveDB();renderAnnouncements();};
window.deleteAnnouncement=id=>{if(!isOwner())return;const a=db.announcements.find(x=>x.id===id);if(!a||!confirm(`Delete announcement “${a.title}”?`))return;db.announcements=db.announcements.filter(x=>x.id!==id);saveDB();logAction('Announcement deleted',a.title);renderAnnouncements();};

// Owner-only worker lifecycle controls.
window.ownerWorkerAction=(id,action)=>{
  if(!isOwner())return;const u=userById(id);if(!u||u.isOwner)return;
  const previousStatus=u.status||'active';let reason='';
  if(action==='suspend'){if(!confirm(`Suspend ${u.username}? They will not be able to sign in.`))return;u.status='suspended';reason='Suspended by Admin Owner 1';u.statusReason=reason;}
  if(action==='sack'){reason=prompt(`Reason for sacking ${u.username} (required):`);if(reason===null)return;if(!reason.trim())return alert('A reason is required for this employment decision.');u.status='sacked';u.statusReason=reason.trim();u.sackedAt=new Date().toISOString();}
  if(action==='reactivate'){reason=prompt(`Reason for reactivating ${u.username} (required):`);if(reason===null)return;if(!reason.trim())return alert('A reason is required for reactivation.');u.status='active';u.statusReason='';u.reactivatedAt=new Date().toISOString();}
  const changedAt=new Date().toISOString();u.statusUpdatedAt=changedAt;u.statusUpdatedBy=current.username;u.statusHistory=u.statusHistory||[];u.statusHistory.unshift({from:previousStatus,to:u.status,reason:reason.trim(),changedAt,changedBy:current.id,changedByName:current.fullName||current.username});
  saveDB();logAction(`Worker ${action}ed`,`${u.username}: ${previousStatus} → ${u.status}${reason?` · ${reason.trim()}`:''}`);renderWorkers();renderStats();
};
window.reassignWorker=id=>{
  if(!isOwner())return;const u=userById(id);if(!u)return;
  openModal(`Reassign worker — ${u.username}`,`<label>Worker role<select id="reassignRole">${db.roles.map(r=>`<option value="${safe(r.name)}" ${r.name===u.role?'selected':''}>${safe(r.name)}</option>`).join('')}</select></label><label>Department<select id="reassignDepartment">${db.departments.map(d=>`<option value="${safe(d)}" ${d===u.department?'selected':''}>${safe(d)}</option>`).join('')}</select></label><label>Church branch<select id="reassignBranch"><option value="">Not assigned</option>${db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${safe(b.id)}" ${b.id===u.branchId?'selected':''}>${safe(b.name)}</option>`).join('')}</select></label><p class="modal-help">A changed worker role requires the worker to read and acknowledge its updated job description again.</p>`,[{label:'Save reassignment',kind:'primary',run:()=>{const old={role:u.role,department:u.department,branchId:u.branchId};u.role=$('#reassignRole').value;u.department=$('#reassignDepartment').value;u.branchId=$('#reassignBranch').value||null;if(old.role!==u.role)u.roleAcknowledgedAt=null;u.reassignedAt=new Date().toISOString();u.reassignedBy=current.username;saveDB();logAction('Worker reassigned',`${u.username}: ${old.role}/${old.department} → ${u.role}/${u.department}; branch ${u.branchId||'unassigned'}`);closeModal();renderWorkers();}}]);
};
window.archiveWorker=id=>{
  if(!isOwner())return;const u=userById(id);if(!u||u.isOwner)return;if(u.isAdmin)return alert('Remove this person’s administrator appointment first. Then move the worker record to the archive if required.');if(!confirm(`Move ${u.username} to the Deleted Workers archive? They will no longer be able to log in.`))return;
  const reason=prompt('Optional deletion reason:')||'';db.deletedWorkers.unshift({worker:{...u},deletedAt:new Date().toISOString(),deletedBy:current.username,reason});db.users=db.users.filter(x=>x.id!==id);saveDB();logAction('Worker moved to deleted archive',`${u.username}${reason?': '+reason:''}`);renderWorkers();renderDeletedWorkers();renderStats();
};
function renderDeletedWorkers(){
  if(!isOwner())return;const body=$('#deletedWorkersTable');if(!body)return;
  body.innerHTML=db.deletedWorkers.length?db.deletedWorkers.map((entry,i)=>{const u=entry.worker;return `<tr><td><span class="worker-name">${safe(u.fullName||u.username)}</span><div class="subline">${safe(u.workerId||'')} · @${safe(u.username)}</div></td><td>${safe(u.role)}<div class="subline">${safe(u.department)}</div></td><td>${safe(formatDate(entry.deletedAt))}</td><td>${safe(entry.deletedBy||'—')}<div class="subline">${safe(entry.reason||'')}</div></td><td class="row-actions"><button onclick="restoreDeletedWorker(${i})">Restore</button><button class="danger" onclick="permanentlyDeleteWorker(${i})">Delete permanently</button></td></tr>`;}).join(''):'<tr><td colspan="5" class="empty">The deleted-workers archive is empty.</td></tr>';
}
window.restoreDeletedWorker=i=>{if(!isOwner())return;const entry=db.deletedWorkers[i];if(!entry)return;const u=entry.worker;if(db.users.some(x=>x.username.toLowerCase()===u.username.toLowerCase()||x.email.toLowerCase()===u.email.toLowerCase()))return alert('A worker with this username or email now exists. Resolve the duplicate before restoring.');if(!confirm(`Restore ${u.username} to the workers directory?`))return;u.status='active';u.restoredAt=new Date().toISOString();db.users.push(u);db.deletedWorkers.splice(i,1);saveDB();logAction('Worker restored from deleted archive',u.username);renderDeletedWorkers();renderWorkers();renderStats();};
window.permanentlyDeleteWorker=i=>{if(!isOwner())return;const entry=db.deletedWorkers[i];if(!entry)return;if(!confirm(`Permanently delete ${entry.worker.username}? This cannot be undone.`))return;const name=entry.worker.username;db.deletedWorkers.splice(i,1);saveDB();logAction('Worker permanently deleted',name);renderDeletedWorkers();};

// Attach branch selector, branch/announcement pages and permissions after login.
const oldRefreshSignupSelects=refreshSignupSelects;
refreshSignupSelects=function(){oldRefreshSignupSelects();const s=$('#signupForm select[name=branch]');if(s){const selected=s.value;s.innerHTML='<option value="">Not assigned yet</option>'+db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${safe(b.id)}">${safe(b.name)}</option>`).join('');if(selected)s.value=selected;}};

const closeModalBase=closeModal;closeModal=function(){if(typeof branchMap!=='undefined'&&branchMap){branchMap.remove();branchMap=null;branchMarker=null;}closeModalBase();};

const showDashboardBase=showDashboard;showDashboard=function(){showDashboardBase();const h=(location.hash||'').toLowerCase();if(isOwner()&&(h==='#deleted-workers'||h==='#deletedworkers'))setTimeout(()=>goPage('deletedWorkers'),0);};
// The public entry point is worker-only; admin sign-in remains on /Admin/login.html.


// ===== Worker profile requests, owner-controlled onboarding, and professional worker home =====
function canOpenPage(name){
  if(name==='registerWorker') return isOwner()||hasPermission('create_workers');
  if(name==='profileRequests') return isOwner()||hasPermission('approve_profile_changes');
  const map={workers:'view_workers',administrators:'owner',adminRoles:'owner',workerRoles:null,departments:'view_departments',branches:'view_branches',announcements:null,deletedWorkers:'owner',salaries:'view_salary',attendance:'manage_attendance',reports:'view_reports',audit:'view_audit',myRole:null,myProfile:null,overview:null};
  if(!(name in map)) return false;
  if(map[name]==='owner') return isOwner();
  if(map[name]===null) return true;
  return hasPermission(map[name]);
}
function renderPage(name){
  renderStats();
  switch(name){
    case 'workers':renderWorkers();break;case 'administrators':renderAdmins();break;case 'adminRoles':renderAdminRoles();break;
    case 'workerRoles':renderWorkerRoles();break;case 'departments':renderDepartments();break;case 'branches':renderBranches();break;
    case 'announcements':renderAnnouncements();break;case 'deletedWorkers':renderDeletedWorkers();break;case 'salaries':renderSalaries();break;
    case 'attendance':renderAttendance();break;case 'reports':renderReports();break;case 'audit':renderAudit();break;case 'myRole':renderMyRole();break;
    case 'myProfile':renderMyProfile();break;case 'profileRequests':renderProfileRequests();break;
  }
  if(name==='overview')renderOverviewAnnouncements();
}
function initialsForProfile(user){return String(user?.fullName||user?.username||'LDC').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'LDC';}
function renderWorkerHome(){
  if(!current||current.isAdmin||current.isOwner)return;
  const hero=$('#workerHomeHero');if(!hero)return;
  hero.classList.remove('hidden');
  $('#workerHomeName').textContent=current.fullName||current.username;
  $('#workerHomeSubline').textContent=`@${current.username} · ${current.email||''}`;
  $('#workerHomeStatus').textContent=String(current.status||'active').replace(/\b\w/g,x=>x.toUpperCase());
  $('#workerHomeId').textContent=current.workerId||'Worker account';
  $('#workerHomeRole').textContent=current.role||'Not assigned';
  $('#workerHomeDepartment').textContent=current.department||'Not assigned';
  $('#workerHomeBranch').textContent=db.branches.find(b=>b.id===current.branchId)?.name||'Not assigned';
  const photo=$('#workerHomePhoto'),fallback=$('#workerHomeInitials');
  if(current.profilePhotoData){photo.src=current.profilePhotoData;photo.hidden=false;fallback.hidden=true;}else{photo.hidden=true;fallback.hidden=false;fallback.textContent=initialsForProfile(current);}
  $('#overviewGreeting').textContent=`Welcome, ${current.fullName||current.username}`;
  $('#overviewDescription').textContent='Your personal church worker space. Review announcements, your responsibilities, and your account details.';
}
const showDashboardBeforeProfileApproval=showDashboard;
showDashboard=function(){
  showDashboardBeforeProfileApproval();
  $('#dashboardMenuBtn')?.classList.remove('hidden');
  setDashboardNav(false);
  const admin=!!(current?.isAdmin||current?.isOwner);
  document.body.classList.toggle('worker-session',!admin);
  $('#workerHomeHero')?.classList.toggle('hidden',admin);
  $('#adminStatGrid')?.classList.toggle('hidden',!admin);
  $$('[data-admin-only="true"]').forEach(el=>el.classList.toggle('hidden',!admin));
  $$('[data-owner="true"]').forEach(el=>el.classList.toggle('hidden',!isOwner()));
  $$('[data-permission]').forEach(el=>el.classList.toggle('hidden',!hasPermission(el.dataset.permission)));
  $$('[data-nav-group]').forEach(group=>{group.hidden=!Array.from(group.querySelectorAll('.nav-item')).some(item=>!item.classList.contains('hidden'));});
  $('#newWorkerBtn')?.classList.toggle('hidden',!(isOwner()||hasPermission('create_workers')));
  if(!admin)renderWorkerHome();
};
$('#newWorkerBtn').onclick=()=>{if(!isOwner()&&!hasPermission('create_workers'))return alert('Admin Owner 1 must grant you permission to create worker accounts.');goPage('registerWorker');window.WorkerLocationPicker?.open();};

function profileRequestCard(request,reviewMode=false){
  const worker=userById(request.workerId),proposed=request.proposed||{};
  const photo=proposed.profilePhotoData||worker?.profilePhotoData||'';
  const status=request.status||'pending';
  const values=[['Username',proposed.username],['Full name',proposed.fullName],['Email',proposed.email]];
  return `<article class="profile-request-card"><div class="profile-request-top"><div class="profile-request-person">${photo?`<img class="table-avatar" src="${safe(photo)}" alt="">`:`<span class="table-avatar table-avatar-fallback">${safe(initialsForProfile(worker))}</span>`}<span><strong>${safe(worker?.fullName||worker?.username||request.workerId)}</strong><small>${safe(worker?.workerId||'')} · @${safe(worker?.username||'')}</small></span></div><span class="tag ${safe(status)}">${safe(status)}</span></div><div class="profile-request-fields">${values.map(([label,value])=>`<div><small>${label}</small><strong>${safe(value||'—')}</strong></div>`).join('')}</div><p class="subline">Submitted ${safe(formatDate(request.submittedAt))}${request.reviewedAt?` · Reviewed ${safe(formatDate(request.reviewedAt))}`:''}</p>${request.reviewerNote?`<p class="profile-review-note">${safe(request.reviewerNote)}</p>`:''}${reviewMode&&status==='pending'?`<div class="role-card-actions"><button class="primary" onclick="reviewWorkerProfileRequest('${request.id}','approve')">Approve changes</button><button class="danger" onclick="reviewWorkerProfileRequest('${request.id}','reject')">Reject request</button></div>`:''}</article>`;
}
function renderMyProfile(){
  if(!current)return;
  const photo=$('#myProfileAvatar'),fallback=$('#myProfileInitials');
  if(current.profilePhotoData){photo.src=current.profilePhotoData;photo.hidden=false;fallback.hidden=true;}else{photo.hidden=true;fallback.hidden=false;fallback.textContent=initialsForProfile(current);}
  $('#myProfileDisplayName').textContent=current.fullName||current.username;
  $('#myProfileDisplayMeta').textContent=`@${current.username} · ${current.email||''} · ${current.workerId||'Administrator account'}`;
  $('#profileEditUsername').value=current.username||'';$('#profileEditFullName').value=current.fullName||'';$('#profileEditEmail').value=current.email||'';
  const preview=$('#profileChangePhotoPreview'),placeholder=$('#profileChangePhotoPlaceholder');
  $('#profileChangePhoto').onchange=async()=>{const file=$('#profileChangePhoto').files?.[0];if(!file)return;try{const data=await imageFileToDataUrl(file);preview.src=data;preview.hidden=false;placeholder.hidden=true;}catch(error){$('#profileChangePhoto').value='';setProfileChangeMessage(error.message,true);}};
  const form=$('#profileChangeForm');form.onsubmit=async e=>{
    e.preventDefault();const username=$('#profileEditUsername').value.trim(),fullName=$('#profileEditFullName').value.trim(),email=$('#profileEditEmail').value.trim(),file=$('#profileChangePhoto').files?.[0];
    if(username.length<3||!fullName||!email)return setProfileChangeMessage('Enter a valid username, full name, and email address.',true);
    if(db.users.some(u=>u.id!==current.id&&(u.username.toLowerCase()===username.toLowerCase()||u.email.toLowerCase()===email.toLowerCase())))return setProfileChangeMessage('That username or email address is already used by another account.',true);
    if(db.profileChangeRequests.some(r=>r.workerId===current.id&&r.status==='pending'))return setProfileChangeMessage('You already have a profile update request awaiting review.',true);
    let profilePhotoData=null;try{if(file)profilePhotoData=await imageFileToDataUrl(file);}catch(error){return setProfileChangeMessage(error.message,true);}
    const proposed={username,fullName,email,profilePhotoData};
    const unchanged=username===current.username&&fullName===(current.fullName||'')&&email===current.email&&!profilePhotoData;
    if(unchanged)return setProfileChangeMessage('No changes were entered.',true);
    const req={id:`profile-request-${cryptoRandom()}`,workerId:current.id,submittedBy:current.id,proposed,previous:{username:current.username,fullName:current.fullName||'',email:current.email||''},status:'pending',submittedAt:new Date().toISOString()};
    db.profileChangeRequests.unshift(req);saveDB();logAction('Worker profile change requested',`${current.username}: username/name/email/photo update awaiting approval`);form.reset();preview.hidden=true;placeholder.hidden=false;setProfileChangeMessage('Your update request has been sent. Your existing profile remains unchanged until approved.',false);renderMyProfile();
  };
  const mine=db.profileChangeRequests.filter(r=>r.workerId===current.id).sort((a,b)=>new Date(b.submittedAt)-new Date(a.submittedAt));
  $('#myProfileRequests').innerHTML=mine.length?mine.map(r=>profileRequestCard(r,false)).join(''):'<p class="muted">You have not submitted any profile update requests.</p>';
}
function setProfileChangeMessage(message,isError=false){const el=$('#profileChangeMessage');if(el){el.textContent=message;el.classList.toggle('error',!!isError);el.classList.toggle('success',!isError&&!!message);}}
function renderProfileRequests(){
  if(!isOwner()&&!hasPermission('approve_profile_changes'))return;
  const requests=db.profileChangeRequests.slice().sort((a,b)=>new Date(b.submittedAt)-new Date(a.submittedAt));
  $('#profileRequestsList').innerHTML=requests.length?requests.map(r=>profileRequestCard(r,true)).join(''):'<div class="panel empty">There are no profile update requests.</div>';
}
window.reviewWorkerProfileRequest=(id,decision)=>{
  if(!isOwner()&&!hasPermission('approve_profile_changes'))return;
  const request=db.profileChangeRequests.find(r=>r.id===id&&r.status==='pending');if(!request)return;
  if(request.workerId===current.id)return alert('You cannot review your own profile change request. Ask another authorized reviewer.');
  const worker=userById(request.workerId);if(!worker)return alert('The worker account no longer exists.');
  let note='';if(decision==='reject'){const reason=prompt('Optional reason for rejecting this request:');if(reason===null)return;note=reason;}
  if(decision==='approve'){
    const p=request.proposed||{};
    if(db.users.some(u=>u.id!==worker.id&&(u.username.toLowerCase()===String(p.username||'').toLowerCase()||u.email.toLowerCase()===String(p.email||'').toLowerCase())))return alert('The requested username or email is now in use. Ask the worker to submit a new request.');
    worker.username=p.username;worker.fullName=p.fullName;worker.email=p.email;if(p.profilePhotoData)worker.profilePhotoData=p.profilePhotoData;
  }
  request.status=decision==='approve'?'approved':'rejected';request.reviewedAt=new Date().toISOString();request.reviewedBy=current.id;request.reviewerUsername=current.username;request.reviewerNote=note;
  saveDB();logAction(`Worker profile request ${request.status}`,`${worker.workerId||worker.username} reviewed by ${current.username}`);renderProfileRequests();renderWorkers();renderStats();
};

// Keep the public entry point limited to sign-in; worker creation is only available inside the Admin Portal.
function switchTab(which){
  $$('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===which));
  $('#loginForm').classList.toggle('hidden',which!=='login');
  const adminForm=$('#adminLoginForm');if(adminForm)adminForm.classList.toggle('hidden',which!=='admin');
  $('#authMessage').textContent='';
}
// The public entry point is worker-only; admin sign-in remains on /Admin/login.html.

// Restore only a Supabase-authenticated worker/admin session after a page refresh.
async function restoreAuthSession(){
  let saved=null;
  try{saved=JSON.parse(localStorage.getItem(AUTH_SESSION_KEY)||'null');}
  catch(error){clearAuthSession();return false;}
  if(!saved||!saved.userId||!saved.supabaseUserId||!['worker','admin'].includes(saved.portal))return false;
  if(!window.LDC_LIVE_AUTH||!(await window.LDC_LIVE_AUTH.verifySession(saved))){clearAuthSession();return false;}
  const user=db.users.find(u=>u.id===saved.userId);
  const blockedStatuses=['suspended','inactive','transferred','retired','sacked'];
  const portalMatches=saved.portal==='admin'
    ? !!user&&(!!user.isAdmin||!!user.isOwner)
    : !!user&&!user.isAdmin&&!user.isOwner;
  if(!user||!portalMatches||blockedStatuses.includes(user.status)){
    clearAuthSession();
    return false;
  }
  current=user;
  if(saved.portal==='admin'){window.location.replace('Admin/overview.html');return true;}
  // Route workers straight into the dedicated Workers portal. Admin and Worker
  // workspaces no longer alternate between the legacy combined dashboard shell
  // and the newer page-based portal after sign-in or refresh.
  window.location.replace('Workers/overview.html');
  return true;
}

restoreAuthSession().catch(error=>{console.warn('LDC session verification failed:',error);clearAuthSession();});
