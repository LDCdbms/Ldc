/* Pastor church membership attendance returns — local demo store implementation.
   Production deployment must connect this page to Supabase Auth + the migration RPCs. */
(async () => {
  'use strict';
  const STORE='latterday_workers_admin_v2';
  const SESSION='latterday_workers_auth_session_v1';
  const root=document.getElementById('churchAttendanceRoot');
  const $=s=>document.querySelector(s);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uid=()=>`church-attendance-${crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
  const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  let db=null, worker=null, branch=null;
  try{db=JSON.parse(localStorage.getItem(STORE)||'null');}catch(e){db=null;}
  let session=null;try{session=JSON.parse(localStorage.getItem(SESSION)||'null');}catch(e){session=null;}
  if(!db||!Array.isArray(db.users)||!session||session.portal!=='worker') { location.replace('index.html'); return; }
  if(!window.LDC_LIVE_AUTH||!(await window.LDC_LIVE_AUTH.verifySession(session))) { try{localStorage.removeItem(SESSION);}catch(_){} location.replace('index.html'); return; }
  worker=db.users.find(u=>u.id===session.userId&&!u.isAdmin&&!u.isOwner);
  if(!worker||worker.status!=='active'||!/pastor/i.test(String(worker.role||''))){root.innerHTML='<section class="ca-card"><h1>Access not available</h1><p>This form is only available to active workers whose assigned role includes Pastor.</p><a class="ca-button" href="index.html">Return to worker dashboard</a></section>';return;}
  const assignments=(db.workerAssignments||[]).filter(a=>a.workerId===worker.id&&a.status==='active').sort((a,b)=>String(b.startDate).localeCompare(String(a.startDate)));
  const branchId=assignments[0]?.branchId||worker.branchId||null;
  branch=(db.branches||[]).find(b=>b.id===branchId)||null;
  if(!Array.isArray(db.churchAttendanceSubmissions))db.churchAttendanceSubmissions=[];
  if(!Array.isArray(db.audit))db.audit=[];
  if(!branch){root.innerHTML=`<section class="ca-card"><div class="ca-eyebrow">PASTOR PORTAL</div><h1>Church service attendance</h1><p>Your account does not have an active church branch assignment. Please contact the church administration before submitting attendance.</p><a class="ca-button" href="index.html">Return to worker dashboard</a></section>`;return;}
  const serviceOptions=[['sunday_service','Sunday service'],['revival','Revival'],['bible_study','Bible study'],['prayer_meeting','Prayer meeting'],['others','Others']];
  const branchLabel=branch.name||branch.branch_name||'Assigned branch';
  root.innerHTML=`
    <div class="ca-heading"><div><p class="ca-eyebrow">PASTOR SERVICE REPORTING</p><h1>Church attendance form</h1><p>Submit the membership attendance for a service held at your assigned church branch.</p></div><div class="ca-branch-chip"><span>Assigned branch</span><strong>${esc(branchLabel)}</strong></div></div>
    <section class="ca-card">
      <div class="ca-card-title"><div><h2>Service information</h2><p>Choose the actual service date and service type.</p></div><span class="ca-lock">Assigned to you</span></div>
      <form id="pastorAttendanceForm">
        <div class="ca-grid">
          <label>Church branch<input value="${esc(branchLabel)}" disabled><input type="hidden" name="branchId" value="${esc(branch.id)}"></label>
          <label>Pastor<input value="${esc(worker.fullName||worker.username)}" disabled></label>
          <label>Service date<input type="date" name="serviceDate" id="serviceDate" value="${today()}" max="${today()}" required></label>
          <label>Service attendance<select name="serviceType" id="serviceType" required>${serviceOptions.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label>
          <label id="otherServiceWrap" class="ca-hidden">Other service name<input type="text" name="otherServiceName" id="otherServiceName" maxlength="100" placeholder="Enter service name"></label>
        </div>
        <div class="ca-divider"></div>
        <div class="ca-section-heading"><div><h2>Members attendance</h2><p>Enter each count as a whole number. Children includes Boys and Girls.</p></div><div class="ca-total"><span>Total attendance</span><strong id="caTotal">0</strong></div></div>
        <div class="ca-count-grid">
          <label><span>Men</span><input type="number" name="men" id="men" min="0" step="1" value="0" required></label>
          <label><span>Women</span><input type="number" name="women" id="women" min="0" step="1" value="0" required></label>
          <label><span>Children <small>(total)</small></span><input type="number" name="children" id="children" min="0" step="1" value="0" required></label>
          <label><span>Boys <small>(included in children)</small></span><input type="number" name="boys" id="boys" min="0" step="1" value="0" required></label>
          <label><span>Girls <small>(included in children)</small></span><input type="number" name="girls" id="girls" min="0" step="1" value="0" required></label>
          <label><span>Newcomers <small>(included above)</small></span><input type="number" name="newcomers" id="newcomers" min="0" step="1" value="0" required></label>
        </div>
        <div class="ca-total-explain">The total is calculated automatically as <b>Men + Women + Children</b>. Boys and Girls are breakdowns of the Children figure; newcomers are included in the relevant age/gender category and are not counted twice.</div>
        <label class="ca-note-label">Pastor's note <small>(optional)</small><textarea name="pastorNote" rows="3" maxlength="1000" placeholder="Optional notes about the service, special attendance circumstances, or corrections."></textarea></label>
        <div class="ca-form-footer"><p id="caFeedback" class="ca-feedback" role="status"></p><button class="ca-button" type="submit">Submit attendance to Branch Attendance Manager</button></div>
      </form>
    </section>
    <section class="ca-card"><div class="ca-card-title"><div><h2>My submitted attendance reports</h2><p>Track reports you have sent for this branch.</p></div></div><div id="caHistory" class="ca-history"></div></section>
    <p class="ca-privacy-note">Your report is sent to the LDC BRANCH ATTENDANCE MANAGER for review. The monthly consolidated report is then submitted to Admin Owner 1. Submitted figures remain traceable, and corrections are documented.</p>`;

  const countIds=['men','women','children','boys','girls','newcomers'];
  function number(id){const val=Number(document.getElementById(id).value||0);return Number.isInteger(val)&&val>=0?val:0;}
  function total(){const n=number('men')+number('women')+number('children');$('#caTotal').textContent=n.toLocaleString();return n;}
  function feedback(message,error=false){const el=$('#caFeedback');el.textContent=message;el.className='ca-feedback '+(error?'error':'success');}
  function addAudit(action,details){db.audit.unshift({at:new Date().toISOString(),actor:worker.username,action,details});db.audit=db.audit.slice(0,1000);}
  function save(){try{localStorage.setItem(STORE,JSON.stringify(db));return true;}catch(e){feedback('Your browser storage is full. Please contact administration.',true);return false;}}
  function renderHistory(){const rows=db.churchAttendanceSubmissions.filter(s=>s.pastorId===worker.id).sort((a,b)=>String(b.serviceDate).localeCompare(String(a.serviceDate)));$('#caHistory').innerHTML=rows.length?rows.map(s=>`<article class="ca-history-row"><div><strong>${esc(s.serviceLabel||s.serviceType)} · ${esc(s.serviceDate)}</strong><small>${esc(branchLabel)} · Total ${Number(s.total||0).toLocaleString()}</small>${s.reviewNote?`<p class="ca-review-note">Manager note: ${esc(s.reviewNote)}</p>`:''}</div><span class="ca-status ${esc(s.status||'pending')}">${esc((s.status||'pending').replaceAll('_',' '))}</span></article>`).join(''):'<p class="ca-empty">You have not submitted any church service attendance yet.</p>';}
  countIds.forEach(id=>document.getElementById(id).addEventListener('input',total));
  $('#serviceType').addEventListener('change',()=>{const isOther=$('#serviceType').value==='others';$('#otherServiceWrap').classList.toggle('ca-hidden',!isOther);$('#otherServiceName').required=isOther;});
  $('#pastorAttendanceForm').addEventListener('submit',e=>{
    e.preventDefault();const form=e.currentTarget;const d=Object.fromEntries(new FormData(form).entries());
    const date=d.serviceDate,serviceType=d.serviceType,other=d.otherServiceName.trim();
    if(!date||date>today()){feedback('Select a valid service date that is not in the future.',true);return;}
    if(serviceType==='others'&&!other){feedback('Enter the name of the other service.',true);return;}
    const values={};for(const k of countIds){const raw=String(form.elements[k].value??'').trim();if(raw===''||!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)>1000000){feedback(`Enter a whole number between 0 and 1,000,000 for ${k}.`,true);return;}values[k]=Number(raw);}
    if(values.boys+values.girls>values.children){feedback('Boys plus Girls cannot exceed the Children total.',true);return;}
    const attendanceTotal=values.men+values.women+values.children;
    if(values.newcomers>attendanceTotal){feedback('Newcomers cannot be greater than the total attendance.',true);return;}
    const label=serviceType==='others'?other:serviceOptions.find(x=>x[0]===serviceType)[1];
    const existing=db.churchAttendanceSubmissions.find(s=>s.branchId===branch.id&&s.serviceDate===date&&s.serviceType===serviceType);
    if(existing&&existing.pastorId!==worker.id){feedback('A report for this branch, date and service already exists. Contact the Branch Attendance Manager if a correction is needed.',true);return;}
    if(existing&&['reviewed'].includes(existing.status)){feedback('This report has already been reviewed. Contact the Branch Attendance Manager to request an official correction.',true);return;}
    const row={...(existing||{id:uid(),submittedAt:new Date().toISOString()}),branchId:branch.id,branchName:branchLabel,pastorId:worker.id,pastorName:worker.fullName||worker.username,workerId:worker.workerId||'',serviceDate:date,serviceType,serviceLabel:label,...values,total:attendanceTotal,pastorNote:d.pastorNote.trim(),status:'pending',reviewNote:'',updatedAt:new Date().toISOString()};
    if(existing){Object.assign(existing,row);}else db.churchAttendanceSubmissions.unshift(row);
    addAudit(existing?'Pastor attendance report corrected and resubmitted':'Pastor church attendance submitted',`${branchLabel} · ${date} · ${label} · ${attendanceTotal}`);
    if(!save())return;feedback(existing?'Corrected report resubmitted to the Branch Attendance Manager.':'Attendance successfully submitted to the Branch Attendance Manager.');form.reset();$('#serviceDate').value=today();countIds.forEach(id=>document.getElementById(id).value='0');$('#otherServiceWrap').classList.add('ca-hidden');$('#otherServiceName').required=false;total();renderHistory();
  });
  renderHistory();total();
})();
