/* The Latter Day Church of Christ — separate worker portal pages.
   Uses a verified Supabase Auth session; legacy page data is still read from the browser store during migration.
   Production must use Supabase Auth, RLS and private Storage for multi-device use. */
(async () => {
  'use strict';
  const STORE='latterday_workers_admin_v2';
  const SESSION='latterday_workers_auth_session_v1';
  let workerGlobalNavEventsBound=false;
  const root=document.getElementById('workerPortalRoot');
  if(!root)return;
  const page=document.body.dataset.workerPage||'overview';
  const $=(s,scope=document)=>scope.querySelector(s);
  const $$=(s,scope=document)=>Array.from(scope.querySelectorAll(s));
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const slug=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const fmtDate=v=>v?new Date(v).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'—';
  const greeting=()=>{const h=new Date().getHours();return h<12?'Good morning':h<17?'Good afternoon':'Good evening';};
  let db=null,session=null,worker=null,workerEventReminderFeed=[],workerBranchAccessError='';
  let workerAnnouncementCloudError='';
  let workerAnnouncementReadIds=new Set();
  try{db=JSON.parse(localStorage.getItem(STORE)||'null');session=JSON.parse(localStorage.getItem(SESSION)||'null');}catch(e){db=null;session=null;}
  const blocked=['suspended','inactive','transferred','retired','sacked','resigned','terminated','deleted'];
  if(!db||!Array.isArray(db.users)||!session||session.portal!=='worker'||!session.userId||!session.supabaseUserId){location.replace('../index.html');return;}
  if(!window.LDC_LIVE_AUTH||!(await window.LDC_LIVE_AUTH.verifySession(session))){try{localStorage.removeItem(SESSION);}catch(_){}location.replace('../index.html');return;}
  worker=db.users.find(u=>u.id===session.userId&&!u.isAdmin&&!u.isOwner);
  if(!worker||blocked.includes(String(worker.status||'').toLowerCase())){localStorage.removeItem(SESSION);location.replace('../index.html');return;}
  db.profileChangeRequests=db.profileChangeRequests||[];db.announcements=db.announcements||[];db.audit=db.audit||[];db.eventsCalendar=Array.isArray(db.eventsCalendar)?db.eventsCalendar:[];
  db.churchMembers=db.churchMembers||[];db.membershipHistory=db.membershipHistory||[];db.membershipTransfers=db.membershipTransfers||[];db.churchAttendanceSubmissions=db.churchAttendanceSubmissions||[];db.ownerNotifications=db.ownerNotifications||[];db.footerSettings=db.footerSettings||{};
  // Load the signed-in worker's authoritative profile, active assignment and branch
  // from Supabase before applying pastor-only access checks. The old portal relied
  // on browser-local branch/assignment arrays, which are not shared across devices.
  const norm = v => String(v ?? '').trim().toLowerCase().replace(/[\s_-]+/g,' ');
  db.workerAssignments = Array.isArray(db.workerAssignments) ? db.workerAssignments : [];
  db.branches = Array.isArray(db.branches) ? db.branches : [];
  async function hydrateLiveWorkerBranchAccess(){
    const client=window.LDC_SUPABASE_CLIENT;
    if(!client)throw new Error('The shared Supabase client is not available on this Worker page. Check Js/supabase-config.js and the page script references.');
    const authResult=await client.auth.getUser();
    const authUser=authResult?.data?.user;
    if(authResult?.error||!authUser||authUser.id!==session.supabaseUserId)throw new Error('The secure worker session could not be verified while loading branch access.');
    const profileResult=await client.from('workers').select('id,branch_id,worker_role_id,department_id,approval_status').eq('id',authUser.id).maybeSingle();
    if(profileResult.error)throw profileResult.error;
    const profile=profileResult.data;
    if(!profile)throw new Error('The signed-in account has no live worker profile.');
    const assignmentResult=await client.from('worker_assignments')
      .select('id,worker_id,branch_id,worker_role_id,role_name_snapshot,department_name_snapshot,start_date,end_date,assignment_status')
      .eq('worker_id',authUser.id).eq('assignment_status','active')
      .order('start_date',{ascending:false}).limit(1);
    if(assignmentResult.error)throw assignmentResult.error;
    const liveAssignment=(assignmentResult.data||[])[0]||null;
    const branchIds=[...new Set([profile.branch_id,liveAssignment?.branch_id].filter(v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v||''))))];
    let liveBranches=[];
    if(branchIds.length){
      const branchResult=await client.from('church_branches').select('id,branch_name,branch_status').in('id',branchIds);
      if(branchResult.error)throw branchResult.error;
      liveBranches=branchResult.data||[];
      // Do not let stale local branch records masquerade as active cloud branches.
      const branchSet=new Set(branchIds);
      db.branches=db.branches.map(b=>branchSet.has(String(b.id??b.branchId??b.branch_id??''))?{...b,status:'inactive',branch_status:'inactive'}:b);
      const mapped=liveBranches.map(b=>({id:b.id,branchId:b.id,branch_id:b.id,name:b.branch_name,branch_name:b.branch_name,status:b.branch_status,branch_status:b.branch_status}));
      const mappedIds=new Set(mapped.map(b=>String(b.id)));
      db.branches=db.branches.filter(b=>!mappedIds.has(String(b.id??b.branchId??b.branch_id??''))).concat(mapped);
    }
    worker.branchId=profile.branch_id||null;
    worker.branch_id=profile.branch_id||null;
    worker.assignedBranchId=profile.branch_id||null;
    worker.workerRoleId=profile.worker_role_id||null;
    worker.status=profile.approval_status||worker.status||'pending';
    if(liveAssignment){
      worker.branchId=liveAssignment.branch_id;
      worker.branch_id=liveAssignment.branch_id;
      worker.assignedBranchId=liveAssignment.branch_id;
      if(liveAssignment.role_name_snapshot)worker.role=liveAssignment.role_name_snapshot;
      if(liveAssignment.department_name_snapshot)worker.department=liveAssignment.department_name_snapshot;
    }
    const roleId=liveAssignment?.worker_role_id||profile.worker_role_id;
    if(roleId){
      const roleResult=await client.from('worker_roles').select('role_name').eq('id',roleId).maybeSingle();
      if(!roleResult.error&&roleResult.data?.role_name)worker.role=roleResult.data.role_name;
    }
    if(profile.department_id){
      const departmentResult=await client.from('departments').select('department_name').eq('id',profile.department_id).maybeSingle();
      if(!departmentResult.error&&departmentResult.data?.department_name)worker.department=departmentResult.data.department_name;
    }
    const workerKeyNow=String(worker.id);
    db.workerAssignments=db.workerAssignments.filter(a=>!(String(a.workerId??a.worker_id??a.userId??a.user_id??'')===workerKeyNow&&norm(a.status??a.assignment_status??a.assignmentStatus)==='active'));
    if(liveAssignment)db.workerAssignments.push({
      id:liveAssignment.id,workerId:liveAssignment.worker_id,worker_id:liveAssignment.worker_id,
      branchId:liveAssignment.branch_id,branch_id:liveAssignment.branch_id,
      role:liveAssignment.role_name_snapshot,department:liveAssignment.department_name_snapshot,
      startDate:liveAssignment.start_date,endDate:liveAssignment.end_date,status:'active',assignment_status:'active',source:'supabase'
    });
    try{localStorage.setItem(STORE,JSON.stringify(db));}catch(_){}
  }
  try{await hydrateLiveWorkerBranchAccess();}catch(error){workerBranchAccessError=error?.message||String(error);console.error('LDC live worker branch/assignment lookup failed:',error);}
  const workerIsActive = norm(worker.status || 'active') === 'active';
  const roleCandidates = [worker.role, worker.assignedRole, worker.position, ...(Array.isArray(worker.roles)?worker.roles:[])].filter(Boolean).map(norm);
  const workerKey = String(worker.id);
  const workerAssignmentRows = db.workerAssignments.filter(a => String(a.workerId ?? a.worker_id ?? a.userId ?? a.user_id ?? '') === workerKey);
  const activeWorkerAssignment = workerAssignmentRows
    .filter(a => [a.status,a.assignmentStatus,a.assignment_status,a.isActive===true?'active':''].some(v => norm(v) === 'active'))
    .sort((a,b)=>String(b.startDate||b.start_date||'').localeCompare(String(a.startDate||a.start_date||'')))[0] || null;
  const workerBranchId = activeWorkerAssignment?.branchId ?? activeWorkerAssignment?.branch_id ?? activeWorkerAssignment?.assignedBranchId ?? activeWorkerAssignment?.churchBranchId
    ?? worker.branchId ?? worker.branch_id ?? worker.assignedBranchId ?? worker.assigned_branch_id ?? worker.churchBranchId ?? null;
  const branch = db.branches.find(b => String(b.id ?? b.branchId ?? b.branch_id ?? '') === String(workerBranchId ?? '')) || null;
  const branchStatus = branch ? norm(branch.status ?? branch.branch_status ?? branch.branchStatus ?? (branch.isActive === false ? 'inactive' : 'active')) : 'missing';
  const branchIsActive = !!branch && !['inactive','closed','suspended','deleted','archived'].includes(branchStatus);
  // Compatibility bridge: a branch stored on the worker account is treated as
  // the current assignment when no explicit active assignment row exists.
  const effectiveWorkerAssignment = activeWorkerAssignment || (workerBranchId && branchIsActive ? {
    workerId: worker.id, branchId: workerBranchId, status: 'active',
    role: worker.role, department: worker.department, legacyWorkerBranch: true
  } : null);
  const assignmentIsActive = !!effectiveWorkerAssignment && branchIsActive;
  // The worker_roles entry on the live worker profile is the authorization source
  // used by Supabase RLS/RPCs. Prefer it over an old assignment snapshot or stale
  // local role field so the UI never advertises pastor tools the database will deny.
  const workerRoleName = worker.role || effectiveWorkerAssignment?.role || roleCandidates[0] || '';
  const pastorRoleNames = new Set(['pastor','assistant pastor','assistance pastor']);
  const normalizedPrimaryRole = norm(workerRoleName).replace(/\bassistance\b/g,'assistant').replace(/\basst\.?\b/g,'assistant');
  const isPastor = pastorRoleNames.has(normalizedPrimaryRole);
  const photo=worker.profilePhotoData||worker.profilePhoto||worker.photoData||'';
  const initials=String(worker.fullName||worker.username||'LDC').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'LDC';
  const nav=[
    ['overview','▦','Overview','overview.html'],
    ['my-profile','◉','My profile','my-profile.html'],
    ['worker-roles','▤','Worker roles & duties','worker-roles.html'],
    ['announcements','▣','Announcements','announcements.html'],
    ['events-program-calendar','🗓','Events & programs','events-program-calendar.html'],
    ['my-job-description','♧','My job description','my-job-description.html'],
    ['update-church-attendance','✓','Update Church attendance','update-church-attendance.html'],
    ['id-card','▣','My worker ID card','id-card.html'],
    ['membership-registration','♙','Membership Registration','membership-registration.html'],
    ['branch-membership-overview','▦','Branch Membership Overview','branch-membership-overview.html'],
    ['admin-request-submission','✉','Workers / Admin Request Submission','admin-request-submission.html']
  ];
  function save(){try{localStorage.setItem(STORE,JSON.stringify(db));return true;}catch(e){alert('This browser could not save your changes. Please contact church administration.');return false;}}
  const LDC_EVENT_BUCKET='ldc-event-images';
  function workerCloudEvent(row){const path=row.image_path||null,url=path&&window.LDC_SUPABASE_CLIENT?window.LDC_SUPABASE_CLIENT.storage.from(LDC_EVENT_BUCKET).getPublicUrl(path).data?.publicUrl||'':'';return {id:row.id,title:row.title,eventType:row.event_type||'Other',description:row.description||'',startDate:String(row.start_date||'').slice(0,10),endDate:String(row.end_date||row.start_date||'').slice(0,10),startTime:row.start_time?String(row.start_time).slice(0,5):'',endTime:row.end_time?String(row.end_time).slice(0,5):'',venue:row.venue||'',calendarYear:Number(row.calendar_year||String(row.start_date||'').slice(0,4)),status:row.status||'published',imagePath:path,imageUrl:url};}
  async function loadWorkerCalendar(){const client=window.LDC_SUPABASE_CLIENT;if(!client)return;try{const {data,error}=await client.from('church_events_calendar').select('*').eq('status','published').order('start_date',{ascending:true}).limit(1000);if(error)throw error;db.eventsCalendar=(data||[]).map(workerCloudEvent);save();}catch(error){console.warn('LDC published events could not be refreshed from Supabase:',error);}}
  async function loadWorkerEventReminderFeed(){const client=window.LDC_SUPABASE_CLIENT;if(!client)return;try{const {data,error}=await client.rpc('get_my_church_events_dashboard_feed');if(error)throw error;workerEventReminderFeed=(data||[]).filter(x=>Number(x.days_until_start)===3);}catch(error){console.warn('LDC three-day event reminders could not be loaded:',error);workerEventReminderFeed=[];}}
  function workerDaysUntil(dateValue){if(!dateValue)return NaN;const p=String(dateValue).slice(0,10).split('-').map(Number),now=new Date();if(p.length!==3)return NaN;const todayUtc=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()),targetUtc=Date.UTC(p[0],p[1]-1,p[2]);return Math.round((targetUtc-todayUtc)/86400000);}
  function workerEventReminderMarkup(){const ids=new Set(workerEventReminderFeed.map(x=>String(x.event_id)));const reminders=(db.eventsCalendar||[]).filter(e=>e.status==='published'&&(ids.has(String(e.id))||workerDaysUntil(e.startDate)===3)).sort((a,b)=>String(a.startDate).localeCompare(String(b.startDate)));return reminders.length?`<section class="wp-panel ldc-worker-event-reminders"><div class="wp-panel-title"><h2>Three-day events reminders</h2><span class="ldc-reminder-pill">REMINDER</span></div><p class="wp-muted">These automatic reminders are issued three days before the programme begins.</p>${reminders.map(e=>`<article class="ldc-worker-event-reminder">${workerEventImage(e)}<div><b>${esc(e.title)}</b><span>Starts in 3 days · ${esc(fmtDate(e.startDate))}${e.startTime?` at ${esc(e.startTime)}`:''}</span><small>${esc(e.eventType||'Church programme')} · ${esc(e.venue||'Venue to be announced')}</small></div></article>`).join('')}</section>`:'';}
  function startWorkerCalendarLiveRefresh(){if(window.__LDC_WORKER_CALENDAR_REFRESH_BOUND)return;window.__LDC_WORKER_CALENDAR_REFRESH_BOUND=true;let busy=false;const refresh=async()=>{if(busy||document.visibilityState==='hidden'||!window.LDC_SUPABASE_CLIENT)return;busy=true;try{await loadWorkerCalendar();await loadWorkerEventReminderFeed();if(page==='overview')renderOverview();if(page==='events-program-calendar')renderEventsCalendar();}catch(err){console.warn('Could not refresh shared LDC calendar:',err);}finally{busy=false;}};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});window.setInterval(refresh,60000);try{window.LDC_SUPABASE_CLIENT.channel('ldc-worker-calendar-live').on('postgres_changes',{event:'*',schema:'public',table:'church_events_calendar'},refresh).subscribe();}catch(_){} }
  function workerEventImage(ev){const src=ev.imageUrl||ev.imageData||'';return src?`<img src="${esc(src)}" alt="${esc(ev.title||'Church event')}" loading="lazy">`:`<div class="ldc-worker-event-no-image">🗓</div>`;}
  function workerEventTime(ev){const date=fmtDate(ev.startDate),end=ev.endDate&&ev.endDate!==ev.startDate?` – ${fmtDate(ev.endDate)}`:'';const time=ev.startTime?` · ${esc(ev.startTime)}`:'';const endTime=ev.endTime?` – ${esc(ev.endTime)}`:'';return `${date}${end}${time}${endTime}`;}
  function workerEventCards(events,emptyText='No published church programs are scheduled at the moment.'){return events.length?`<div class="ldc-worker-events-grid">${events.map(ev=>`<article class="ldc-worker-event-card">${workerEventImage(ev)}<div class="ldc-worker-event-body"><span class="ldc-worker-event-type">${esc(ev.eventType||'Church program')}</span><h2>${esc(ev.title)}</h2><p class="ldc-worker-event-date">${workerEventTime(ev)}</p><p class="ldc-worker-event-venue">📍 ${esc(ev.venue||'Venue to be announced')}</p><p>${esc(ev.description||'')}</p></div></article>`).join('')}</div>`:`<div class="wp-panel"><p class="wp-muted">${esc(emptyText)}</p></div>`;}
  function renderEventsCalendar(){const all=(db.eventsCalendar||[]).filter(e=>e.status==='published').slice().sort((a,b)=>String(a.startDate).localeCompare(String(b.startDate))||String(a.startTime||'').localeCompare(String(b.startTime||'')));const years=[...new Set(all.map(e=>Number(e.calendarYear||String(e.startDate||'').slice(0,4))).filter(y=>Number.isInteger(y)&&y>=1900&&y<=2200))].sort((a,b)=>b-a);const selected=sessionStorage.getItem('ldcWorkerEventProgrammeYearFilter')||'all',list=selected==='all'?all:all.filter(e=>Number(e.calendarYear||String(e.startDate||'').slice(0,4))===Number(selected));const table=rows=>window.LDC_EVENT_CALENDAR_VIEW?window.LDC_EVENT_CALENDAR_VIEW.render(rows,{mode:'worker',year:selected==='all'?'All programme years':selected,description:'All published programmes across every programme year, arranged by their actual scheduled dates.'}):'<div class="wp-panel">Calendar presentation is loading. Please refresh.</div>';shell(`${pageHead('CHURCH-WIDE PROGRAMMES','The Latter Day Church of Christ Events and Program Calendar','View every published programme across all years, arranged by actual date, with event pictures and downloads.')}${workerEventReminderMarkup()}<section class="wp-panel ldc-worker-calendar-filter"><label>Programme year filter<select id="ldcWorkerEventYear"><option value="all" ${selected==='all'?'selected':''}>All programme years</option>${years.map(y=>`<option value="${y}" ${String(y)===String(selected)?'selected':''}>${y}</option>`).join('')}</select></label><span>${list.length} published event(s)</span></section><div id="ldcWorkerEventTable">${table(list)}</div>`);$('#ldcWorkerEventYear')?.addEventListener('change',e=>{const y=String(e.target.value);sessionStorage.setItem('ldcWorkerEventProgrammeYearFilter',y);const rows=y==='all'?all:all.filter(ev=>Number(ev.calendarYear||String(ev.startDate||'').slice(0,4))===Number(y));$('#ldcWorkerEventTable').innerHTML=table(rows);const count=$('.ldc-worker-calendar-filter span');if(count)count.textContent=`${rows.length} published event(s)`;});}

  function audit(action,details){db.audit.unshift({at:new Date().toISOString(),actor:worker.username,action,details});db.audit=db.audit.slice(0,1000);save();}
  function notifyOwner(type,title,message,relatedType,relatedId,branchId){const owner=db.users.find(u=>u.isOwner&&u.status!=='suspended');if(!owner)return null;const existing=db.ownerNotifications.find(n=>n.recipientId===owner.id&&n.relatedType===relatedType&&n.relatedId===relatedId);const row={...(existing||{id:`owner-notice-${globalThis.crypto?.randomUUID?.()||Date.now()}`}),recipientId:owner.id,type,title,message,relatedType,relatedId,branchId,createdBy:worker.id,createdByName:worker.fullName||worker.username,createdAt:new Date().toISOString(),isRead:false,readAt:null};if(existing)Object.assign(existing,row);else db.ownerNotifications.unshift(row);return row;}
  function role(){return (db.roles||[]).find(r=>r.name===workerRoleName)||null;}
  function rolePdf(r){return r?`../assets/job-descriptions/${String(r.id).padStart(3,'0')}-${slug(r.name)}.pdf`:'#';}
  function roleMarkup(r){
    if(!r)return '<p class="wp-muted">No job description is currently assigned. Please contact church administration.</p>';
    return `<p>${esc(r.purpose||'')}</p><h3>Main duties</h3><ol>${(r.duties||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ol><h3>Expected standards</h3><p>${esc(r.standards||'Carry out the assigned duties with integrity, diligence, confidentiality and respect.')}</p>`;
  }
  function pageLabel(){return nav.find(x=>x[0]===page)?.[2]||'Worker dashboard';}
  function pageHead(eyebrow,title,desc=''){return `<div class="wp-page-head"><div><span>${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(desc)}</p></div></div>`;}
  function renderWorkerFooter(){
    const target=$('#ldcGlobalFooter');
    if(!target)return;
    if(window.LDCFooter){window.LDCFooter.render(target,db.footerSettings,'../');return;}
    let loader=document.querySelector('script[data-ldc-footer-loader]');
    if(!loader){loader=document.createElement('script');loader.src='../Js/site-footer.js';loader.dataset.ldcFooterLoader='1';document.body.appendChild(loader);}
    loader.addEventListener('load',()=>window.LDCFooter?.render(target,db.footerSettings,'../'),{once:true});
    if(window.LDCFooter)window.LDCFooter.render(target,db.footerSettings,'../');
  }
  function mountLdcLiveActivity(){
    const host=$('#ldcLiveActivity');if(!host)return;
    if(window.LDCLiveActivity){window.LDCLiveActivity.mount({client:window.LDC_SUPABASE_CLIENT,host,portal:'worker'});return;}
    let script=document.querySelector('script[data-ldc-live-activity]');
    if(!script){script=document.createElement('script');script.src='../Js/ldc-live-activity.js?v=20261202-live-1';script.dataset.ldcLiveActivity='1';document.body.appendChild(script);}
    script.addEventListener('load',()=>{if(document.contains(host))window.LDCLiveActivity?.mount({client:window.LDC_SUPABASE_CLIENT,host,portal:'worker'});},{once:true});
  }
  function shell(content){
    const welcome=`${greeting()}, ${worker.fullName||worker.username}`;
    root.className='wp-shell';
    const visibleNav=nav.filter(([id])=>!['membership-registration','branch-membership-overview'].includes(id)||isPastor);
    const navGroups=[
      {title:'MY ACCOUNT',ids:['overview','my-profile','id-card','my-job-description','worker-roles']},
      {title:'CHURCH UPDATES',ids:['announcements','events-program-calendar']},
      {title:'MINISTRY & PASTOR TOOLS',ids:['update-church-attendance','membership-registration','branch-membership-overview']},
      {title:'STAFF REQUESTS',ids:['admin-request-submission']}
    ];
    const navMarkup=navGroups.map(group=>{const items=visibleNav.filter(item=>group.ids.includes(item[0]));if(!items.length)return '';return `<section class="wp-nav-group"><div class="wp-sidebar-caption">${group.title}</div><div class="wp-nav">${items.map(([id,icon,label,url])=>{const isAttendance=id==='update-church-attendance';const disabled=isAttendance&&(!isPastor||!workerIsActive);return `<a class="wp-nav-link ${page===id?'active':''} ${disabled?'disabled':''}" href="${url}" ${disabled?'aria-disabled="true" title="Church attendance submission is available to active pastors."':''}><span class="wp-nav-icon">${icon}</span><span>${label}</span>${isAttendance&&!isPastor?'<small class="wp-nav-note">Pastors only</small>':''}</a>`;}).join('')}</div></section>`;}).join('');
    root.innerHTML=`
      <aside class="wp-sidebar" id="wpSidebar">
        <div class="wp-sidebar-head"><a class="wp-brand" href="overview.html"><img src="../assets/church-logo.jpg" alt="The Latter Day Church of Christ logo"><span><b>The Latter Day Church of Christ</b><small>Workers Portal</small></span></a><button class="wp-sidebar-close" id="wpSidebarClose" type="button" aria-label="Close navigation">×</button></div>
        <nav class="wp-nav-groups" aria-label="Worker dashboard navigation">${navMarkup}</nav>
        <div class="wp-sidebar-foot"><span class="wp-mini-avatar">${esc(initials)}</span><span><b>${esc(worker.fullName||worker.username)}</b><small>${esc(worker.workerId||'Worker account')}</small></span></div>
      </aside>
      <button class="wp-sidebar-backdrop" id="wpSidebarBackdrop" type="button" aria-label="Close navigation"></button>
      <div class="wp-main">
        <header class="wp-topbar"><button class="wp-menu-toggle" id="wpMenuToggle" aria-controls="wpSidebar" aria-expanded="false" aria-label="Open menu">☰</button><div class="wp-topbar-title"><span>WORKER PORTAL</span><strong>${esc(pageLabel())}</strong></div><div class="wp-topbar-user"><span id="ldcLiveActivity" class="ldc-live-activity-host" aria-live="polite"></span><span>${esc(welcome)}</span><button type="button" class="wp-logout" id="wpLogout">Log out</button></div></header>
        <main class="wp-content">${content}<div id="ldcGlobalFooter" class="ldc-global-footer"></div></main>
      </div>`;
    const sidebar=$('#wpSidebar'),menuButton=$('#wpMenuToggle'),backdrop=$('#wpSidebarBackdrop');
    const setSidebarOpen=open=>{sidebar.classList.toggle('open',!!open);backdrop.classList.toggle('visible',!!open);menuButton.setAttribute('aria-expanded',String(!!open));document.body.classList.toggle('wp-nav-open',!!open);};
    menuButton.onclick=()=>setSidebarOpen(!sidebar.classList.contains('open'));
    $('#wpSidebarClose').onclick=()=>setSidebarOpen(false);
    backdrop.onclick=()=>setSidebarOpen(false);
    $$('.wp-nav-link',sidebar).forEach(link=>link.addEventListener('click',()=>setSidebarOpen(false)));
    if(!workerGlobalNavEventsBound){
      document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;const activeSidebar=$('#wpSidebar');if(!activeSidebar)return;activeSidebar.classList.remove('open');$('#wpSidebarBackdrop')?.classList.remove('visible');$('#wpMenuToggle')?.setAttribute('aria-expanded','false');document.body.classList.remove('wp-nav-open');});
      window.addEventListener('resize',()=>{if(window.innerWidth>900){$('#wpSidebar')?.classList.remove('open');$('#wpSidebarBackdrop')?.classList.remove('visible');$('#wpMenuToggle')?.setAttribute('aria-expanded','false');document.body.classList.remove('wp-nav-open');}});
      workerGlobalNavEventsBound=true;
    }
    mountLdcLiveActivity();
    renderWorkerFooter();
    $('#wpLogout').onclick=async()=>{audit('Signed out','Worker portal logout');await window.LDC_LIVE_AUTH?.signOut();localStorage.removeItem(SESSION);location.href='../index.html';};
  }
  function workerCloudAnnouncementRow(row){return {id:row.id,title:row.title,body:row.message,audience:row.audience||'all',branchId:row.branch_id||null,status:'published',createdAt:row.created_at,publishedAt:row.created_at,createdBy:row.created_by_name||'Church administration',source:'cloud',isRead:workerAnnouncementReadIds.has(String(row.id))};}
  async function loadWorkerCloudAnnouncements(){
    const client=window.LDC_SUPABASE_CLIENT;
    if(!client){workerAnnouncementCloudError='The live Supabase connection is unavailable on this page.';return false;}
    try{
      const {data:userData,error:userError}=await client.auth.getUser();
      const authUser=userData?.user;
      if(userError||!authUser||authUser.id!==session.supabaseUserId)throw new Error('Your secure worker session could not be verified. Sign in again.');
      let result=await client.from('church_announcements').select('id,title,message,audience,branch_id,is_published,created_by,created_by_name,created_at,updated_at').eq('is_published',true).order('created_at',{ascending:false}).limit(500);
      if(result.error&&/created_by_name|column .* does not exist/i.test(result.error.message||''))result=await client.from('church_announcements').select('id,title,message,audience,branch_id,is_published,created_by,created_at,updated_at').eq('is_published',true).order('created_at',{ascending:false}).limit(500);
      if(result.error)throw result.error;
      let receipts=[];
      const receiptResult=await client.from('announcement_reads').select('announcement_id').eq('user_id',authUser.id);
      if(!receiptResult.error)receipts=receiptResult.data||[];
      workerAnnouncementReadIds=new Set(receipts.map(r=>String(r.announcement_id)));
      db.announcements=(result.data||[]).map(workerCloudAnnouncementRow);
      save();
      workerAnnouncementCloudError='';
      return true;
    }catch(error){workerAnnouncementCloudError=error?.message||String(error);console.warn('LDC worker shared announcements could not be loaded:',error);return false;}
  }
  function startWorkerAnnouncementLiveRefresh(){
    if(window.__LDC_WORKER_ANNOUNCEMENT_REFRESH_BOUND)return;
    window.__LDC_WORKER_ANNOUNCEMENT_REFRESH_BOUND=true;
    let busy=false;
    const refresh=async()=>{
      if(busy||document.visibilityState==='hidden'||!window.LDC_SUPABASE_CLIENT)return;
      busy=true;
      try{const ok=await loadWorkerCloudAnnouncements();if(ok&&page==='announcements')renderAnnouncements();if(ok&&page==='overview')renderOverview();}
      finally{busy=false;}
    };
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
    window.setInterval(refresh,45000);
    try{window.LDC_SUPABASE_CLIENT.channel('ldc-worker-announcements-live').on('postgres_changes',{event:'*',schema:'public',table:'church_announcements'},refresh).subscribe();}catch(_){}
  }
  async function markWorkerAnnouncementRead(announcementId){
    const client=window.LDC_SUPABASE_CLIENT;
    if(!client)throw new Error('The shared announcement service is unavailable.');
    const {data:userData,error:userError}=await client.auth.getUser();
    const authUser=userData?.user;
    if(userError||!authUser||authUser.id!==session.supabaseUserId)throw new Error('Your secure session has expired. Sign in again.');
    const {error}=await client.from('announcement_reads').upsert({announcement_id:announcementId,user_id:authUser.id},{onConflict:'announcement_id,user_id',ignoreDuplicates:true});
    if(error)throw new Error(`Could not save the read receipt: ${error.message||error}`);
    workerAnnouncementReadIds.add(String(announcementId));
    const row=db.announcements.find(a=>String(a.id)===String(announcementId));if(row)row.isRead=true;
    save();
  }
  function visibleAnnouncements(){
    return (db.announcements||[]).filter(a=>{
      const audience=a.audience||'all';
      const audienceOk=audience==='all'||audience==='workers';
      // Cloud rows have already passed Supabase Row Level Security branch/audience checks.
      return audienceOk&&(a.source==='cloud'||!a.branchId||String(a.branchId)===String(workerBranchId));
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
        <div class="wp-idcard-front-body"><div class="wp-idcard-photo">${photo?`<img src="${esc(photo)}" alt="${esc(name)}">`:`<span>${esc(initials)}</span>`}</div><div class="wp-idcard-info"><h2>${esc(name)}</h2><strong class="wp-id-number">${esc(worker.workerId||'ID PENDING')}</strong><p>${esc(workerRoleName||'Worker')} · ${esc(worker.department||'')}</p><p>${esc(branchName)}</p><p>${esc(contact||'Contact not provided')}</p><span class="wp-id-status">${esc(worker.status||'active')}</span></div></div>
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
      ${workerEventReminderMarkup()}<div class="wp-metric-grid"><article><span>Worker ID</span><strong>${esc(worker.workerId||'Pending')}</strong></article><article><span>Account status</span><strong class="status-text">${esc(worker.status||'active')}</strong></article><article><span>Department</span><strong>${esc(worker.department||'Not assigned')}</strong></article><article><span>Church branch</span><strong>${esc(branch?.name||'Not assigned')}</strong></article></div>
      <div class="wp-shortcuts">
        <a href="my-profile.html"><span>◉</span><b>My profile</b><small>View your information and request updates</small></a>
        <a href="worker-roles.html"><span>▤</span><b>Worker roles & duties</b><small>Explore the role catalogue</small></a>
        <a href="announcements.html"><span>▣</span><b>Announcements</b><small>Read official church notices</small></a>
        <a href="events-program-calendar.html"><span>🗓</span><b>Events & programs</b><small>View the published church calendar</small></a>
        <a href="my-job-description.html"><span>♧</span><b>My job description</b><small>Read your assigned duties</small></a>
        <a href="update-church-attendance.html" class="${!isPastor||!workerIsActive?'disabled':''}"><span>✓</span><b>Update Church attendance</b><small>${isPastor&&workerIsActive?'Submit service attendance for your branch':'Available to active Pastors and Assistant Pastors'}</small></a>
        <a href="id-card.html"><span>▣</span><b>My worker ID card</b><small>View and print your generated card</small></a>
        ${isPastor?'<a href="membership-registration.html"><span>♙</span><b>Membership Registration</b><small>Register and update members in your assigned branch</small></a><a href="branch-membership-overview.html"><span>▦</span><b>Branch Membership Overview</b><small>View active, fluctuating and former members</small></a>':''}
      </div>
      <div class="wp-dashboard-bottom"><section class="wp-panel"><div class="wp-panel-title"><h2>Latest announcements</h2><a href="announcements.html">View all</a></div>${workerAnnouncementCloudError?`<p class="wp-muted">Live church updates could not be loaded: ${esc(workerAnnouncementCloudError)}. Open Announcements to retry.</p>`:''}${announcements.length?announcements.map(a=>`<article class="wp-announcement-preview"><small>${esc(fmtDate(a.createdAt||a.publishedAt))}</small><b>${esc(a.title)}</b><p>${esc(a.body)}</p></article>`).join(''):'<p class="wp-muted">There are no new announcements for your account.</p>'}</section><section class="wp-panel"><div class="wp-panel-title"><h2>Your assigned role</h2><a href="my-job-description.html">Read duties</a></div><h3>${esc(r?.name||worker.role||'Not assigned')}</h3><p>${esc(r?.purpose||'Your role information will appear here.')}</p><a class="wp-primary" href="id-card.html">View generated worker ID card</a></section></div>`);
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
    const warning=workerAnnouncementCloudError?`<div class="wp-panel"><b>Live announcements could not be loaded.</b><p class="wp-muted">${esc(workerAnnouncementCloudError)}</p><button class="wp-secondary" id="wpRetryAnnouncements">Try again</button></div>`:'';
    shell(`${pageHead('CHURCH COMMUNICATION','Announcements','Official notices shared with workers by church administration.')} ${warning}<div class="wp-announcement-list">${items.length?items.map(a=>{const read=!!a.isRead||workerAnnouncementReadIds.has(String(a.id));return `<article class="wp-panel"><div class="wp-announcement-meta">${esc(fmtDate(a.createdAt||a.publishedAt))} · ${esc(a.createdBy||'Church administration')}</div><h2>${esc(a.title)}</h2><p>${esc(a.body).replace(/\n/g,'<br>')}</p>${a.branchId?'<small>Branch-specific notice</small>':''}<div class="wp-announcement-actions"><span class="wp-status-pill">${read?'Read':'Unread'}</span>${read?'<button class="wp-secondary" type="button" disabled>Read</button>':`<button class="wp-secondary" type="button" data-read-announcement="${esc(a.id)}">Mark as read</button>`}</div></article>`;}).join(''):(workerAnnouncementCloudError?'':'<div class="wp-panel"><p class="wp-muted">There are currently no published announcements for your account.</p></div>')}</div>`);
    $('#wpRetryAnnouncements')?.addEventListener('click',async()=>{const b=$('#wpRetryAnnouncements');b.disabled=true;b.textContent='Checking…';await loadWorkerCloudAnnouncements();renderAnnouncements();});
    $$('[data-read-announcement]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await markWorkerAnnouncementRead(b.dataset.readAnnouncement);renderAnnouncements();}catch(error){b.disabled=false;alert(error.message||'Could not mark this announcement as read.');}});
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
  function memberBranchName(id){const b=(db.branches||[]).find(x=>x.id===id);return b?.name||b?.branch_name||'Unknown branch';}
  const MEMBERSHIP_CATEGORIES=[['core','Core'],['committed','Committed'],['congregation','Congregation'],['community','Community'],['crowd','Crowd']];
  function cloudMemberToLocal(row){return {id:row.id,membershipNumber:row.membership_number,fullName:row.full_name,phone:row.phone,homeAddress:row.home_address,country:row.country||'',state:row.state_or_region||'',localGovernment:row.local_government||'',city:row.city||'',town:row.town||'',village:row.village_or_community||'',street:row.street_address||'',postalCode:row.postal_code||'',latitude:row.latitude??null,longitude:row.longitude??null,locationLabel:row.location_label||'',locationProvider:row.location_provider||'',locationReference:row.location_reference||'',maritalStatus:row.marital_status,occupation:row.occupation,status:row.membership_status||'active',initialStatus:row.initial_status||row.membership_status||'active',membershipCategory:row.membership_category||'crowd',branchId:row.branch_id,initialBranchId:row.initial_branch_id||row.branch_id,registeredBy:row.registered_by,registeredByRole:row.registered_by_role,registeredAt:row.registered_at,updatedAt:row.updated_at,profilePhotoPath:row.profile_photo_path||null};}
  function cloudHistoryToLocal(row){const detail=row.event_details||{};return {id:row.id,memberId:row.member_id,membershipNumber:row.membership_number,type:row.event_type,branchId:row.branch_id,fromBranchId:row.from_branch_id,toBranchId:row.to_branch_id,fromStatus:row.from_status,toStatus:row.to_status,fromMembershipCategory:row.from_membership_category,toMembershipCategory:row.to_membership_category,reason:detail.reason||detail.note||detail.note_text||'',details:detail,actorId:row.actor_id,actorName:(db.users||[]).find(u=>String(u.id)===String(row.actor_id))?.fullName||'',eventAt:row.event_at};}
  async function loadWorkerCloudMembers(){
    const client=window.LDC_SUPABASE_CLIENT;
    if(!client)throw new Error('Shared Supabase membership service is unavailable. Check the live project configuration.');
    const {data:userData,error:userError}=await client.auth.getUser();
    if(userError||!userData?.user||userData.user.id!==session.supabaseUserId)throw new Error('Your secure session could not be verified. Sign in again.');
    let all=[];
    for(let from=0;from<5000;from+=1000){const result=await client.from('church_members').select('*').eq('branch_id',workerBranchId).order('registered_at',{ascending:false}).range(from,from+999);if(result.error)throw result.error;const batch=result.data||[];all=all.concat(batch);if(batch.length<1000)break;}
    const ids=all.map(r=>r.id);
    let history=[];
    if(ids.length){for(let i=0;i<ids.length;i+=100){const chunk=ids.slice(i,i+100);const h=await client.from('church_member_history').select('*').in('member_id',chunk).order('event_at',{ascending:false}).limit(5000);if(h.error)throw h.error;history=history.concat(h.data||[]);}}
    const transferResult=await client.from('church_member_transfer_requests').select('*').or(`from_branch_id.eq.${workerBranchId},to_branch_id.eq.${workerBranchId}`).order('requested_at',{ascending:false}).limit(1000);
    const mapped=all.map(cloudMemberToLocal);
    db.churchMembers=(db.churchMembers||[]).filter(m=>String(m.branchId)!==String(workerBranchId)).concat(mapped);
    const memberIds=new Set(ids.map(String));
    db.membershipHistory=(db.membershipHistory||[]).filter(h=>!memberIds.has(String(h.memberId))).concat(history.map(cloudHistoryToLocal));
    if(!transferResult.error)db.membershipTransfers=(db.membershipTransfers||[]).filter(t=>String(t.fromBranchId)!==String(workerBranchId)&&String(t.toBranchId)!==String(workerBranchId)).concat((transferResult.data||[]).map(t=>({id:t.id,memberId:t.member_id,membershipNumber:t.membership_number,fromBranchId:t.from_branch_id,toBranchId:t.to_branch_id,status:t.request_status,requestedBy:t.requested_by,requestedAt:t.requested_at,note:t.request_note,reviewedBy:t.reviewed_by,reviewedAt:t.reviewed_at,reviewNote:t.review_note})));
    save();return mapped;
  }
  function startWorkerMembershipLiveRefresh(){
    if(window.__LDC_WORKER_MEMBERSHIP_REFRESH_BOUND)return;
    window.__LDC_WORKER_MEMBERSHIP_REFRESH_BOUND=true;let busy=false;
    const refresh=async()=>{if(busy||document.visibilityState==='hidden'||page!=='membership-registration'&&page!=='branch-membership-overview')return;busy=true;try{await loadWorkerCloudMembers();const form=document.activeElement?.closest?.('#churchMemberRegistrationForm');if(!form){if(page==='membership-registration')renderMembershipRegistration();else renderBranchMembershipOverview();}}catch(error){console.warn('LDC branch membership refresh failed:',error);}finally{busy=false;}};
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});window.setInterval(refresh,60000);
    try{window.LDC_SUPABASE_CLIENT?.channel('ldc-worker-membership-live').on('postgres_changes',{event:'*',schema:'public',table:'church_members',filter:`branch_id=eq.${workerBranchId}`},refresh).subscribe();}catch(_){}
  }
  function memberPhoneKey(v){return String(v||'').replace(/\D/g,'');}
  function makeMemberNumber(){
    const year=new Date().getFullYear();
    const seq=(db.churchMembers||[]).reduce((max,m)=>{const n=Number(String(m.membershipNumber||'').split('-').pop());return Number.isFinite(n)?Math.max(max,n):max;},0)+1;
    return `LDC-MBR-${year}-${String(seq).padStart(6,'0')}`;
  }
  function memberHistoryEvent(member,type,details={}){
    db.membershipHistory.unshift({id:`membership-history-${crypto.randomUUID?.()||Date.now()}`,memberId:member.id,membershipNumber:member.membershipNumber,type,branchId:member.branchId,actorId:worker.id,actorName:worker.fullName||worker.username,actorRole:worker.role,eventAt:new Date().toISOString(),details,...details});
  }
  function memberStatusPill(status){const s=String(status||'active').toLowerCase();return `<span class="wp-member-status ${esc(s)}">${esc(s)}</span>`;}
  function membershipRows(rows){
    if(!rows.length)return '<div class="wp-panel"><p class="wp-muted">No members have been registered in this branch yet.</p></div>';
    return `<div class="wp-member-table-wrap"><table class="wp-member-table"><thead><tr><th>Member</th><th>Membership ID</th><th>Phone</th><th>Membership category</th><th>Record status</th><th>Registered</th><th>Actions</th></tr></thead><tbody>${rows.map(m=>`<tr>
      <td><b>${esc(m.fullName)}</b><small>${esc(m.occupation||'Occupation not provided')}</small></td><td>${esc(m.membershipNumber)}</td><td>${esc(m.phone)}</td><td><span class="wp-member-category ${esc(m.membershipCategory||'crowd')}">${esc((MEMBERSHIP_CATEGORIES.find(x=>x[0]===m.membershipCategory)?.[1])||'Crowd')}</span></td><td>${memberStatusPill(m.status)}</td><td>${esc(fmtDate(m.registeredAt))}</td>
      <td><div class="wp-member-actions"><button class="wp-secondary" data-member-edit="${esc(m.id)}">Edit details</button><select data-member-status-select="${esc(m.id)}" aria-label="Change membership status"><option value="active" ${m.status==='active'?'selected':''}>Active</option><option value="fluctuating" ${m.status==='fluctuating'?'selected':''}>Fluctuating</option><option value="left" ${m.status==='left'?'selected':''}>Left</option><option value="in_school" ${m.status==='in_school'?'selected':''}>In school</option><option value="travelled_relocated" ${m.status==='travelled_relocated'?'selected':''}>Travelled / relocated</option><option value="passway" ${m.status==='passway'?'selected':''}>Passway</option></select><button class="wp-secondary" data-member-save-status="${esc(m.id)}">Update status</button>${(db.branches||[]).filter(b=>b.id!==m.branchId&&(b.status||b.branch_status||'active')==='active').length?`<select data-member-transfer-target="${esc(m.id)}" aria-label="Select transfer branch"><option value="">Transfer to branch…</option>${(db.branches||[]).filter(b=>b.id!==m.branchId&&(b.status||b.branch_status||'active')==='active').map(b=>`<option value="${esc(b.id)}">${esc(b.name||b.branch_name)}</option>`).join('')}</select><button class="wp-secondary" data-member-transfer="${esc(m.id)}">Request transfer</button>`:''}</div></td>
    </tr>`).join('')}</tbody></table></div>`;
  }
  function renderMembershipRegistration(){
    if(!isPastor||!workerIsActive){
      shell(`${pageHead('CHURCH MEMBERSHIP','Membership registration','Member registration is available only to active pastors and assistant pastors.')}<section class="wp-panel"><h2>Access restricted</h2><p class="wp-muted">Your account must have an active Pastor or Assistant Pastor role and an assigned branch to register church members.</p></section>`);return;
    }
    if(!assignmentIsActive||!workerBranchId||!branch||!branchIsActive){
      const branchLookupMessage=workerBranchAccessError
        ? `The live branch lookup failed: ${esc(workerBranchAccessError)}. Please ask Admin Owner 1 to check the shared Supabase worker profile and assignment permissions.`
        : "Your worker account does not have a recognised active branch. Ask Admin Owner 1 to set your worker profile's Church branch or create an active Worker Assignment in Admin → Worker assignments. Once saved, refresh this page.";
      shell(`${pageHead('CHURCH MEMBERSHIP','Membership registration','Register members under your assigned church branch.')}<section class="wp-panel"><h2>Active branch assignment required</h2><p class="wp-muted">${branchLookupMessage}</p></section>`);return;
    }
    const rows=db.churchMembers.filter(m=>m.branchId===workerBranchId).sort((a,b)=>new Date(b.registeredAt||0)-new Date(a.registeredAt||0));
    const active=rows.filter(m=>m.status==='active').length,fluctuating=rows.filter(m=>m.status==='fluctuating').length,left=rows.filter(m=>m.status==='left').length;
    shell(`${pageHead('CHURCH MEMBERSHIP','Latter Church of Christ Membership Registration','Register members and maintain accurate records for your assigned branch.')}<section class="wp-welcome-banner"><div><span class="wp-eyebrow">PASTOR MEMBERSHIP DESK</span><h2>${esc(branch.name||branch.branch_name||'Your branch')}</h2><p>All records created here are tied to your assigned branch and your worker account.</p></div><div class="wp-welcome-avatar">♙</div></section>
      <div class="wp-metric-grid"><article><span>Total registered</span><strong>${rows.length}</strong></article><article><span>Active</span><strong>${active}</strong></article><article><span>Fluctuating</span><strong>${fluctuating}</strong></article><article><span>Left</span><strong>${left}</strong></article></div>
      <section class="wp-panel"><h2>Register a church member</h2><p class="wp-muted">Complete the details below. A unique Membership ID and registration date are generated automatically.</p>
      <form id="churchMemberRegistrationForm" class="wp-form"><div class="wp-form-grid">
      <label>Full name<input name="fullName" maxlength="160" required autocomplete="name"></label>
      <label>Phone number<input name="phone" type="tel" maxlength="32" required autocomplete="tel" placeholder="Include country code"></label>
      <div class="wp-form-wide wp-member-location-block">
        <label>Search worldwide address <input id="memberLocationSearch" type="search" autocomplete="off" placeholder="Search country, state, LGA / district, city, town, village or street…"></label>
        <div id="memberLocationSuggestions" class="wp-location-suggestions hidden" role="listbox" aria-label="Worldwide location suggestions"></div>
        <div class="wp-location-actions"><button type="button" class="wp-secondary" id="memberUseGps">◎ Use current GPS</button><span id="memberLocationStatus" class="wp-location-status" role="status">Search for a place, use GPS or tap the map. Location permission is requested only when you press the GPS button.</span></div>
        <div id="memberLocationMap" class="wp-location-map" aria-label="Select member address on map"></div>
        <div class="wp-location-fields">
          <label>Country<input name="country" autocomplete="country-name" placeholder="Country" required></label>
          <label>State / Province / Region<input name="state" placeholder="State, province or region"></label>
          <label>Local Government / District<input name="localGovernment" placeholder="LGA, county or district"></label>
          <label>City<input name="city" placeholder="City"></label>
          <label>Town<input name="town" placeholder="Town"></label>
          <label>Village / Community<input name="village" placeholder="Village or community"></label>
          <label>Street and house number<input name="street" autocomplete="street-address" placeholder="Street name and house number"></label>
          <label>Postal / ZIP code<input name="postalCode" autocomplete="postal-code" placeholder="Postal code"></label>
          <label>GPS latitude<input name="latitude" type="number" step="any" min="-90" max="90" placeholder="Captured by GPS or map"></label>
          <label>GPS longitude<input name="longitude" type="number" step="any" min="-180" max="180" placeholder="Captured by GPS or map"></label>
        </div>
        <label class="wp-location-address-label">Full home address<textarea name="homeAddress" rows="2" maxlength="500" required placeholder="Selected address is filled here. You can correct or complete it manually."></textarea></label>
        <input type="hidden" name="locationLabel"><input type="hidden" name="locationProvider"><input type="hidden" name="locationReference">
      </div>
      <label>Marital status<select name="maritalStatus" required><option value="">Select marital status</option><option value="single">Single</option><option value="married">Married</option><option value="widowed">Widowed</option><option value="divorced">Divorced</option><option value="separated">Separated</option><option value="other">Other</option><option value="prefer_not_to_say">Prefer not to say</option></select></label>
      <label>Occupation<input name="occupation" maxlength="120" required></label>
      <label>Member record status<select name="status" required><option value="active">Active</option><option value="fluctuating">Fluctuating</option><option value="left">Left</option><option value="in_school">In school</option><option value="travelled_relocated">Travelled / relocated</option><option value="passway">Passway</option></select></label>
      <label>Membership category<select name="membershipCategory" required><option value="">Select membership category</option>${MEMBERSHIP_CATEGORIES.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label>
      <div class="wp-form-wide wp-member-registration-note"><b>Branch:</b> ${esc(branch.name||branch.branch_name)} · <b>Registered by:</b> ${esc(worker.fullName||worker.username)} (${esc(workerRoleName)})</div>
      </div><button class="wp-primary" type="submit">Register member</button><p id="memberRegistrationFeedback" class="wp-feedback" role="status"></p></form></section>
      <section class="wp-panel"><div class="wp-panel-title"><div><h2>Members in my branch</h2><p class="wp-muted">Search, update member details, change membership status or request a branch transfer.</p></div><span class="wp-status-pill">${rows.length} records</span></div><input id="workerMemberSearch" class="wp-member-search" type="search" placeholder="Search by member name, phone or Membership ID"> <div id="workerMemberRows">${membershipRows(rows)}</div></section>`);
    const form=$('#churchMemberRegistrationForm');
    window.LDCMemberLocationPicker?.init(form);
    form?.addEventListener('submit',async e=>{
      e.preventDefault();const d=Object.fromEntries(new FormData(form).entries());const name=d.fullName.trim(),phone=d.phone.trim(),phoneKey=memberPhoneKey(phone),feedback=$('#memberRegistrationFeedback'),submit=form.querySelector('button[type="submit"]');
      if(!name||!phoneKey||!d.homeAddress.trim()||!d.country.trim()||!d.maritalStatus||!d.occupation.trim()||!MEMBERSHIP_CATEGORIES.some(x=>x[0]===d.membershipCategory)){feedback.textContent='Complete the member name, phone, country, home address, marital status, occupation and membership category.';return;}
      const lat=d.latitude===''?null:Number(d.latitude),lng=d.longitude===''?null:Number(d.longitude);
      if((lat==null)!==(lng==null)||(lat!=null&&(!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat > 90||lng < -180||lng > 180))){feedback.textContent='Enter valid GPS latitude and longitude, or leave both fields blank.';return;}
      const possible=db.churchMembers.find(m=>memberPhoneKey(m.phone)===phoneKey&&String(m.fullName||'').trim().toLowerCase()===name.toLowerCase());
      if(possible){feedback.textContent=`Possible duplicate: ${possible.membershipNumber} already exists under ${memberBranchName(possible.branchId)}. Use the existing membership record; request a transfer if the member has moved branches or ask an administrator to reactivate a former member.`;return;}
      const sharedPhone=db.churchMembers.find(m=>memberPhoneKey(m.phone)===phoneKey);
      if(sharedPhone&&!confirm(`This phone number is already associated with ${sharedPhone.fullName} (${sharedPhone.membershipNumber}) in ${memberBranchName(sharedPhone.branchId)}. Some households share a phone number. Continue only if this is a different person and the number is legitimately shared.`))return;
      const client=window.LDC_SUPABASE_CLIENT;if(!client){feedback.textContent='The shared membership database is unavailable. Nothing has been saved; check Supabase configuration and try again.';return;}
      submit.disabled=true;submit.textContent='Saving member to shared database…';feedback.textContent='';
      try{
        const {data,error}=await client.rpc('register_church_member',{p_branch_id:workerBranchId,p_full_name:name,p_phone:phone,p_home_address:d.homeAddress.trim(),p_marital_status:d.maritalStatus,p_occupation:d.occupation.trim(),p_membership_status:d.status,p_membership_category:d.membershipCategory,p_country:d.country||null,p_state_or_region:d.state||null,p_local_government:d.localGovernment||null,p_city:d.city||null,p_town:d.town||null,p_village_or_community:d.village||null,p_street_address:d.street||null,p_postal_code:d.postalCode||null,p_latitude:lat,p_longitude:lng,p_location_label:d.locationLabel||null,p_location_provider:d.locationProvider||null,p_location_reference:d.locationReference||null});
        if(error)throw error;const row=Array.isArray(data)?data[0]:data;if(!row?.id)throw new Error('Supabase did not return the saved member record.');
        await loadWorkerCloudMembers();audit('Church member registered in shared Supabase database',`${row.membership_number} · ${row.full_name} · ${d.membershipCategory} · ${branch.name||branch.branch_name}`);
        feedback.textContent=`${row.full_name} registered successfully. Membership ID: ${row.membership_number}. Category: ${d.membershipCategory}. The record is now shared with authorized church administrators.`;
        renderMembershipRegistration();
      }catch(error){feedback.textContent=error?.message||'The member could not be saved. Please try again.';feedback.className='wp-feedback error';}
      finally{submit.disabled=false;submit.textContent='Register member';}
    });
    $('#workerMemberSearch')?.addEventListener('input',e=>{const q=e.target.value.toLowerCase();const filtered=db.churchMembers.filter(m=>m.branchId===workerBranchId&&[m.fullName,m.phone,m.membershipNumber].join(' ').toLowerCase().includes(q));$('#workerMemberRows').innerHTML=membershipRows(filtered);});
    $('#workerMemberRows')?.addEventListener('click',async e=>{
      const edit=e.target.closest('[data-member-edit]'),status=e.target.closest('[data-member-save-status]'),transfer=e.target.closest('[data-member-transfer]');
      if(edit){const m=db.churchMembers.find(x=>x.id===edit.dataset.memberEdit&&x.branchId===workerBranchId);if(!m)return;const fullName=prompt('Member full name:',m.fullName);if(fullName===null)return;const phone=prompt('Phone number:',m.phone);if(phone===null)return;const homeAddress=prompt('Home address:',m.homeAddress);if(homeAddress===null)return;const maritalStatus=prompt('Marital status (Single, Married, Widowed, Divorced, Separated, Other):',m.maritalStatus);if(maritalStatus===null)return;const occupation=prompt('Occupation:',m.occupation);if(occupation===null)return;if(!fullName.trim()||!memberPhoneKey(phone)||!homeAddress.trim()||!occupation.trim())return alert('Name, phone, address and occupation are required.');const client=window.LDC_SUPABASE_CLIENT;if(!client)return alert('Shared membership database is unavailable.');try{const {error}=await client.rpc('update_church_member_details',{p_member_id:m.id,p_full_name:fullName.trim(),p_phone:phone.trim(),p_home_address:homeAddress.trim(),p_marital_status:maritalStatus.trim().toLowerCase().replace(/[ -]+/g,'_'),p_occupation:occupation.trim()});if(error)throw error;await loadWorkerCloudMembers();audit('Church member details updated in shared database',m.membershipNumber);renderMembershipRegistration();}catch(error){alert(error.message||'Member details could not be updated.');}}
      if(status){const m=db.churchMembers.find(x=>x.id===status.dataset.memberSaveStatus&&x.branchId===workerBranchId);if(!m)return;const sel=$(`[data-member-status-select="${CSS.escape(m.id)}"]`);const next=sel?.value||m.status;if(next===m.status)return;const reason=prompt(`Reason for changing ${m.fullName} from ${m.status} to ${next}:`);if(reason===null)return;const client=window.LDC_SUPABASE_CLIENT;if(!client)return alert('Shared membership database is unavailable.');try{const {error}=await client.rpc('set_church_member_status',{p_member_id:m.id,p_membership_status:next,p_reason:reason.trim()||'Updated by assigned pastor'});if(error)throw error;await loadWorkerCloudMembers();audit('Church member record status changed in shared database',`${m.membershipNumber}: ${m.status} → ${next}`);renderMembershipRegistration();}catch(error){alert(error.message||'Member status could not be updated.');}}
      if(transfer){const m=db.churchMembers.find(x=>x.id===transfer.dataset.memberTransfer&&x.branchId===workerBranchId);if(!m)return;const target=$(`[data-member-transfer-target="${CSS.escape(m.id)}"]`)?.value;if(!target||target===m.branchId)return alert('Choose a different destination branch.');const branchTarget=db.branches.find(b=>b.id===target);if(!branchTarget)return;const note=prompt(`Reason for transferring ${m.fullName} to ${branchTarget.name||branchTarget.branch_name}:`,'Member relocation');if(note===null||!note.trim())return;const client=window.LDC_SUPABASE_CLIENT;if(!client)return alert('Shared membership database is unavailable.');try{const {error}=await client.rpc('request_church_member_transfer',{p_member_id:m.id,p_to_branch_id:target,p_request_note:note.trim()});if(error)throw error;await loadWorkerCloudMembers();audit('Membership transfer request saved to shared database',`${m.membershipNumber} → ${branchTarget.name||branchTarget.branch_name}`);alert('Transfer request submitted for administrator review.');renderMembershipRegistration();}catch(error){alert(error.message||'Transfer request could not be submitted.');}}

    });
  }
  function renderBranchMembershipOverview(){
    if(!isPastor||!workerIsActive||!assignmentIsActive||!branch){shell(`${pageHead('CHURCH MEMBERSHIP','Branch Membership Overview','Review the membership position of your assigned branch.')}<section class="wp-panel"><p class="wp-muted">This section is available to active Pastors and Assistant Pastors with an assigned branch.</p></section>`);return;}
    const rows=db.churchMembers.filter(m=>m.branchId===workerBranchId).sort((a,b)=>String(a.fullName).localeCompare(String(b.fullName)));const active=rows.filter(m=>m.status==='active').length,fluctuating=rows.filter(m=>m.status==='fluctuating').length,left=rows.filter(m=>m.status==='left').length;
    shell(`${pageHead('BRANCH MEMBERSHIP','Branch Membership Overview','A branch-scoped summary of registered church members.')}<div class="wp-metric-grid"><article><span>Total registered</span><strong>${rows.length}</strong></article><article><span>Active members</span><strong>${active}</strong></article><article><span>Fluctuating members</span><strong>${fluctuating}</strong></article><article><span>Members who left</span><strong>${left}</strong></article></div><section class="wp-panel"><h2>${esc(branch.name||branch.branch_name)} · Member register</h2><input id="workerBranchMemberSearch" class="wp-member-search" type="search" placeholder="Search by name, phone or Membership ID"><div id="workerBranchMemberRows">${membershipRows(rows)}</div><p class="wp-muted">Membership transfers to another branch require review and approval. Member records are retained rather than duplicated or deleted.</p><a class="wp-primary" href="membership-registration.html">Register a member</a></section>`);
    $('#workerBranchMemberSearch')?.addEventListener('input',e=>{const q=e.target.value.toLowerCase();const filtered=db.churchMembers.filter(m=>m.branchId===workerBranchId&&[m.fullName,m.phone,m.membershipNumber].join(' ').toLowerCase().includes(q));$('#workerBranchMemberRows').innerHTML=membershipRows(filtered);});
  }
  function renderAttendanceShell(){
    if(!isPastor||!workerIsActive){
      shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Submit service attendance directly to Admin Owner 1.')}<section class="wp-panel"><h2>Access restricted</h2><p class="wp-muted">Attendance submission is available only to active Pastors and Assistant Pastors.</p></section>`);return;
    }
    if(!assignmentIsActive||!workerBranchId||!branch||!branchIsActive){
      shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Submit service attendance directly to Admin Owner 1.')}<section class="wp-panel"><h2>Active branch assignment required</h2><p class="wp-muted">Your worker account does not have a recognised active branch. Ask Admin Owner 1 to set your worker profile's Church branch or create an active Worker Assignment in Admin → Worker assignments. Once saved, refresh this page.</p></section>`);return;
    }
    const branchName=branch.name||branch.branch_name||'Assigned branch';
    const services=[['sunday_service','Sunday service'],['revival','Revival'],['bible_study','Bible study'],['prayer_meeting','Prayer meeting'],['others','Others']];
    const counts=['men','women','boys','girls','children','newcomers'];
    const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
    const list=()=>db.churchAttendanceSubmissions.filter(r=>r.pastorId===worker.id).sort((a,b)=>String(b.serviceDate||'').localeCompare(String(a.serviceDate||'')));
    const history=()=>{const rows=list();return rows.length?`<div class="wp-member-table-wrap"><table class="wp-member-table"><thead><tr><th>Date / service</th><th>Branch</th><th>Total</th><th>Sent to</th><th>Status</th><th>Note</th></tr></thead><tbody>${rows.map(r=>`<tr><td><b>${esc(fmtDate(r.serviceDate))}</b><small>${esc(r.serviceLabel||r.serviceType||'')}</small></td><td>${esc(r.branchName||branchName)}</td><td><b>${Number(r.total||0).toLocaleString()}</b></td><td>Admin Owner 1</td><td><span class="wp-member-status ${esc(r.status||'pending')}">${esc((r.status||'pending').replaceAll('_',' '))}</span></td><td>${esc(r.reviewNote||'—')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="wp-muted">You have not submitted any service attendance yet.</p>';};
    shell(`${pageHead('PASTOR REPORTING','Update Church attendance','Pastors and Assistant Pastors can submit attendance for their assigned branch directly to Admin Owner 1.')}<section class="wp-welcome-banner"><div><span class="wp-eyebrow">DIRECT SUBMISSION TO ADMIN OWNER 1</span><h2>${esc(branchName)}</h2><p>Submitted by ${esc(worker.fullName||worker.username)} · ${esc(workerRoleName||'Pastor')}</p></div><div class="wp-welcome-avatar">✓</div></section><section class="wp-panel"><div class="wp-panel-title"><div><h2>Church service attendance form</h2><p class="wp-muted">Enter all six categories independently. The system adds all six fields.</p></div><span class="wp-status-pill">Owner inbox</span></div><form id="pastorAttendanceForm" class="wp-form"><div class="wp-form-grid"><label>Church branch<input value="${esc(branchName)}" disabled></label><label>Pastor<input value="${esc(worker.fullName||worker.username)}" disabled></label><label>Service date<input type="date" name="serviceDate" id="pastorServiceDate" max="${today()}" value="${today()}" required></label><label>Service attendance<select name="serviceType" id="pastorServiceType" required>${services.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><label id="pastorOtherServiceWrap" class="wp-form-wide" hidden>Other service name<input name="otherServiceName" id="pastorOtherServiceName" maxlength="100"></label></div><div class="wp-attendance-total"><span>Automatically calculated total</span><strong id="pastorAttendanceTotal">0</strong></div><div class="wp-form-grid wp-attendance-count-grid" id="pastorAttendanceCounts">${counts.map(c=>`<label>${c[0].toUpperCase()+c.slice(1)}<input type="number" name="${c}" min="0" max="1000000" step="1" value="0" required></label>`).join('')}</div><p class="wp-muted">Total = Men + Women + Boys + Girls + Children + Newcomers. Example: 5 + 5 + 5 + 5 + 5 + 5 = 30.</p><label>Pastor's note (optional)<textarea name="pastorNote" rows="3" maxlength="1000"></textarea></label><button class="wp-primary" type="submit">Send attendance directly to Admin Owner 1</button><p id="pastorAttendanceFeedback" class="wp-feedback" role="status"></p></form></section><section class="wp-panel"><div class="wp-panel-title"><div><h2>My attendance submissions</h2><p class="wp-muted">Track the reports you have sent to Admin Owner 1.</p></div></div><div id="pastorAttendanceHistory">${history()}</div></section>`);
    const form=$('#pastorAttendanceForm'),feedback=$('#pastorAttendanceFeedback');
    const updateTotal=()=>{const total=counts.reduce((sum,k)=>sum+Math.max(0,Number(form.elements[k].value)||0),0);$('#pastorAttendanceTotal').textContent=total.toLocaleString();return total;};
    $('#pastorAttendanceCounts')?.addEventListener('input',updateTotal);
    $('#pastorServiceType')?.addEventListener('change',()=>{const on=$('#pastorServiceType').value==='others';$('#pastorOtherServiceWrap').hidden=!on;$('#pastorOtherServiceName').required=on;});
    const refreshPastorAttendance=async()=>{
      const client=window.LDC_SUPABASE_CLIENT;if(!client)return;
      const {data,error}=await client.from('church_service_attendance_reports').select('*').eq('pastor_id',worker.id).order('submitted_at',{ascending:false}).limit(300);
      if(error)throw error;
      db.churchAttendanceSubmissions=(data||[]).map(r=>({id:r.id,branchId:r.branch_id,branchName:r.branch_id===workerBranchId?branchName:memberBranchName(r.branch_id),pastorId:r.pastor_id,pastorName:worker.fullName||worker.username,pastorRole:workerRoleName,serviceDate:String(r.service_date||'').slice(0,10),serviceType:r.service_type,serviceLabel:r.service_type==='others'?(r.other_service_name||'Other service'):String(r.service_type||'').replaceAll('_',' '),men:r.men_count,women:r.women_count,boys:r.boys_count,girls:r.girls_count,children:r.children_count,newcomers:r.newcomers_count,total:r.total_attendance,status:r.report_status,reviewNote:r.review_note||'',submittedAt:r.submitted_at}));
      save();const historyTarget=$('#pastorAttendanceHistory');if(historyTarget)historyTarget.innerHTML=history();
    };
    if(!window.__LDC_PASTOR_ATTENDANCE_ACTIVITY_REFRESH){
      document.addEventListener('ldc-activity-update',event=>{const row=event.detail||{};if(page==='update-church-attendance'&&row.resource_type==='church_service_attendance_reports')refreshPastorAttendance().catch(error=>console.warn('Live pastor attendance status refresh:',error));});
      window.__LDC_PASTOR_ATTENDANCE_ACTIVITY_REFRESH=true;
    }
    refreshPastorAttendance().catch(error=>{console.warn('Pastor attendance history refresh:',error);if(feedback)feedback.textContent='Attendance history could not be refreshed from the shared database.';});
    form?.addEventListener('submit',async e=>{
      e.preventDefault();const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
      try{
        const d=Object.fromEntries(new FormData(form).entries()),date=d.serviceDate,serviceType=d.serviceType,other=(d.otherServiceName||'').trim();
        if(!date||date>today())throw new Error('Choose a valid service date that is not in the future.');
        if(serviceType==='others'&&!other)throw new Error('Enter the name of the other service.');
        const values={};for(const k of counts){const raw=String(form.elements[k].value??'').trim();if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)>1000000)throw new Error(`Enter a whole number from 0 to 1,000,000 for ${k}.`);values[k]=Number(raw);}
        const client=window.LDC_SUPABASE_CLIENT;if(!client)throw new Error('The shared attendance database is unavailable. Check Supabase configuration and reload.');
        const {data:result,error}=await client.rpc('submit_church_service_attendance_to_owner',{p_branch_id:workerBranchId,p_service_date:date,p_service_type:serviceType,p_other_service_name:serviceType==='others'?other:null,p_men_count:values.men,p_women_count:values.women,p_boys_count:values.boys,p_girls_count:values.girls,p_children_count:values.children,p_newcomers_count:values.newcomers,p_pastor_note:String(d.pastorNote||'').trim()||null});
        if(error)throw new Error(error.message||'Attendance could not be submitted to the shared database.');
        const row=Array.isArray(result)?result[0]:result;if(!row?.id)throw new Error('The database did not confirm the attendance submission. Reload the page and check your submission history before trying again.');
        audit('Pastor attendance submitted directly to shared church database',`${branchName} · ${date} · ${serviceType}`);
        feedback.textContent='Attendance has been sent to Admin Owner 1 and recorded in the shared church system.';feedback.classList.remove('error');
        form.reset();$('#pastorServiceDate').value=today();$('#pastorOtherServiceWrap').hidden=true;$('#pastorOtherServiceName').required=false;updateTotal();
        await refreshPastorAttendance();
      }catch(error){feedback.textContent=error.message||'Attendance submission failed.';feedback.classList.add('error');}
      finally{if(button)button.disabled=false;}
    });
    updateTotal();
  }
  // First paint uses the saved local snapshot. Shared Supabase reads run in the
  // background so a slow announcement/calendar/member query cannot hold the page
  // on its loading screen. Repaint only after reads finish and only when no form
  // is actively being edited.
  const safeRefreshView=(renderer)=>{
    const editing=root.querySelector('form:focus-within, form[data-dirty="true"]');
    if(!editing)renderer();
  };
  switch(page){
    case 'overview':
      renderOverview();
      startWorkerAnnouncementLiveRefresh();startWorkerCalendarLiveRefresh();
      Promise.allSettled([loadWorkerCloudAnnouncements(),loadWorkerCalendar(),loadWorkerEventReminderFeed()])
        .then(()=>safeRefreshView(renderOverview));
      break;
    case 'my-profile':renderProfile();break;
    case 'worker-roles':renderRoles();break;
    case 'announcements':
      renderAnnouncements();startWorkerAnnouncementLiveRefresh();
      loadWorkerCloudAnnouncements().then(()=>safeRefreshView(renderAnnouncements)).catch(error=>console.warn('Cloud announcement load:',error));
      break;
    case 'events-program-calendar':
      renderEventsCalendar();startWorkerCalendarLiveRefresh();
      Promise.allSettled([loadWorkerCalendar(),loadWorkerEventReminderFeed()]).then(()=>safeRefreshView(renderEventsCalendar));
      break;
    case 'my-job-description':renderMyJob();break;
    case 'id-card':renderIdCard();break;
    case 'update-church-attendance':renderAttendanceShell();break;
    case 'attendance':renderAttendanceShell();break;
    case 'membership-registration':
      renderMembershipRegistration();startWorkerMembershipLiveRefresh();
      loadWorkerCloudMembers().then(()=>safeRefreshView(renderMembershipRegistration)).catch(error=>console.warn('Cloud member load:',error));
      break;
    case 'branch-membership-overview':
      renderBranchMembershipOverview();startWorkerMembershipLiveRefresh();
      loadWorkerCloudMembers().then(()=>safeRefreshView(renderBranchMembershipOverview)).catch(error=>console.warn('Cloud member load:',error));
      break;
    default:renderOverview();
  }
})();
