/* The Latter Day Church of Christ — separate worker portal pages.
   Browser demo shares the existing worker/admin store and persistent-session key.
   Production must use Supabase Auth, RLS and private Storage for multi-device use. */
(() => {
  'use strict';
  const STORE='latterday_workers_admin_v2';
  const SESSION='latterday_workers_auth_session_v1';
  const root=document.getElementById('workerPortalRoot');
  if(!root)return;
  const page=document.body.dataset.workerPage||'overview';
  const $=(s,scope=document)=>scope.querySelector(s);
  const $$=(s,scope=document)=>Array.from(scope.querySelectorAll(s));
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const slug=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const fmtDate=v=>v?new Date(v).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'—';
  const greeting=()=>{const h=new Date().getHours();return h<12?'Good morning':h<17?'Good afternoon':'Good evening';};
  let db=null,session=null,worker=null;
  function readStore(key){try{const value=JSON.parse(localStorage.getItem(key)||'null');return value&&Array.isArray(value.users)?value:null;}catch(_){return null;}}
  function recoverStore(){
    const keys=[STORE,'latterday_workers_demo_v1','latterday_workers_v1','latterday_workers_db','ldc_workers_db','church_workers_db','churchWorkersDB'];
    try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&/(latterday|church.?workers|ldc.?workers)/i.test(k)&&!keys.includes(k))keys.push(k);}}catch(_){}
    const candidates=keys.map((key,index)=>({key,index,data:readStore(key)})).filter(x=>x.data);
    candidates.sort((a,b)=>(b.data.users.length-a.data.users.length)||(a.index-b.index));
    if(!candidates.length)return null;const chosen=candidates[0];
    if(chosen.key!==STORE){try{localStorage.setItem(STORE,JSON.stringify(chosen.data));console.warn(`Worker portal recovered ${chosen.data.users.length} saved account(s) from ${chosen.key}; the original was retained.`);}catch(e){console.warn('Worker portal account recovery copy failed:',e);}}
    return chosen.data;
  }
  try{db=recoverStore();session=JSON.parse(localStorage.getItem(SESSION)||'null');}catch(e){db=null;session=null;}
  const blocked=['suspended','inactive','transferred','retired','sacked','resigned','terminated','deleted'];
  if(!db||!Array.isArray(db.users)||!session||session.portal!=='worker'||!session.userId){location.replace('../index.html');return;}
  worker=db.users.find(u=>u.id===session.userId&&!u.isAdmin&&!u.isOwner);
  if(!worker||blocked.includes(String(worker.status||'').toLowerCase())){localStorage.removeItem(SESSION);location.replace('../index.html');return;}
  db.profileChangeRequests=db.profileChangeRequests||[];db.announcements=db.announcements||[];db.audit=db.audit||[];
  const branch=(db.branches||[]).find(b=>b.id===worker.branchId)||null;
  const isPastor=/pastor/i.test(String(worker.role||''));
  const photo=worker.profilePhotoData||worker.profilePhoto||worker.photoData||'';
  const initials=String(worker.fullName||worker.username||'LDC').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'LDC';
  const nav=[
    ['overview','▦','Overview','overview.html'],
    ['my-profile','◉','My profile','my-profile.html'],
    ['worker-roles','▤','Worker roles & duties','worker-roles.html'],
    ['announcements','▣','Announcements','announcements.html'],
    ['my-job-description','♧','My job description','my-job-description.html'],
    ['update-church-attendance','✓','Update Church attendance','update-church-attendance.html'],
    ['id-card','▣','My worker ID card','id-card.html']
  ];
  function save(){try{localStorage.setItem(STORE,JSON.stringify(db));return true;}catch(e){alert('This browser could not save your changes. Please contact church administration.');return false;}}
  function audit(action,details){db.audit.unshift({at:new Date().toISOString(),actor:worker.username,action,details});db.audit=db.audit.slice(0,1000);save();}
  function role(){return (db.roles||[]).find(r=>r.name===worker.role)||null;}
  function rolePdf(r){return r?`../assets/job-descriptions/${String(r.id).padStart(3,'0')}-${slug(r.name)}.pdf`:'#';}
  function roleMarkup(r){
    if(!r)return '<p class="wp-muted">No job description is currently assigned. Please contact church administration.</p>';
    return `<p>${esc(r.purpose||'')}</p><h3>Main duties</h3><ol>${(r.duties||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ol><h3>Expected standards</h3><p>${esc(r.standards||'Carry out the assigned duties with integrity, diligence, confidentiality and respect.')}</p>`;
  }
  function pageLabel(){return nav.find(x=>x[0]===page)?.[2]||'Worker dashboard';}
  function pageHead(eyebrow,title,desc=''){return `<div class="wp-page-head"><div><span>${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(desc)}</p></div></div>`;}
  function shell(content){
    const welcome=`${greeting()}, ${worker.fullName||worker.username}`;
    root.className='wp-shell';
    root.innerHTML=`
      <div class="wp-sidebar-backdrop" id="wpSidebarBackdrop" aria-hidden="true"></div>
      <aside class="wp-sidebar" id="wpSidebar">
        <div class="wp-sidebar-heading"><a class="wp-brand" href="overview.html"><img src="../assets/church-logo.jpg" alt="The Latter Day Church of Christ logo"><span><b>The Latter Day Church of Christ</b><small>Workers Portal</small></span></a><button type="button" class="wp-sidebar-close" id="wpSidebarClose" aria-label="Close sidebar">×</button></div>
        <div class="wp-sidebar-caption">MY WORKSPACE</div>
        <nav class="wp-nav" aria-label="Worker dashboard navigation">
          ${nav.map(([id,icon,label,url])=>{
            const isAttendance=id==='update-church-attendance';
            const disabled=isAttendance&&(!isPastor||worker.status!=='active');
            return `<a class="wp-nav-link ${page===id?'active':''} ${disabled?'disabled':''}" href="${url}" ${disabled?'aria-disabled="true" title="Church attendance submission is available to active pastors."':''}><span class="wp-nav-icon">${icon}</span><span>${label}</span>${isAttendance&&!isPastor?'<small class="wp-nav-note">Pastors only</small>':''}</a>`;
          }).join('')}
        </nav>
        <div class="wp-sidebar-foot"><span class="wp-mini-avatar">${esc(initials)}</span><span><b>${esc(worker.fullName||worker.username)}</b><small>${esc(worker.workerId||'Worker account')}</small></span></div>
      </aside>
      <div class="wp-main">
        <header class="wp-topbar"><button class="wp-menu-toggle" id="wpMenuToggle" aria-label="Open menu" aria-expanded="false">☰</button><div class="wp-topbar-title"><span>WORKER PORTAL</span><strong>${esc(pageLabel())}</strong></div><div class="wp-topbar-user"><span class="wp-greeting"><b>${esc(greeting())}, ${esc(worker.fullName||worker.username)}</b><small>Welcome to your worker dashboard</small></span><button type="button" class="wp-logout" id="wpLogout">Log out</button></div></header>
        <main class="wp-content">${content}<footer class="wp-footer">© The Latter Day Church of Christ · Workers & Ministry Database</footer></main>
      </div>`;
    const sidebar=$('#wpSidebar'),backdrop=$('#wpSidebarBackdrop'),toggle=$('#wpMenuToggle');
    const closeSidebar=()=>{sidebar.classList.remove('open');backdrop.classList.remove('show');toggle?.setAttribute('aria-expanded','false');};
    toggle.onclick=()=>{const open=!sidebar.classList.contains('open');sidebar.classList.toggle('open',open);backdrop.classList.toggle('show',open);toggle.setAttribute('aria-expanded',String(open));};
    $('#wpSidebarClose').onclick=closeSidebar;backdrop.onclick=closeSidebar;
    sidebar.querySelectorAll('a.wp-nav-link').forEach(link=>link.addEventListener('click',closeSidebar));
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeSidebar();});
    $('#wpLogout').onclick=()=>{audit('Signed out','Worker portal logout');localStorage.removeItem(SESSION);location.href='../index.html';};
  }
  function visibleAnnouncements(){
    return (db.announcements||[]).filter(a=>{
      const audience=a.audience||'all';
      const audienceOk=audience==='all'||audience==='workers';
      return audienceOk&&(!a.branchId||a.branchId===worker.branchId);
    }).sort((a,b)=>new Date(b.createdAt||b.publishedAt||0)-new Date(a.createdAt||a.publishedAt||0));
  }
  function idCardMarkup(){
    const name=worker.fullName||worker.username||'Church Worker';
    const branchName=branch?.name||'Not assigned';
    const contact=[worker.phone,worker.email].filter(Boolean).join(' · ');
    const locationLabel=worker.locationLabel||worker.address||[worker.street,worker.town,worker.state,worker.country].filter(Boolean).join(', ')||'Not provided';
    const place=v=>v||'Not provided';
    return `<div class="wp-idcard-wrap">
      <div class="wp-idcard-front">
        <div class="wp-idcard-head"><img src="../assets/church-logo.jpg" alt="Church logo"><span><b>THE LATTER DAY CHURCH OF CHRIST</b><small>OFFICIAL WORKER IDENTIFICATION</small></span></div>
        <div class="wp-idcard-front-body"><div class="wp-idcard-photo">${photo?`<img src="${esc(photo)}" alt="${esc(name)}">`:`<span>${esc(initials)}</span>`}</div><div class="wp-idcard-info"><h2>${esc(name)}</h2><strong class="wp-id-number">${esc(worker.workerId||'ID PENDING')}</strong><p>${esc(worker.role||'Worker')} · ${esc(worker.department||'')}</p><p>${esc(branchName)}</p><p>${esc(contact||'Contact not provided')}</p><span class="wp-id-status">${esc(worker.status||'active')}</span></div></div>
        <div class="wp-idcard-foot"><span>For official church service only</span><span>Issued ${esc(fmtDate(worker.createdAt))}</span></div>
      </div>
      <div class="wp-idcard-back">
        <div class="wp-idcard-head"><img src="../assets/church-logo.jpg" alt="Church logo"><span><b>WORKER RECORD DETAILS</b><small>THE LATTER DAY CHURCH OF CHRIST</small></span></div>
        <div class="wp-id-back-grid">
          <div><small>Date of birth</small><b>${esc(fmtDate(worker.dateOfBirth))}</b></div>
          <div><small>Marital status</small><b>${esc(place(worker.maritalStatus))}</b></div>
          <div><small>Username</small><b>@${esc(place(worker.username))}</b></div>
          <div><small>Phone</small><b>${esc(place(worker.phone))}</b></div>
          <div><small>Email</small><b>${esc(place(worker.email))}</b></div>
          <div><small>Worker ID</small><b>${esc(place(worker.workerId))}</b></div>
          <div><small>Country</small><b>${esc(place(worker.country))}</b></div>
          <div><small>State / Province</small><b>${esc(place(worker.state))}</b></div>
          <div><small>LGA / District</small><b>${esc(place(worker.localGovernment))}</b></div>
          <div><small>Town / Village</small><b>${esc(place(worker.town))}</b></div>
          <div><small>Street</small><b>${esc(place(worker.street))}</b></div>
          <div><small>Postal code</small><b>${esc(place(worker.postalCode))}</b></div>
          <div class="wide"><small>Address / selected location</small><b>${esc(locationLabel)}</b></div>
          <div class="wide"><small>Emergency contact</small><b>${esc(place(worker.emergencyContact))}</b></div>
          <div><small>Record status</small><b>${esc(place(worker.status||'active'))}</b></div>
          <div><small>Joined</small><b>${esc(fmtDate(worker.createdAt))}</b></div>
        </div>
        <div class="wp-idcard-foot"><span>Present this card when requested</span><span>Branch: ${esc(branchName)}</span></div>
      </div>
    </div>`;
  }
  function renderOverview(){
    const announcements=visibleAnnouncements().slice(0,3),r=role();
    shell(`${pageHead('WORKER DASHBOARD','Your church workspace','Your details, ministry responsibilities and church updates in one place.')}
      <section class="wp-welcome-banner"><div><span class="wp-eyebrow">${esc(greeting().toUpperCase())}</span><h2>Welcome, ${esc(worker.fullName||worker.username)}</h2><p>Thank you for serving The Latter Day Church of Christ. Your assigned role is <b>${esc(worker.role||'not assigned')}</b>.</p></div><div class="wp-welcome-avatar">${photo?`<img src="${esc(photo)}" alt="Profile picture">`:`<span>${esc(initials)}</span>`}</div></section>
      <div class="wp-metric-grid"><article><span>Worker ID</span><strong>${esc(worker.workerId||'Pending')}</strong></article><article><span>Account status</span><strong class="status-text">${esc(worker.status||'active')}</strong></article><article><span>Department</span><strong>${esc(worker.department||'Not assigned')}</strong></article><article><span>Church branch</span><strong>${esc(branch?.name||'Not assigned')}</strong></article></div>
      <div class="wp-shortcuts">
        <a href="my-profile.html"><span>◉</span><b>My profile</b><small>View your information and request updates</small></a>
        <a href="worker-roles.html"><span>▤</span><b>Worker roles & duties</b><small>Explore the role catalogue</small></a>
        <a href="announcements.html"><span>▣</span><b>Announcements</b><small>Read official church notices</small></a>
        <a href="my-job-description.html"><span>♧</span><b>My job description</b><small>Read your assigned duties</small></a>
        <a href="update-church-attendance.html" class="${!isPastor||worker.status!=='active'?'disabled':''}"><span>✓</span><b>Update Church attendance</b><small>${isPastor&&worker.status==='active'?'Submit service attendance for your branch':'Available to active pastors'}</small></a>
        <a href="id-card.html"><span>▣</span><b>My worker ID card</b><small>View and print your generated card</small></a>
      </div>
      <div class="wp-dashboard-bottom"><section class="wp-panel"><div class="wp-panel-title"><h2>Latest announcements</h2><a href="announcements.html">View all</a></div>${announcements.length?announcements.map(a=>`<article class="wp-announcement-preview"><small>${esc(fmtDate(a.createdAt||a.publishedAt))}</small><b>${esc(a.title)}</b><p>${esc(a.body)}</p></article>`).join(''):'<p class="wp-muted">There are no new announcements for your account.</p>'}</section><section class="wp-panel"><div class="wp-panel-title"><h2>Your assigned role</h2><a href="my-job-description.html">Read duties</a></div><h3>${esc(r?.name||worker.role||'Not assigned')}</h3><p>${esc(r?.purpose||'Your role information will appear here.')}</p><a class="wp-primary" href="id-card.html">View generated worker ID card</a></section></div>`);
  }
  function renderProfile(){
    const pending=db.profileChangeRequests.find(r=>r.workerId===worker.id&&r.status==='pending');
    shell(`${pageHead('PERSONAL ACCOUNT','My profile','Your details are shown from your approved worker record. Requested updates require approval.')}
      <section class="wp-panel wp-profile-summary"><div class="wp-profile-photo">${photo?`<img src="${esc(photo)}" alt="Profile picture">`:`<span>${esc(initials)}</span>`}</div><div><h2>${esc(worker.fullName||worker.username)}</h2><p>@${esc(worker.username)} · ${esc(worker.email||'')}</p><span class="wp-status-pill">${esc(worker.status||'active')}</span></div></section>
      <section class="wp-panel"><h2>Current worker information</h2><div class="wp-detail-grid">${[
        ['Worker ID',worker.workerId],['Full name',worker.fullName],['Username',`@${worker.username}`],['Email',worker.email],['Phone',worker.phone],['Role',worker.role],['Department',worker.department],['Branch',branch?.name],['Date of birth',fmtDate(worker.dateOfBirth)],['Marital status',worker.maritalStatus],['Address',worker.address||[worker.street,worker.town,worker.state,worker.country].filter(Boolean).join(', ')],['Emergency contact',worker.emergencyContact]
      ].map(([k,v])=>`<div><small>${esc(k)}</small><b>${esc(v||'Not provided')}</b></div>`).join('')}</div></section>
      <section class="wp-panel"><h2>Request a profile update</h2><p class="wp-muted">Your current details remain active until an authorized reviewer approves the request.</p>${pending?`<div class="wp-warning">You already have a profile update request awaiting review (submitted ${esc(fmtDate(pending.submittedAt))}). Please wait for the decision before submitting another.</div>`:`<form id="wpProfileForm" class="wp-form"><div class="wp-form-grid"><label>Username<input name="username" value="${esc(worker.username)}" minlength="3" maxlength="32" required></label><label>Full name<input name="fullName" value="${esc(worker.fullName||'')}" required></label><label>Gmail / email address<input name="email" type="email" value="${esc(worker.email||'')}" required></label><label>New profile picture (optional)<input name="photo" type="file" accept="image/png,image/jpeg,image/webp"></label></div><p class="wp-muted">The new profile photo is activated only after approval.</p><button class="wp-primary" type="submit">Submit update for approval</button><p id="wpProfileFeedback" class="wp-feedback" role="status"></p></form>`}</section>
      <section class="wp-panel"><h2>Previous profile update requests</h2><div class="wp-request-list">${db.profileChangeRequests.filter(r=>r.workerId===worker.id).sort((a,b)=>new Date(b.submittedAt)-new Date(a.submittedAt)).map(r=>`<article><b>${esc(r.status||'pending')} · ${esc(fmtDate(r.submittedAt))}</b><small>${esc(r.reviewerNote||'Awaiting administrator review')}</small></article>`).join('')||'<p class="wp-muted">No profile updates have been requested.</p>'}</div></section>`);
    const form=$('#wpProfileForm');if(!form)return;
    form.onsubmit=async e=>{
      e.preventDefault();const fd=new FormData(form),username=String(fd.get('username')||'').trim(),fullName=String(fd.get('fullName')||'').trim(),email=String(fd.get('email')||'').trim(),file=fd.get('photo'),feedback=$('#wpProfileFeedback');
      if(username.length<3||!fullName||!email){feedback.textContent='Enter a valid username, full name and email.';return;}
      if(db.users.some(u=>u.id!==worker.id&&(String(u.username||'').toLowerCase()===username.toLowerCase()||String(u.email||'').toLowerCase()===email.toLowerCase()))){feedback.textContent='That username or email is already used by another account.';return;}
      if(db.profileChangeRequests.some(r=>r.workerId===worker.id&&r.status==='pending')){feedback.textContent='A request is already awaiting review.';return;}
      let profilePhotoData=null;if(file&&file.size){try{profilePhotoData=await imageFileToDataUrl(file);}catch(err){feedback.textContent=err.message;return;}}
      if(username===worker.username&&fullName===(worker.fullName||'')&&email===worker.email&&!profilePhotoData){feedback.textContent='No changes were entered.';return;}
      const request={id:`profile-request-${crypto.randomUUID?.()||Date.now()}`,workerId:worker.id,submittedBy:worker.id,proposed:{username,fullName,email,profilePhotoData},previous:{username:worker.username,fullName:worker.fullName||'',email:worker.email||''},status:'pending',submittedAt:new Date().toISOString()};
      db.profileChangeRequests.unshift(request);if(save()){audit('Worker profile change requested',`${worker.username}: profile update submitted for approval`);feedback.textContent='Your update request has been sent. Your existing profile remains active until approval.';form.remove();}
    };
  }
  async function imageFileToDataUrl(file){
    if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error('Choose a JPG, PNG or WEBP image.');
    if(file.size>5*1024*1024)throw new Error('Image must be 5 MB or smaller.');
    const raw=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the selected image.'));reader.readAsDataURL(file);});
    const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('The selected image could not be opened.'));im.src=raw;});
    const scale=Math.min(1,640/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/webp',0.84);
  }
  function renderRoles(){
    const rows=(db.roles||[]).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name)));
    shell(`${pageHead('CHURCH ROLE LIBRARY','Worker roles & duties','Browse the church role catalogue and read the responsibilities attached to each position.')}<div class="wp-toolbar"><input id="wpRoleSearch" type="search" placeholder="Search worker roles…"><span>${rows.length} roles</span></div><div class="wp-role-grid">${rows.map(r=>`<article class="wp-role-card"><h2>${esc(r.name)}</h2><p>${esc(r.purpose||'')}</p><details><summary>Read duties and standards</summary>${roleMarkup(r)}</details><a href="${rolePdf(r)}" target="_blank" rel="noopener" class="wp-secondary-link">Download job description PDF</a></article>`).join('')}</div>`);
    $('#wpRoleSearch').oninput=e=>{$$('.wp-role-card').forEach(c=>c.hidden=!c.textContent.toLowerCase().includes(e.target.value.toLowerCase()));};
  }
  function renderAnnouncements(){
    const items=visibleAnnouncements();
    shell(`${pageHead('CHURCH COMMUNICATION','Announcements','Official notices shared with workers by church administration.')}<div class="wp-announcement-list">${items.length?items.map(a=>{const read=(a.readBy||[]).includes(worker.id);return `<article class="wp-panel"><div class="wp-announcement-meta">${esc(fmtDate(a.createdAt||a.publishedAt))} · ${esc(a.createdBy||'Church administration')}</div><h2>${esc(a.title)}</h2><p>${esc(a.body).replace(/\n/g,'<br>')}</p>${a.branchId?'<small>Branch-specific notice</small>':''}<div class="wp-announcement-actions"><span class="wp-status-pill">${read?'Read':'Unread'}</span><button class="wp-secondary" data-read-announcement="${esc(a.id)}">${read?'Mark unread':'Mark as read'}</button></div></article>`;}).join(''):'<div class="wp-panel"><p class="wp-muted">There are currently no announcements for your account.</p></div>'}</div>`);
    $$('[data-read-announcement]').forEach(b=>b.onclick=()=>{const a=db.announcements.find(x=>x.id===b.dataset.readAnnouncement);if(!a)return;a.readBy=a.readBy||[];if(a.readBy.includes(worker.id))a.readBy=a.readBy.filter(x=>x!==worker.id);else a.readBy.push(worker.id);save();renderAnnouncements();});
  }
  function renderMyJob(){
    const r=role();
    shell(`${pageHead('MY RESPONSIBILITIES','My job description','Read the full duties and standards for your assigned worker role.')}<section class="wp-panel wp-job-panel"><div class="wp-job-top"><div><span class="wp-eyebrow">YOUR ASSIGNED ROLE</span><h2>${esc(worker.role||'Role not assigned')}</h2><p>${esc(worker.department||'Department not assigned')} · ${esc(branch?.name||'Branch not assigned')}</p></div>${r?`<a class="wp-secondary-link" href="${rolePdf(r)}" target="_blank" rel="noopener">Download PDF</a>`:''}</div><div class="wp-job-scroll" id="wpJobScroll">${roleMarkup(r)}</div><div class="wp-job-ack">${worker.roleAcknowledgedAt?`You acknowledged this role on ${esc(fmtDate(worker.roleAcknowledgedAt))}.`:'Read the description to the bottom, then acknowledge it.'}</div>${!worker.roleAcknowledgedAt?'<label class="wp-check-row"><input id="wpJobAckCheck" type="checkbox" disabled> I have read and understood my job description.</label><button id="wpJobAckButton" class="wp-primary" disabled>Acknowledge job description</button>':''}</section>`);
    if(!worker.roleAcknowledgedAt){const panel=$('#wpJobScroll'),check=$('#wpJobAckCheck'),btn=$('#wpJobAckButton');const unlock=()=>{check.disabled=false;};if(panel.scrollHeight<=panel.clientHeight+4)unlock();panel.addEventListener('scroll',()=>{if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-8)unlock();});check.onchange=()=>btn.disabled=!check.checked;btn.onclick=()=>{if(!check.checked)return;worker.roleAcknowledgedAt=new Date().toISOString();save();audit('Worker acknowledged job description',`${worker.username}: ${worker.role}`);renderMyJob();};}
  }
  function renderIdCard(){
    shell(`${pageHead('IDENTIFICATION','My worker ID card','Your card is generated automatically from your approved worker information. Pending profile changes are not shown until approved.')}<div class="wp-idcard-actions"><button class="wp-primary" id="wpPrintCard">Print / Save as PDF</button><span>Choose “Save as PDF” in your browser’s print options.</span></div>${idCardMarkup()}<p class="wp-muted">If your name, photo, role, department or branch is incorrect, submit a profile update request or contact church administration. The card reflects the latest approved record.</p>`);
    $('#wpPrintCard').onclick=()=>window.print();
  }
  function renderAttendanceShell(){
    shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Submit attendance for a service at your assigned branch. Only active workers with a Pastor role can submit a report.')}<div id="churchAttendanceRoot"><div class="wp-panel"><p class="wp-muted">Loading your attendance form…</p></div></div>`);
  }
  switch(page){
    case 'overview':renderOverview();break;
    case 'my-profile':renderProfile();break;
    case 'worker-roles':renderRoles();break;
    case 'announcements':renderAnnouncements();break;
    case 'my-job-description':renderMyJob();break;
    case 'id-card':renderIdCard();break;
    case 'attendance':renderAttendanceShell();break;
    default:renderOverview();
  }
})();
