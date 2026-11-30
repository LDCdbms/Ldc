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
  const localToday=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const greeting=()=>{const h=new Date().getHours();return h<12?'Good morning':h<17?'Good afternoon':'Good evening';};
  let db=null,session=null,worker=null;
  try{db=JSON.parse(localStorage.getItem(STORE)||'null');session=JSON.parse(localStorage.getItem(SESSION)||'null');}catch(e){db=null;session=null;}
  const blocked=['suspended','inactive','transferred','retired','sacked','resigned','terminated','deleted'];
  if(!db||!Array.isArray(db.users)||!session||session.portal!=='worker'||!session.userId){location.replace('../index.html');return;}
  worker=db.users.find(u=>u.id===session.userId&&!u.isAdmin&&!u.isOwner);
  if(!worker||blocked.includes(String(worker.status||'').toLowerCase())){localStorage.removeItem(SESSION);location.replace('../index.html');return;}
  db.profileChangeRequests=db.profileChangeRequests||[];db.announcements=db.announcements||[];db.audit=db.audit||[];
  db.eventsCalendar=db.eventsCalendar||[];db.eventCalendarNotifications=db.eventCalendarNotifications||[];db.churchMembers=db.churchMembers||[];db.membershipHistory=db.membershipHistory||[];db.membershipTransfers=db.membershipTransfers||[];db.churchAttendanceSubmissions=db.churchAttendanceSubmissions||[];db.ownerNotifications=db.ownerNotifications||[];db.ownerMessages=db.ownerMessages||[];
  const normalizedWorkerRole=String(worker.role||'').trim().toLowerCase().replace(/\s+/g,' ');
  const isPastor=['pastor','assistant pastor','assistance pastor'].includes(normalizedWorkerRole);
  const activeWorkerAssignment=(db.workerAssignments||[]).filter(a=>a.workerId===worker.id&&(a.status==='active'||a.assignmentStatus==='active'||a.assignment_status==='active')).sort((a,b)=>String(b.startDate||b.start_date||'').localeCompare(String(a.startDate||a.start_date||'')))[0]||null;
  const workerBranchId=activeWorkerAssignment?.branchId||activeWorkerAssignment?.branch_id||worker.branchId||null;
  const branch=(db.branches||[]).find(b=>b.id===workerBranchId)||null;
  const photo=worker.profilePhotoData||worker.profilePhoto||worker.photoData||'';
  const initials=String(worker.fullName||worker.username||'LDC').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'LDC';
  const nav=[
    ['overview','▦','Overview','overview.html'],
    ['my-profile','◉','My profile','my-profile.html'],
    ['worker-roles','▤','Worker roles & duties','worker-roles.html'],
    ['announcements','▣','Announcements','announcements.html'],
    ['my-job-description','♧','My job description','my-job-description.html'],
    ['update-church-attendance','✓','Update Church attendance','update-church-attendance.html'],
    ['id-card','▣','My worker ID card','id-card.html'],
    ['membership-registration','♙','Membership Registration','membership-registration.html'],
    ['branch-membership-overview','▦','Branch Membership Overview','branch-membership-overview.html'],
    ['message-admin-owner','✉','Message Admin Owner','message-admin-owner.html'],
    ['events-program-calendar','🗓','Events & Program Calendar','events-program-calendar.html']
  ];
  function eventRows(){return (db.eventsCalendar||[]).filter(e=>e.status==='published').sort((a,b)=>String(a.startDate).localeCompare(String(b.startDate)));}
  function eventReminderState(ev){const t=localToday(),start=String(ev.startDate||''),end=String(ev.endDate||ev.startDate||''),d=new Date(`${start}T00:00:00`);d.setDate(d.getDate()-14);const from=d.toISOString().slice(0,10);if(t<from||t>end)return null;const days=Math.round((new Date(`${start}T00:00:00`)-new Date(`${t}T00:00:00`))/86400000);return {days,live:t>=start};}
  function eventCards(){const rows=eventRows().filter(e=>String(e.endDate||e.startDate)>=localToday()).slice(0,6),reminders=eventRows().map(e=>({e,state:eventReminderState(e)})).filter(x=>x.state);return `<section class="ldc-event-dashboard-wide"><div class="ldc-event-head"><div><span class="ldc-event-eyebrow">THE LATTER DAY CHURCH OF CHRIST</span><h2>Events & Program Calendar</h2><p>Upcoming church programmes and dashboard reminders.</p></div><a class="ldc-event-link" href="events-program-calendar.html">View full calendar →</a></div>${reminders.length?`<div class="ldc-event-reminders">${reminders.map(({e,state})=>`<article class="ldc-event-reminder"><b>${esc(e.title)}</b><span>${state.live?'Program is currently underway':state.days===0?'Starts today':`Starts in ${state.days} day${state.days===1?'':'s'}`}</span><small>${esc(fmtDate(e.startDate))} – ${esc(fmtDate(e.endDate||e.startDate))} · ${esc(e.venue||'Venue to be announced')}</small></article>`).join('')}</div>`:''}<div class="ldc-event-upcoming">${rows.length?rows.map(e=>`<article><time>${esc(fmtDate(e.startDate))}</time><div><b>${esc(e.title)}</b><small>${esc(e.eventType||'Church programme')} · ${esc(e.venue||'Venue to be announced')}</small></div><span>Published</span></article>`).join(''):'<p class="ldc-event-empty">No published church programmes are scheduled yet.</p>'}</div></section>`;}
  function downloadEvents(format='ics'){const rows=eventRows();let text='',mime='',name='ldc-events-program-calendar';if(format==='csv'){text=[['Title','Type','Start date','End date','Start time','End time','Venue','Description'],...rows.map(e=>[e.title,e.eventType,e.startDate,e.endDate,e.startTime,e.endTime,e.venue,e.description])].map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n');mime='text/csv;charset=utf-8';name+='.csv';}else{const dt=(prop,d,t,isEnd=false)=>{let day=String(d||'').replaceAll('-','');if(!t&&isEnd){const x=new Date(`${d}T00:00:00`);x.setDate(x.getDate()+1);day=`${x.getFullYear()}${String(x.getMonth()+1).padStart(2,'0')}${String(x.getDate()).padStart(2,'0')}`;}return t?`${prop}:${day}T${String(t).replace(':','')}00`:`${prop};VALUE=DATE:${day}`;};text=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//LDC//Church Events Calendar//EN','CALSCALE:GREGORIAN',...rows.flatMap(e=>['BEGIN:VEVENT',`UID:${e.id}@ldc-church`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'')}`,dt('DTSTART',e.startDate,e.startTime),dt('DTEND',e.endDate||e.startDate,e.endTime,!e.endTime),`SUMMARY:${String(e.title||'').replace(/[\\;,]/g,' ')}`,`DESCRIPTION:${String(e.description||'').replace(/\n/g,'\\n').replace(/[;,]/g,' ')}`,`LOCATION:${String(e.venue||'').replace(/[;,]/g,' ')}`,'END:VEVENT']),'END:VCALENDAR'].join('\r\n');mime='text/calendar;charset=utf-8';name+='.ics';}const blob=new Blob([text],{type:mime}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);audit('Events calendar downloaded',name);}
  function recordWorkerEventReminders(){const day=localToday();let changed=false;eventRows().forEach(ev=>{if(!eventReminderState(ev))return;const exists=db.eventCalendarNotifications.some(n=>n.recipientId===worker.id&&n.eventId===ev.id&&n.notificationType==='event_reminder'&&String(n.reminderDate||'')===day);if(!exists){db.eventCalendarNotifications.unshift({id:`event-reminder-${globalThis.crypto?.randomUUID?.()||Date.now()}`,eventId:ev.id,recipientId:worker.id,notificationType:'event_reminder',reminderDate:day,createdAt:new Date().toISOString(),isRead:false});changed=true;}});if(changed)save();}
  function playWorkerGreeting(){if(!('speechSynthesis' in window)||!window.SpeechSynthesisUtterance){alert('Audio greeting is not supported in this browser.');return;}const h=new Date().getHours(),hello=h<12?'Good morning':h<17?'Good afternoon':'Good evening';const speech=new SpeechSynthesisUtterance(`${hello}, ${worker.fullName||worker.username}. Welcome to The Latter Day Church of Christ Workers Portal. Thank you for serving.`);speech.lang='en-NG';speech.rate=0.92;const voices=speechSynthesis.getVoices();speech.voice=voices.find(v=>/^en-NG/i.test(v.lang))||voices.find(v=>/^en-GB/i.test(v.lang))||voices.find(v=>/^en/i.test(v.lang))||null;speechSynthesis.cancel();speechSynthesis.speak(speech);}
  function tryAutoWorkerGreeting(){try{if(!session?.signedInAt||session.greetingAutoAttemptedAt)return;if(Date.now()-new Date(session.signedInAt).getTime()>180000)return;session.greetingAutoAttemptedAt=new Date().toISOString();localStorage.setItem(SESSION,JSON.stringify(session));setTimeout(()=>{try{playWorkerGreeting();}catch(_){ }},450);}catch(_){}}
  function save(){try{localStorage.setItem(STORE,JSON.stringify(db));return true;}catch(e){alert('This browser could not save your changes. Please contact church administration.');return false;}}
  function audit(action,details){db.audit.unshift({at:new Date().toISOString(),actor:worker.username,action,details});db.audit=db.audit.slice(0,1000);save();}
  function notifyOwner(type,title,message,relatedType,relatedId,branchId){const owner=db.users.find(u=>u.isOwner&&u.status!=='suspended');if(!owner)return null;const existing=db.ownerNotifications.find(n=>n.recipientId===owner.id&&n.relatedType===relatedType&&n.relatedId===relatedId);const row={...(existing||{id:`owner-notice-${globalThis.crypto?.randomUUID?.()||Date.now()}`}),recipientId:owner.id,type,title,message,relatedType,relatedId,branchId,createdBy:worker.id,createdByName:worker.fullName||worker.username,createdAt:new Date().toISOString(),isRead:false,readAt:null};if(existing)Object.assign(existing,row);else db.ownerNotifications.unshift(row);return row;}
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
      <aside class="wp-sidebar" id="wpSidebar">
        <a class="wp-brand" href="overview.html"><img src="../assets/church-logo.jpg" alt="The Latter Day Church of Christ logo"><span><b>The Latter Day Church of Christ</b><small>Workers Portal</small></span></a>
        <div class="wp-sidebar-caption">MY WORKSPACE</div>
        <nav class="wp-nav" aria-label="Worker dashboard navigation">
          ${nav.filter(([id])=>!['membership-registration','branch-membership-overview','message-admin-owner'].includes(id)||isPastor).map(([id,icon,label,url])=>{
            const isAttendance=id==='update-church-attendance';
            const disabled=isAttendance&&(!isPastor||worker.status!=='active');
            return `<a class="wp-nav-link ${page===id?'active':''} ${disabled?'disabled':''}" href="${url}" ${disabled?'aria-disabled="true" title="Church attendance submission is available to active pastors."':''}><span class="wp-nav-icon">${icon}</span><span>${label}</span>${isAttendance&&!isPastor?'<small class="wp-nav-note">Pastors only</small>':''}</a>`;
          }).join('')}
        </nav>
        <div class="wp-sidebar-foot"><span class="wp-mini-avatar">${esc(initials)}</span><span><b>${esc(worker.fullName||worker.username)}</b><small>${esc(worker.workerId||'Worker account')}</small></span></div>
      </aside>
      <div class="wp-main">
        <header class="wp-topbar"><button class="wp-menu-toggle" id="wpMenuToggle" aria-label="Open menu">☰</button><div class="wp-topbar-title"><span>WORKER PORTAL</span><strong>${esc(pageLabel())}</strong></div><div class="wp-topbar-user"><span>${esc(welcome)}</span><button type="button" class="wp-audio-greeting" id="wpAudioGreeting" title="Play welcome greeting">🔊 Greeting</button><button type="button" class="wp-logout" id="wpLogout">Log out</button></div></header>
        <main class="wp-content">${content}<footer class="wp-footer">© The Latter Day Church of Christ · Workers & Ministry Database</footer></main>
      </div>`;
    $('#wpMenuToggle').onclick=()=>$('#wpSidebar').classList.toggle('open');
    $('#wpAudioGreeting')?.addEventListener('click',playWorkerGreeting);
    tryAutoWorkerGreeting();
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
      ${eventCards()}
      <section class="wp-welcome-banner"><div><span class="wp-eyebrow">${esc(greeting().toUpperCase())}</span><h2>Welcome, ${esc(worker.fullName||worker.username)}</h2><p>Thank you for serving The Latter Day Church of Christ. Your assigned role is <b>${esc(worker.role||'not assigned')}</b>.</p></div><div class="wp-welcome-avatar">${photo?`<img src="${esc(photo)}" alt="Profile picture">`:`<span>${esc(initials)}</span>`}</div></section>
      <div class="wp-metric-grid"><article><span>Worker ID</span><strong>${esc(worker.workerId||'Pending')}</strong></article><article><span>Account status</span><strong class="status-text">${esc(worker.status||'active')}</strong></article><article><span>Department</span><strong>${esc(worker.department||'Not assigned')}</strong></article><article><span>Church branch</span><strong>${esc(branch?.name||'Not assigned')}</strong></article></div>
      <div class="wp-shortcuts">
        <a href="my-profile.html"><span>◉</span><b>My profile</b><small>View your information and request updates</small></a>
        <a href="worker-roles.html"><span>▤</span><b>Worker roles & duties</b><small>Explore the role catalogue</small></a>
        <a href="announcements.html"><span>▣</span><b>Announcements</b><small>Read official church notices</small></a>
        <a href="my-job-description.html"><span>♧</span><b>My job description</b><small>Read your assigned duties</small></a>
        <a href="update-church-attendance.html" class="${!isPastor||worker.status!=='active'?'disabled':''}"><span>✓</span><b>Update Church attendance</b><small>${isPastor&&worker.status==='active'?'Submit service attendance for your branch':'Available to active pastors'}</small></a>
        <a href="id-card.html"><span>▣</span><b>My worker ID card</b><small>View and print your generated card</small></a>
        ${isPastor?'<a href="membership-registration.html"><span>♙</span><b>Membership Registration</b><small>Register and update members in your assigned branch</small></a><a href="branch-membership-overview.html"><span>▦</span><b>Branch Membership Overview</b><small>View active, fluctuating and former members</small></a><a href="message-admin-owner.html"><span>✉</span><b>Message Admin Owner 1</b><small>Send a private message to church leadership</small></a>':''}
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
  function renderEventsCalendar(){const rows=eventRows().filter(e=>String(e.endDate||e.startDate)>=localToday());const reminders=eventRows().map(e=>({e,state:eventReminderState(e)})).filter(x=>x.state);shell(`${pageHead('CHURCH PROGRAMMES','THE LATTER DAY CHURCH OF CHRIST EVENTS AND PROGRAM CALENDAR','View published church events, programme details and automatic dashboard reminders.')}<section class="ldc-event-dashboard-wide"><div class="ldc-event-head"><div><span class="ldc-event-eyebrow">OFFICIAL CHURCH CALENDAR</span><h2>Church-wide events and programmes</h2><p>Published by church administration for workers and administrators.</p></div></div>${reminders.length?`<div class="ldc-event-reminders">${reminders.map(({e,state})=>`<article class="ldc-event-reminder"><b>${esc(e.title)}</b><span>${state.live?'Currently underway':state.days===0?'Starts today':`Starts in ${state.days} days`}</span><small>${esc(fmtDate(e.startDate))} – ${esc(fmtDate(e.endDate||e.startDate))} · ${esc(e.venue||'')}</small><p>${esc(e.description||'')}</p></article>`).join('')}</div>`:''}<div class="ldc-event-downloads"><button id="wpDownloadEventsICS" class="wp-primary">Download calendar (.ics)</button><button id="wpDownloadEventsCSV" class="wp-secondary">Download calendar (.csv)</button><button id="wpPrintEvents" class="wp-secondary">Print / Save as PDF</button></div><div class="ldc-event-upcoming">${rows.length?rows.map(e=>`<article><time>${esc(fmtDate(e.startDate))}${e.endDate&&e.endDate!==e.startDate?` – ${esc(fmtDate(e.endDate))}`:''}</time><div><b>${esc(e.title)}</b><small>${esc(e.eventType||'Church program')} · ${esc(e.venue||'Venue to be announced')}</small><p>${esc(e.description||'')}</p></div><span>Published</span></article>`).join(''):'<p class="ldc-event-empty">No upcoming programmes have been published.</p>'}</div></section>`);$('#wpDownloadEventsICS')?.addEventListener('click',()=>downloadEvents('ics'));$('#wpDownloadEventsCSV')?.addEventListener('click',()=>downloadEvents('csv'));$('#wpPrintEvents')?.addEventListener('click',()=>window.print());}
  function renderMyJob(){
    const r=role();
    shell(`${pageHead('MY RESPONSIBILITIES','My job description','Read the full duties and standards for your assigned worker role.')}<section class="wp-panel wp-job-panel"><div class="wp-job-top"><div><span class="wp-eyebrow">YOUR ASSIGNED ROLE</span><h2>${esc(worker.role||'Role not assigned')}</h2><p>${esc(worker.department||'Department not assigned')} · ${esc(branch?.name||'Branch not assigned')}</p></div>${r?`<a class="wp-secondary-link" href="${rolePdf(r)}" target="_blank" rel="noopener">Download PDF</a>`:''}</div><div class="wp-job-scroll" id="wpJobScroll">${roleMarkup(r)}</div><div class="wp-job-ack">${worker.roleAcknowledgedAt?`You acknowledged this role on ${esc(fmtDate(worker.roleAcknowledgedAt))}.`:'Read the description to the bottom, then acknowledge it.'}</div>${!worker.roleAcknowledgedAt?'<label class="wp-check-row"><input id="wpJobAckCheck" type="checkbox" disabled> I have read and understood my job description.</label><button id="wpJobAckButton" class="wp-primary" disabled>Acknowledge job description</button>':''}</section>`);
    if(!worker.roleAcknowledgedAt){const panel=$('#wpJobScroll'),check=$('#wpJobAckCheck'),btn=$('#wpJobAckButton');const unlock=()=>{check.disabled=false;};if(panel.scrollHeight<=panel.clientHeight+4)unlock();panel.addEventListener('scroll',()=>{if(panel.scrollTop+panel.clientHeight>=panel.scrollHeight-8)unlock();});check.onchange=()=>btn.disabled=!check.checked;btn.onclick=()=>{if(!check.checked)return;worker.roleAcknowledgedAt=new Date().toISOString();save();audit('Worker acknowledged job description',`${worker.username}: ${worker.role}`);renderMyJob();};}
  }
  function renderIdCard(){
    shell(`${pageHead('IDENTIFICATION','My worker ID card','Your card is generated automatically from your approved worker information. Pending profile changes are not shown until approved.')}<div class="wp-idcard-actions"><button class="wp-primary" id="wpPrintCard">Print / Save as PDF</button><span>Choose “Save as PDF” in your browser’s print options.</span></div>${idCardMarkup()}<p class="wp-muted">If your name, photo, role, department or branch is incorrect, submit a profile update request or contact church administration. The card reflects the latest approved record.</p>`);
    $('#wpPrintCard').onclick=()=>window.print();
  }
  function memberBranchName(id){const b=(db.branches||[]).find(x=>x.id===id);return b?.name||b?.branch_name||'Unknown branch';}
  function memberPhoneKey(v){return String(v||'').replace(/\D/g,'');}
  function makeMemberNumber(){
    const year=new Date().getFullYear();
    const seq=(db.churchMembers||[]).reduce((max,m)=>{const n=Number(String(m.membershipNumber||'').split('-').pop());return Number.isFinite(n)?Math.max(max,n):max;},0)+1;
    return `LDC-MBR-${year}-${String(seq).padStart(6,'0')}`;
  }
  function memberHistoryEvent(member,type,details={}){
    db.membershipHistory.unshift({id:`membership-history-${crypto.randomUUID?.()||Date.now()}`,memberId:member.id,membershipNumber:member.membershipNumber,type,branchId:member.branchId,actorId:worker.id,actorName:worker.fullName||worker.username,actorRole:worker.role,eventAt:new Date().toISOString(),details,...details});
  }
  function memberStatusPill(status){const s=String(status||'active').toLowerCase(),labels={active:'Active',left:'Left',fluctuating:'Fluctuating',in_school:'In school',travelled_relocated:'Travelled / relocated',passway:'Passway'};return `<span class="wp-member-status ${esc(s)}">${esc(labels[s]||s.replaceAll('_',' '))}</span>`;}
  function membershipRows(rows){
    if(!rows.length)return '<div class="wp-panel"><p class="wp-muted">No members have been registered in this branch yet.</p></div>';
    return `<div class="wp-member-table-wrap"><table class="wp-member-table"><thead><tr><th>Member</th><th>Membership ID</th><th>Phone</th><th>Status</th><th>Registered</th><th>Actions</th></tr></thead><tbody>${rows.map(m=>`<tr>
      <td><div class="wp-member-name-cell">${m.profilePhotoData?`<img class="wp-member-avatar" src="${esc(m.profilePhotoData)}" alt="">`:`<span class="wp-member-avatar wp-member-avatar-empty">${esc(String(m.fullName||'M').slice(0,1).toUpperCase())}</span>`}<div><b>${esc(m.fullName)}</b><small>${esc(m.occupation||'Occupation not provided')}</small></div></div></td><td>${esc(m.membershipNumber)}</td><td>${esc(m.phone)}</td><td>${memberStatusPill(m.status)}</td><td>${esc(fmtDate(m.registeredAt))}</td>
      <td><div class="wp-member-actions"><button class="wp-secondary" data-member-edit="${esc(m.id)}">Edit details</button><select data-member-status-select="${esc(m.id)}" aria-label="Change membership status">${[['active','Active'],['left','Left'],['fluctuating','Fluctuating'],['in_school','In school'],['travelled_relocated','Travelled / relocated'],['passway','Passway']].map(([v,l])=>`<option value="${v}" ${m.status===v?'selected':''}>${l}</option>`).join('')}</select><button class="wp-secondary" data-member-save-status="${esc(m.id)}">Update status</button>${(db.branches||[]).filter(b=>b.id!==m.branchId&&(b.status||b.branch_status||'active')==='active').length?`<select data-member-transfer-target="${esc(m.id)}" aria-label="Select transfer branch"><option value="">Transfer to branch…</option>${(db.branches||[]).filter(b=>b.id!==m.branchId&&(b.status||b.branch_status||'active')==='active').map(b=>`<option value="${esc(b.id)}">${esc(b.name||b.branch_name)}</option>`).join('')}</select><button class="wp-secondary" data-member-transfer="${esc(m.id)}">Request transfer</button>`:''}</div></td>
    </tr>`).join('')}</tbody></table></div>`;
  }
  function renderMembershipRegistration(){
    if(!isPastor||worker.status!=='active'){
      shell(`${pageHead('CHURCH MEMBERSHIP','Membership registration','Member registration is available only to active pastors and assistant pastors.')}<section class="wp-panel"><h2>Access restricted</h2><p class="wp-muted">Your account must have an active Pastor or Assistant Pastor role and an assigned branch to register church members.</p></section>`);return;
    }
    if(!activeWorkerAssignment||!branch||(branch.status||branch.branch_status||'active')!=='active'){shell(`${pageHead('CHURCH MEMBERSHIP','Membership registration','Register members under your assigned church branch.')}<section class="wp-panel"><h2>Active branch assignment required</h2><p class="wp-muted">Your account must have an active assignment to an active church branch. Contact church administration before registering members.</p></section>`);return;}
    const rows=db.churchMembers.filter(m=>m.branchId===workerBranchId).sort((a,b)=>new Date(b.registeredAt||0)-new Date(a.registeredAt||0));
    const active=rows.filter(m=>m.status==='active').length,fluctuating=rows.filter(m=>m.status==='fluctuating').length,left=rows.filter(m=>m.status==='left').length,inSchool=rows.filter(m=>m.status==='in_school').length,relocated=rows.filter(m=>m.status==='travelled_relocated').length,passway=rows.filter(m=>m.status==='passway').length;
    shell(`${pageHead('CHURCH MEMBERSHIP','Latter Church of Christ Membership Registration','Register members and maintain accurate records for your assigned branch.')}<section class="wp-welcome-banner"><div><span class="wp-eyebrow">PASTOR MEMBERSHIP DESK</span><h2>${esc(branch.name||branch.branch_name||'Your branch')}</h2><p>All records created here are tied to your assigned branch and your worker account.</p></div><div class="wp-welcome-avatar">♙</div></section>
      <div class="wp-metric-grid"><article><span>Total registered</span><strong>${rows.length}</strong></article><article><span>Active</span><strong>${active}</strong></article><article><span>Fluctuating</span><strong>${fluctuating}</strong></article><article><span>Left</span><strong>${left}</strong></article><article><span>In school</span><strong>${inSchool}</strong></article><article><span>Travelled / relocated</span><strong>${relocated}</strong></article><article><span>Passway</span><strong>${passway}</strong></article></div>
      <section class="wp-panel"><h2>Register a church member</h2><p class="wp-muted">Complete the details below. A unique Membership ID and registration date are generated automatically.</p>
      <form id="churchMemberRegistrationForm" class="wp-form"><div class="wp-form-grid">
      <label>Full name<input name="fullName" maxlength="160" required autocomplete="name"></label>
      <label>Phone number<input name="phone" type="tel" maxlength="32" required autocomplete="tel" placeholder="Include country code"></label>
      <label class="wp-form-wide">Home address<textarea name="homeAddress" rows="2" maxlength="500" required></textarea></label>
      <label>Marital status<select name="maritalStatus" required><option value="">Select marital status</option><option value="single">Single</option><option value="married">Married</option><option value="widowed">Widowed</option><option value="divorced">Divorced</option><option value="separated">Separated</option><option value="other">Other</option><option value="prefer_not_to_say">Prefer not to say</option></select></label>
      <label>Occupation<input name="occupation" maxlength="120" required></label>
      <label>Membership status<select name="status" required><option value="active">Active</option><option value="left">Left</option><option value="fluctuating">Fluctuating</option><option value="in_school">In school</option><option value="travelled_relocated">Travelled / relocated</option><option value="passway">Passway</option></select></label><label class="wp-member-photo-field">Member profile picture (optional)<input name="memberPhoto" id="memberPhoto" type="file" accept="image/png,image/jpeg,image/webp"><small>Small rounded photograph in the member register. JPG, PNG or WebP, maximum 5 MB.</small><span id="memberPhotoPreview" class="wp-member-avatar wp-member-avatar-empty">＋</span></label>
      <div class="wp-form-wide wp-member-registration-note"><b>Branch:</b> ${esc(branch.name||branch.branch_name)} · <b>Registered by:</b> ${esc(worker.fullName||worker.username)} (${esc(worker.role)})</div>
      </div><button class="wp-primary" type="submit">Register member</button><p id="memberRegistrationFeedback" class="wp-feedback" role="status"></p></form></section>
      <section class="wp-panel"><div class="wp-panel-title"><div><h2>Members in my branch</h2><p class="wp-muted">Search, update member details, change membership status or request a branch transfer.</p></div><span class="wp-status-pill">${rows.length} records</span></div><input id="workerMemberSearch" class="wp-member-search" type="search" placeholder="Search by member name, phone or Membership ID"> <div id="workerMemberRows">${membershipRows(rows)}</div></section>`);
    const form=$('#churchMemberRegistrationForm');
    $('#memberPhoto')?.addEventListener('change',async e=>{const file=e.target.files?.[0],preview=$('#memberPhotoPreview');if(!file||!preview)return;try{const data=await imageFileToDataUrl(file);preview.className='wp-member-avatar';preview.innerHTML=`<img src="${esc(data)}" alt="Member photo preview">`;}catch(err){preview.textContent=err.message;}});
    form?.addEventListener('submit',async e=>{
      e.preventDefault();const d=Object.fromEntries(new FormData(form).entries());const name=d.fullName.trim(),phone=d.phone.trim(),phoneKey=memberPhoneKey(phone);
      if(!name||!phoneKey||!d.homeAddress.trim()||!d.maritalStatus||!d.occupation.trim()){$('#memberRegistrationFeedback').textContent='Complete all required member information.';return;}
      const possible=db.churchMembers.find(m=>memberPhoneKey(m.phone)===phoneKey&&String(m.fullName||'').trim().toLowerCase()===name.toLowerCase());
      if(possible){$('#memberRegistrationFeedback').textContent=`Possible duplicate: ${possible.membershipNumber} already exists under ${memberBranchName(possible.branchId)}. Use the existing membership record; request a transfer if the member has moved branches or ask an administrator to reactivate a former member.`;return;}
      const sharedPhone=db.churchMembers.find(m=>memberPhoneKey(m.phone)===phoneKey);
      if(sharedPhone&&!confirm(`This phone number is already associated with ${sharedPhone.fullName} (${sharedPhone.membershipNumber}) in ${memberBranchName(sharedPhone.branchId)}. Some households share a phone number. Continue only if this is a different person and the number is legitimately shared.`))return;
      const owner=db.users.find(u=>u.isOwner&&u.status!=='suspended');
      if(!owner){$('#memberRegistrationFeedback').textContent='Admin Owner 1 is not configured in this browser session. Contact church administration before submitting a new member.';return;}
      const photoFile=form.querySelector('input[name=memberPhoto]')?.files?.[0];let profilePhotoData='';if(photoFile){try{profilePhotoData=await imageFileToDataUrl(photoFile);}catch(err){$('#memberRegistrationFeedback').textContent=err.message;return;}}const member={id:`church-member-${globalThis.crypto?.randomUUID?.()||Date.now()}`,membershipNumber:makeMemberNumber(),fullName:name,phone,homeAddress:d.homeAddress.trim(),maritalStatus:d.maritalStatus,occupation:d.occupation.trim(),status:d.status,initialStatus:d.status,profilePhotoData,branchId:workerBranchId,initialBranchId:workerBranchId,registeredBy:worker.id,registeredByName:worker.fullName||worker.username,registeredByRole:worker.role,registeredAt:new Date().toISOString(),updatedAt:new Date().toISOString(),submittedToOwner:true,recipientOwnerId:owner?.id||null,ownerReceivedAt:new Date().toISOString()};
      db.churchMembers.unshift(member);memberHistoryEvent(member,'registered',{toStatus:member.status,toBranchId:workerBranchId});notifyOwner('member_registration','New church member registered',`${member.fullName} (${member.membershipNumber}) was registered by ${worker.fullName||worker.username} at ${branch.name||branch.branch_name}.`,'church_member',member.id,workerBranchId);save();audit('Church member registered and sent to Admin Owner 1',`${member.membershipNumber} · ${member.fullName} · ${branch.name||branch.branch_name}`);renderMembershipRegistration();
    });
    $('#workerMemberSearch')?.addEventListener('input',e=>{const q=e.target.value.toLowerCase();const filtered=db.churchMembers.filter(m=>m.branchId===workerBranchId&&[m.fullName,m.phone,m.membershipNumber].join(' ').toLowerCase().includes(q));$('#workerMemberRows').innerHTML=membershipRows(filtered);});
    $('#workerMemberRows')?.addEventListener('click',e=>{
      const edit=e.target.closest('[data-member-edit]'),status=e.target.closest('[data-member-save-status]'),transfer=e.target.closest('[data-member-transfer]');
      if(edit){const m=db.churchMembers.find(x=>x.id===edit.dataset.memberEdit&&x.branchId===workerBranchId);if(!m)return;const fullName=prompt('Member full name:',m.fullName);if(fullName===null)return;const phone=prompt('Phone number:',m.phone);if(phone===null)return;const homeAddress=prompt('Home address:',m.homeAddress);if(homeAddress===null)return;const maritalStatus=prompt('Marital status (Single, Married, Widowed, Divorced, Separated, Other):',m.maritalStatus);if(maritalStatus===null)return;const occupation=prompt('Occupation:',m.occupation);if(occupation===null)return;if(!fullName.trim()||!memberPhoneKey(phone)||!homeAddress.trim()||!occupation.trim())return alert('Name, phone, address and occupation are required.');const normalizedPhone=memberPhoneKey(phone);const duplicate=db.churchMembers.find(x=>x.id!==m.id&&memberPhoneKey(x.phone)===normalizedPhone&&String(x.fullName||'').trim().toLowerCase()===fullName.trim().toLowerCase());if(duplicate)return alert(`This person already has Membership ID ${duplicate.membershipNumber}. Use a transfer request instead of creating a duplicate.`);const shared=db.churchMembers.find(x=>x.id!==m.id&&memberPhoneKey(x.phone)===normalizedPhone);if(shared&&!confirm(`This phone number is also used by ${shared.fullName} (${shared.membershipNumber}). Continue only if this is a different person sharing a family phone.`))return;const old={fullName:m.fullName,phone:m.phone,homeAddress:m.homeAddress,maritalStatus:m.maritalStatus,occupation:m.occupation};Object.assign(m,{fullName:fullName.trim(),phone:phone.trim(),homeAddress:homeAddress.trim(),maritalStatus:maritalStatus.trim().toLowerCase().replace(/[ -]+/g,'_'),occupation:occupation.trim(),updatedAt:new Date().toISOString()});memberHistoryEvent(m,'updated',{old,new:{fullName:m.fullName,phone:m.phone,homeAddress:m.homeAddress,maritalStatus:m.maritalStatus,occupation:m.occupation}});save();audit('Church member details updated',m.membershipNumber);renderMembershipRegistration();}
      if(status){const m=db.churchMembers.find(x=>x.id===status.dataset.memberSaveStatus&&x.branchId===workerBranchId);if(!m)return;const sel=$(`[data-member-status-select="${CSS.escape(m.id)}"]`);const next=sel?.value||m.status;if(next===m.status)return;const old=m.status;const reason=prompt(`Reason for changing ${m.fullName} from ${old} to ${next}:`);if(reason===null)return;m.status=next;m.updatedAt=new Date().toISOString();memberHistoryEvent(m,'status_changed',{fromStatus:old,toStatus:next,reason:reason.trim()});save();audit('Church member status changed',`${m.membershipNumber}: ${old} → ${next}`);renderMembershipRegistration();}
      if(transfer){const m=db.churchMembers.find(x=>x.id===transfer.dataset.memberTransfer&&x.branchId===workerBranchId);if(!m)return;const target=$(`[data-member-transfer-target="${CSS.escape(m.id)}"]`)?.value;if(!target||target===m.branchId)return alert('Choose a different destination branch.');const branchTarget=db.branches.find(b=>b.id===target);if(!branchTarget)return;const pending=db.membershipTransfers.some(t=>t.memberId===m.id&&t.status==='pending');if(pending)return alert('A transfer request is already awaiting review.');const note=prompt(`Reason for transferring ${m.fullName} to ${branchTarget.name||branchTarget.branch_name}:`,'Member relocation');if(note===null||!note.trim())return;const row={id:`member-transfer-${crypto.randomUUID?.()||Date.now()}`,memberId:m.id,membershipNumber:m.membershipNumber,fromBranchId:m.branchId,toBranchId:target,status:'pending',requestedBy:worker.id,requestedByName:worker.fullName||worker.username,requestedByRole:worker.role,requestedAt:new Date().toISOString(),note:note.trim()};db.membershipTransfers.unshift(row);memberHistoryEvent(m,'transfer_requested',{fromBranchId:m.branchId,toBranchId:target,transferId:row.id,note:row.note});save();audit('Membership transfer requested',`${m.membershipNumber} → ${branchTarget.name||branchTarget.branch_name}`);renderMembershipRegistration();}
    });
  }
  function renderBranchMembershipOverview(){
    if(!isPastor||worker.status!=='active'||!branch){shell(`${pageHead('CHURCH MEMBERSHIP','Branch Membership Overview','Review the membership position of your assigned branch.')}<section class="wp-panel"><p class="wp-muted">This section is available to active Pastors and Assistant Pastors with an assigned branch.</p></section>`);return;}
    const rows=db.churchMembers.filter(m=>m.branchId===workerBranchId).sort((a,b)=>String(a.fullName).localeCompare(String(b.fullName)));const active=rows.filter(m=>m.status==='active').length,fluctuating=rows.filter(m=>m.status==='fluctuating').length,left=rows.filter(m=>m.status==='left').length,inSchool=rows.filter(m=>m.status==='in_school').length,relocated=rows.filter(m=>m.status==='travelled_relocated').length,passway=rows.filter(m=>m.status==='passway').length;
    shell(`${pageHead('BRANCH MEMBERSHIP','Branch Membership Overview','A branch-scoped summary of registered church members.')}<div class="wp-metric-grid"><article><span>Total registered</span><strong>${rows.length}</strong></article><article><span>Active members</span><strong>${active}</strong></article><article><span>Fluctuating members</span><strong>${fluctuating}</strong></article><article><span>Members who left</span><strong>${left}</strong></article><article><span>In school</span><strong>${inSchool}</strong></article><article><span>Travelled / relocated</span><strong>${relocated}</strong></article><article><span>Passway</span><strong>${passway}</strong></article></div><section class="wp-panel"><h2>${esc(branch.name||branch.branch_name)} · Member register</h2><input id="workerBranchMemberSearch" class="wp-member-search" type="search" placeholder="Search by name, phone or Membership ID"><div id="workerBranchMemberRows">${membershipRows(rows)}</div><p class="wp-muted">Membership transfers to another branch require review and approval. Member records are retained rather than duplicated or deleted.</p><a class="wp-primary" href="membership-registration.html">Register a member</a></section>`);
    $('#workerBranchMemberSearch')?.addEventListener('input',e=>{const q=e.target.value.toLowerCase();const filtered=db.churchMembers.filter(m=>m.branchId===workerBranchId&&[m.fullName,m.phone,m.membershipNumber].join(' ').toLowerCase().includes(q));$('#workerBranchMemberRows').innerHTML=membershipRows(filtered);});
  }
  function renderOwnerMessage(){
    if(!isPastor||String(worker.status||'').toLowerCase()!=='active'){
      shell(`${pageHead('CHURCH COMMUNICATION','Message Admin Owner 1','Send a private message to the primary church administrator.')}<section class="wp-panel"><h2>Access restricted</h2><p class="wp-muted">This messaging page is available to active Pastors and Assistant Pastors.</p></section>`);return;
    }
    if(!activeWorkerAssignment||!branch||(branch.status||branch.branch_status||'active')!=='active'){
      shell(`${pageHead('CHURCH COMMUNICATION','Message Admin Owner 1','Send a private message to the primary church administrator.')}<section class="wp-panel"><h2>Active branch assignment required</h2><p class="wp-muted">Your account must have an active assignment to an active church branch before messaging Admin Owner 1.</p></section>`);return;
    }
    const owner=db.users.find(u=>u.isOwner&&String(u.status||'active').toLowerCase()!=='suspended');
    const ownMessages=()=>db.ownerMessages.filter(m=>m.senderId===worker.id).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    const hydrateLiveMessages=async()=>{const client=window.LDC_SUPABASE_CLIENT;if(!client)return;try{const {data:{user}}=await client.auth.getUser();if(!user)return;const {data,error}=await client.from('church_admin_owner_messages').select('*').eq('sender_user_id',user.id).order('created_at',{ascending:false});if(error)throw error;for(const r of data||[]){const i=db.ownerMessages.findIndex(m=>m.id===r.id);const mapped={id:r.id,ownerId:r.recipient_user_id,senderId:r.sender_user_id,senderName:r.sender_name||worker.fullName||worker.username,senderRole:r.sender_role||worker.role,branchId:r.branch_id,branchName:r.branch_name||branch.name||'Assigned branch',subject:r.subject,body:r.message_body,category:r.category,priority:r.priority,status:r.status,isRead:false,replies:r.owner_reply?[{id:`reply-${r.id}`,authorName:'Admin Owner 1',body:r.owner_reply,createdAt:r.owner_replied_at}]:[],createdAt:r.created_at};if(i>=0)db.ownerMessages[i]=mapped;else db.ownerMessages.push(mapped);}save();const target=$('#ownerDirectMessageHistory');if(target)target.innerHTML=history();}catch(err){console.warn('LDC owner message sync:',err.message);}};
    const history=()=>{const rows=ownMessages();return rows.length?rows.map(m=>`<article class="wp-owner-message-card"><header><div><b>${esc(m.subject)}</b><small>${esc(m.category||'General')} · ${esc(fmtDate(m.createdAt))}</small></div><span class="wp-member-status ${esc(m.status||'sent')}">${esc(m.status||'sent')}</span></header><p>${esc(m.body)}</p><small>Sent to Admin Owner 1 · ${esc(m.branchName||branch.name||'')}</small>${(m.replies||[]).map(r=>`<div class="wp-owner-reply"><b>Admin Owner 1 · ${esc(fmtDate(r.createdAt))}</b><p>${esc(r.body)}</p></div>`).join('')}</article>`).join(''):'<p class="wp-muted">You have not sent a message to Admin Owner 1 yet.</p>';};
    shell(`${pageHead('CHURCH COMMUNICATION','Message Admin Owner 1','Send a confidential message about your branch, ministry work, membership, attendance or another church matter.')}<section class="wp-welcome-banner"><div><span class="wp-eyebrow">PRIVATE OWNER COMMUNICATION</span><h2>${esc(branch.name||branch.branch_name||'Assigned branch')}</h2><p>From ${esc(worker.fullName||worker.username)} · ${esc(worker.role)}</p></div><div class="wp-welcome-avatar">✉</div></section><section class="wp-panel"><h2>Compose a message</h2>${owner?`<form id="ownerDirectMessageForm" class="wp-form"><div class="wp-form-grid"><label>Recipient<input value="Admin Owner 1" disabled></label><label>Church branch<input value="${esc(branch.name||branch.branch_name||'Assigned branch')}" disabled></label><label>Message category<select name="category"><option>General enquiry</option><option>Membership registration</option><option>Church attendance</option><option>Branch report</option><option>Worker welfare</option><option>Urgent concern</option><option>Other</option></select></label><label>Priority<select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label class="wp-form-wide">Subject<input name="subject" required maxlength="160" placeholder="Enter a clear subject"></label><label class="wp-form-wide">Message<textarea name="body" required rows="6" maxlength="5000" placeholder="Write your message to Admin Owner 1..."></textarea></label></div><button class="wp-primary" type="submit">Send private message</button><p id="ownerDirectMessageFeedback" class="wp-feedback" role="status"></p></form>`:'<p class="wp-muted">Admin Owner 1 is not configured in this browser data. Please contact church administration.</p>'}</section><section class="wp-panel"><h2>Message history</h2><p class="wp-muted">Replies from Admin Owner 1 appear below your original message.</p><div id="ownerDirectMessageHistory">${history()}</div></section>`);
    $('#ownerDirectMessageForm')?.addEventListener('submit',async e=>{
      e.preventDefault();const form=e.currentTarget,fd=new FormData(form),subject=String(fd.get('subject')||'').trim(),body=String(fd.get('body')||'').trim(),category=String(fd.get('category')||'General enquiry'),priority=String(fd.get('priority')||'normal');
      if(!subject||body.length<5){$('#ownerDirectMessageFeedback').textContent='Enter a subject and a message of at least five characters.';return;}
      if(body.length>5000){$('#ownerDirectMessageFeedback').textContent='Your message is too long. Limit it to 5,000 characters.';return;}
      const row={id:`owner-message-${globalThis.crypto?.randomUUID?.()||Date.now()}`,ownerId:owner.id,senderId:worker.id,senderName:worker.fullName||worker.username,senderRole:worker.role,branchId:workerBranchId,branchName:branch.name||branch.branch_name||'Assigned branch',subject,body,category,priority,status:'unread',isRead:false,replies:[],createdAt:new Date().toISOString()};
      const client=window.LDC_SUPABASE_CLIENT;let liveAuth=false;
      if(client){const {data:{user}}=await client.auth.getUser();if(user){liveAuth=true;const {data,error}=await client.rpc('send_message_to_admin_owner',{p_branch_id:workerBranchId,p_subject:subject,p_message_body:body,p_category:category,p_priority:priority});if(error)throw error;row.id=data?.id||row.id;row.createdAt=data?.created_at||row.createdAt;row.status=data?.status||'unread';row.replies=[];}}
      if(!db.ownerMessages.some(m=>m.id===row.id))db.ownerMessages.unshift(row);
      if(!liveAuth){notifyOwner('direct_message','New direct message from '+row.senderName,`${row.subject} · ${row.branchName} · Priority: ${row.priority}`,'owner_message',row.id,workerBranchId);}
      if(!save())return;audit('Private message sent to Admin Owner 1',`${subject} · ${category}`);form.reset();$('#ownerDirectMessageFeedback').textContent='Your message has been sent to Admin Owner 1.';$('#ownerDirectMessageHistory').innerHTML=history();await hydrateLiveMessages();
    });
    hydrateLiveMessages();
  }

  function renderAttendanceShell(){
    if(!isPastor||String(worker.status||'').toLowerCase()!=='active'){
      shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Submit service attendance directly to Admin Owner 1.')}<section class="wp-panel"><h2>Access restricted</h2><p class="wp-muted">Attendance submission is available only to active Pastors and Assistant Pastors.</p></section>`);return;
    }
    if(!activeWorkerAssignment||!branch||(branch.status||branch.branch_status||'active')!=='active'){
      shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Submit service attendance directly to Admin Owner 1.')}<section class="wp-panel"><h2>Active branch assignment required</h2><p class="wp-muted">Your account must have an active assignment to an active church branch. Contact church administration.</p></section>`);return;
    }
    const branchName=branch.name||branch.branch_name||'Assigned branch';
    const services=[['sunday_service','Sunday service'],['revival','Revival'],['bible_study','Bible study'],['prayer_meeting','Prayer meeting'],['others','Others']];
    const counts=['men','women','boys','girls','children','newcomers'];
    const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
    const list=()=>db.churchAttendanceSubmissions.filter(r=>r.pastorId===worker.id).sort((a,b)=>String(b.serviceDate||'').localeCompare(String(a.serviceDate||'')));
    const history=()=>{const rows=list();return rows.length?`<div class="wp-member-table-wrap"><table class="wp-member-table"><thead><tr><th>Date / service</th><th>Branch</th><th>Total</th><th>Sent to</th><th>Status</th><th>Note</th></tr></thead><tbody>${rows.map(r=>`<tr><td><b>${esc(fmtDate(r.serviceDate))}</b><small>${esc(r.serviceLabel||r.serviceType||'')}</small></td><td>${esc(r.branchName||branchName)}</td><td><b>${Number(r.total||0).toLocaleString()}</b></td><td>Admin Owner 1</td><td><span class="wp-member-status ${esc(r.status||'pending')}">${esc((r.status||'pending').replaceAll('_',' '))}</span></td><td>${esc(r.reviewNote||'—')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="wp-muted">You have not submitted any service attendance yet.</p>';};
    shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Pastors and Assistant Pastors can submit attendance for their assigned branch directly to Admin Owner 1.')}<section class="wp-welcome-banner"><div><span class="wp-eyebrow">DIRECT SUBMISSION TO ADMIN OWNER 1</span><h2>${esc(branchName)}</h2><p>Submitted by ${esc(worker.fullName||worker.username)} · ${esc(worker.role||'Pastor')}</p></div><div class="wp-welcome-avatar">✓</div></section><section class="wp-panel"><div class="wp-panel-title"><div><h2>Church service attendance form</h2><p class="wp-muted">Enter all six categories independently. The system adds all six fields.</p></div><span class="wp-status-pill">Owner inbox</span></div><form id="pastorAttendanceForm" class="wp-form"><div class="wp-form-grid"><label>Church branch<input value="${esc(branchName)}" disabled></label><label>Pastor<input value="${esc(worker.fullName||worker.username)}" disabled></label><label>Service date<input type="date" name="serviceDate" id="pastorServiceDate" max="${today()}" value="${today()}" required></label><label>Service attendance<select name="serviceType" id="pastorServiceType" required>${services.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><label id="pastorOtherServiceWrap" class="wp-form-wide" hidden>Other service name<input name="otherServiceName" id="pastorOtherServiceName" maxlength="100"></label></div><div class="wp-attendance-total"><span>Automatically calculated total</span><strong id="pastorAttendanceTotal">0</strong></div><div class="wp-form-grid wp-attendance-count-grid" id="pastorAttendanceCounts">${counts.map(c=>`<label>${c[0].toUpperCase()+c.slice(1)}<input type="number" name="${c}" min="0" max="1000000" step="1" value="0" required></label>`).join('')}</div><p class="wp-muted">Total = Men + Women + Boys + Girls + Children + Newcomers. Example: 5 + 5 + 5 + 5 + 5 + 5 = 30.</p><label>Pastor's note (optional)<textarea name="pastorNote" rows="3" maxlength="1000"></textarea></label><button class="wp-primary" type="submit">Send attendance directly to Admin Owner 1</button><p id="pastorAttendanceFeedback" class="wp-feedback" role="status"></p></form></section><section class="wp-panel"><div class="wp-panel-title"><div><h2>My attendance submissions</h2><p class="wp-muted">Track the reports you have sent to Admin Owner 1.</p></div></div><div id="pastorAttendanceHistory">${history()}</div></section>`);
    const form=$('#pastorAttendanceForm'),feedback=$('#pastorAttendanceFeedback');
    const updateTotal=()=>{const total=counts.reduce((sum,k)=>sum+Math.max(0,Number(form.elements[k].value)||0),0);$('#pastorAttendanceTotal').textContent=total.toLocaleString();return total;};
    $('#pastorAttendanceCounts')?.addEventListener('input',updateTotal);
    $('#pastorServiceType')?.addEventListener('change',()=>{const on=$('#pastorServiceType').value==='others';$('#pastorOtherServiceWrap').hidden=!on;$('#pastorOtherServiceName').required=on;});
    form?.addEventListener('submit',e=>{
      e.preventDefault();const d=Object.fromEntries(new FormData(form).entries()),date=d.serviceDate,serviceType=d.serviceType,other=(d.otherServiceName||'').trim();
      if(!date||date>today()){feedback.textContent='Choose a valid service date that is not in the future.';return;}
      if(serviceType==='others'&&!other){feedback.textContent='Enter the name of the other service.';return;}
      const values={};for(const k of counts){const raw=String(form.elements[k].value??'').trim();if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)>1000000){feedback.textContent=`Enter a whole number from 0 to 1,000,000 for ${k}.`;return;}values[k]=Number(raw);}
      const total=counts.reduce((sum,k)=>sum+values[k],0),serviceLabel=serviceType==='others'?other:services.find(x=>x[0]===serviceType)?.[1]||'Other service';
      const existing=db.churchAttendanceSubmissions.find(r=>r.branchId===workerBranchId&&r.serviceDate===date&&r.serviceType===serviceType);
      if(existing&&existing.pastorId!==worker.id){feedback.textContent='An attendance return already exists for this branch, date and service. Contact Admin Owner 1 for guidance.';return;}
      if(existing&&existing.status!=='needs_correction'){feedback.textContent='This service return has already been submitted. If it needs changing, request a correction from Admin Owner 1.';return;}
      const owner=db.users.find(u=>u.isOwner&&u.status!=='suspended');
      if(!owner){feedback.textContent='Admin Owner 1 is not configured in this browser session. Contact church administration before submitting attendance.';return;}
      const row={...(existing||{id:`church-attendance-${globalThis.crypto?.randomUUID?.()||Date.now()}`}),branchId:workerBranchId,branchName,pastorId:worker.id,pastorName:worker.fullName||worker.username,pastorRole:worker.role,workerId:worker.workerId||'',serviceDate:date,serviceType,serviceLabel,...values,total,pastorNote:(d.pastorNote||'').trim(),status:'pending',reviewNote:'',submittedToOwner:true,recipientOwnerId:owner?.id||null,ownerReceivedAt:new Date().toISOString(),submittedAt:existing?.submittedAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
      if(existing){Object.assign(existing,row);}else db.churchAttendanceSubmissions.unshift(row);
      notifyOwner('attendance_submission','Pastor attendance submitted',`${worker.fullName||worker.username} (${worker.role}) submitted ${serviceLabel} attendance for ${branchName} on ${date}. Total: ${total}.`,'church_attendance',row.id,workerBranchId);
      audit(existing?'Pastor attendance corrected and resubmitted directly to Admin Owner 1':'Pastor attendance submitted directly to Admin Owner 1',`${branchName} · ${date} · ${serviceLabel} · ${total}`);
      if(!save())return;feedback.textContent=existing?'Corrected attendance has been sent to Admin Owner 1.':'Attendance has been sent directly to Admin Owner 1.';form.reset();$('#pastorServiceDate').value=today();$('#pastorOtherServiceWrap').hidden=true;$('#pastorOtherServiceName').required=false;updateTotal();$('#pastorAttendanceHistory').innerHTML=history();
    });
    updateTotal();
  }
  recordWorkerEventReminders();
  switch(page){
    case 'overview':renderOverview();break;
    case 'my-profile':renderProfile();break;
    case 'worker-roles':renderRoles();break;
    case 'announcements':renderAnnouncements();break;
    case 'my-job-description':renderMyJob();break;
    case 'id-card':renderIdCard();break;
    case 'update-church-attendance':renderAttendanceShell();break;
    case 'attendance':renderAttendanceShell();break;
    case 'membership-registration':renderMembershipRegistration();break;
    case 'branch-membership-overview':renderBranchMembershipOverview();break;
    case 'events-program-calendar':renderEventsCalendar();break;
    case 'message-admin-owner':renderOwnerMessage();break;
    default:renderOverview();
  }
})();
