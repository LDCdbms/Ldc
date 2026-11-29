/*
 * Worker monitoring, assignments, branch accountability, employment lifecycle,
 * performance review and payroll verification extension.
 * Current front end persists demo data in localStorage. Supabase migration
 * provides the production schema/RLS foundation; wire API calls before go-live.
 */
(function () {
  'use strict';

  const PAGE_NAMES = [
    'monitoringDashboard', 'assignments', 'attendanceVerification',
    'monthlyVerification', 'branchReports', 'inactiveWorkers',
    'performanceReviews', 'employmentRecords', 'payrollVerification',
    'myAttendance'
  ];
  const nowISO = () => new Date().toISOString();
  const dateISO = () => new Date().toISOString().slice(0, 10);
  const monthISO = () => new Date().toISOString().slice(0, 7);
  const id = prefix => `${prefix}-${(crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)}`;
  const byId = workerId => db.users.find(u => u.id === workerId && !u.isOwner) || null;
  const branchById = branchId => db.branches.find(b => b.id === branchId) || null;
  const branchName = branchId => branchById(branchId)?.name || 'Not assigned';
  const isWorkerAccount = () => !!current && !current.isAdmin && !current.isOwner;
  const isMonitoringAdmin = () => !!current && (current.isOwner || current.adminRole === 'Workers Monitoring & Accountability Administrator' || hasPermission('manage_worker_monitoring') || (hasPermission('view_worker_monitoring') && !hasPermission('verify_branch_workers')));
  const isBranchReviewer = () => !!current && (hasPermission('verify_branch_workers') || hasPermission('view_worker_monitoring')); 
  const isBranchSupervisor = () => !!current?.isAdmin && hasPermission('verify_branch_workers') && !!current.assignedBranchId;
  const scopedBranchId = () => !!current && !current.isOwner && current.assignedBranchId ? current.assignedBranchId : null;
  const scopeWorkers = () => db.users.filter(u => !u.isOwner && (!scopedBranchId() || u.branchId === scopedBranchId() || activeAssignment(u.id)?.branchId === scopedBranchId()));
  const activeAssignment = workerId => (db.workerAssignments || []).filter(a => a.workerId === workerId && a.status === 'active').sort((a,b) => String(b.startDate).localeCompare(String(a.startDate)))[0] || null;
  const permitted = permission => !!current && (current.isOwner || hasPermission(permission));
  const audit = (action, details) => { if (typeof logAction === 'function') logAction(action, details); };
  const persist = () => { saveDB(); refreshVisibility(); };
  const esc = value => safe(value ?? '');
  const toDate = value => value ? new Date(`${value}T00:00:00`) : null;
  const monthStart = month => `${month}-01`;
  const monthEnd = month => { const d = new Date(`${month}-01T00:00:00`); d.setMonth(d.getMonth()+1); d.setDate(0); return d.toISOString().slice(0,10); };
  const permissions = [
    ['view_worker_monitoring','View worker monitoring dashboard'],
    ['manage_worker_monitoring','Manage monitoring reviews and verification'],
    ['manage_assignments','Create and update worker assignments'],
    ['verify_branch_workers','Verify workers for assigned branch'],
    ['view_branch_reports','View branch activity reports'],
    ['manage_branch_reports','Submit branch activity reports'],
    ['record_branch_attendance','Record attendance for assigned branch'],
    ['review_performance','Create worker performance reviews'],
    ['view_employment_records','View employment lifecycle records'],
    ['manage_employment_records','Submit employment recommendations (owner approves)'],
    ['view_payroll_verification','View payroll verification batches'],
    ['manage_payroll_verification','Prepare payroll verification batches'],
  ];

  // Extend the permission catalogue used by Admin Owner 1's permission editor.
  if (Array.isArray(window.PERMISSIONS)) permissions.forEach(p => window.PERMISSIONS.push(p));
  else if (typeof PERMISSIONS !== 'undefined') permissions.forEach(p => { if (!PERMISSIONS.some(x => x[0] === p[0])) PERMISSIONS.push(p); });

  // Ensure demo-store buckets exist so this patch is safe over earlier versions.
  const arrays = [
    'workerAssignments','assignmentHistory','workerAttendance','monthlyVerifications',
    'branchReports','monitoringFlags','performanceReviews','employmentEvents',
    'payrollBatches','payrollItems'
  ];
  arrays.forEach(key => { if (!Array.isArray(db[key])) db[key] = []; });

  const roleTemplates = [
    {
      name: 'Workers Monitoring & Accountability Administrator',
      pdfFile: '10-workers-monitoring-accountability-administrator.pdf',
      description: 'Monitors worker assignments, attendance, monthly verification, inactivity alerts, branch reports and performance reviews across the church. This role gathers evidence and recommendations but cannot independently change employment status or authorize payroll.',
      duties: [
        'Review active worker assignments and confirm each worker has a current branch, role, start date and expected service schedule.',
        'Review attendance records and monthly branch verification reports; follow up on missing or inconsistent records.',
        'Investigate potential inactivity flags fairly, record evidence and give workers and branch supervisors an opportunity to explain exceptions.',
        'Prepare monitoring summaries for Admin Owner 1, including workers who may have resigned, retired, transferred or stopped attending.',
        'Conduct or coordinate annual performance reviews and retain a dated history of findings and recommendations.',
        'Refer final suspension, termination, resignation acceptance, retirement approval and salary decisions to Admin Owner 1 or the proper delegated authority.',
        'Keep personal and attendance information confidential and maintain an audit trail for every review.'
      ],
      standards: 'Impartiality, evidence-based reporting, confidentiality, fairness, consistency, safeguarding awareness and respect for due process.',
      permissions: ['view_workers','view_worker_monitoring','manage_worker_monitoring','manage_assignments','view_branch_reports','review_performance','view_employment_records','manage_employment_records','view_reports']
    },
    {
      name: 'Branch Supervisor',
      pdfFile: '11-branch-supervisor.pdf',
      description: 'Confirms worker activity and service attendance at one church branch assigned by Admin Owner 1. Access is limited to that branch and cannot be used to change worker salaries or make final employment decisions.',
      duties: [
        'Confirm the list of workers assigned to the branch and report assignment changes promptly.',
        'Record attendance at scheduled services, meetings, outreach and approved events accurately.',
        'Complete monthly verification for every worker assigned to the branch, including approved leave and unresolved cases.',
        'Submit a monthly branch report with services held, attendance totals, concerns and follow-up actions.',
        'Report possible resignations, prolonged absence, relocation or retirement to the Monitoring Administrator and Admin Owner 1.',
        'Provide workers a fair opportunity to explain absence, illness, family emergencies, approved leave or record errors.',
        'Do not set salaries, approve payroll, appoint administrators, sack workers or change employment status.'
      ],
      standards: 'Local knowledge, accuracy, reliability, fairness, respectful communication, confidentiality and timely reporting.',
      permissions: ['verify_branch_workers','view_branch_reports','manage_branch_reports','record_branch_attendance','view_worker_monitoring','review_performance','manage_employment_records']
    }
  ];
  roleTemplates.forEach(template => {
    if (!db.adminRoles.some(r => r.name === template.name)) db.adminRoles.push({...template, duties:[...template.duties], permissions:[...template.permissions], accountabilityTemplate:true});
  });
  const financeRole = db.adminRoles.find(r => r.name === 'Finance & Salary Administrator');
  if (financeRole) {
    ['view_payroll_verification','manage_payroll_verification'].forEach(p => { if (!financeRole.permissions.includes(p)) financeRole.permissions.push(p); });
  }
  persist();

  function canAccessPage(name) {
    if (name === 'myAttendance') return isWorkerAccount();
    if (name === 'monitoringDashboard' || name === 'inactiveWorkers') return isMonitoringAdmin() || isBranchSupervisor();
    if (name === 'assignments') return permitted('manage_assignments') || isMonitoringAdmin();
    if (name === 'attendanceVerification') return permitted('record_branch_attendance') || permitted('manage_attendance') || permitted('verify_branch_workers');
    if (name === 'monthlyVerification') return permitted('verify_branch_workers') || permitted('manage_worker_monitoring');
    if (name === 'branchReports') return permitted('view_branch_reports') || permitted('manage_branch_reports') || isMonitoringAdmin();
    if (name === 'performanceReviews') return permitted('review_performance') || isMonitoringAdmin();
    if (name === 'employmentRecords') return permitted('view_employment_records') || permitted('manage_employment_records') || isOwner();
    if (name === 'payrollVerification') return permitted('view_payroll_verification') || permitted('manage_payroll_verification') || isOwner();
    return false;
  }

  // Add navigation in the existing Admin and Worker portals, using the existing page router.
  const nav = document.querySelector('.side-nav');
  if (nav && !document.getElementById('accountabilityNavGroup')) {
    const group = document.createElement('div');
    group.id = 'accountabilityNavGroup';
    group.className = 'accountability-nav-group';
    group.innerHTML = `
      <div class="nav-section-label" data-admin-only="true">WORKER ACCOUNTABILITY</div>
      <button class="nav-item accountability-nav" data-page="monitoringDashboard" data-permission="view_worker_monitoring" data-admin-only="true">◉ <span>Monitoring dashboard</span></button>
      <button class="nav-item accountability-nav" data-page="assignments" data-permission="manage_assignments" data-admin-only="true">⌖ <span>Worker assignments</span></button>
      <button class="nav-item accountability-nav" data-page="attendanceVerification" data-permission="record_branch_attendance" data-admin-only="true">✓ <span>Attendance verification</span></button>
      <button class="nav-item accountability-nav" data-page="monthlyVerification" data-permission="verify_branch_workers" data-admin-only="true">▦ <span>Monthly verification</span></button>
      <button class="nav-item accountability-nav" data-page="branchReports" data-permission="view_branch_reports" data-admin-only="true">▤ <span>Branch reports</span></button>
      <button class="nav-item accountability-nav" data-page="inactiveWorkers" data-permission="view_worker_monitoring" data-admin-only="true">⚑ <span>Inactive worker alerts</span></button>
      <button class="nav-item accountability-nav" data-page="performanceReviews" data-permission="review_performance" data-admin-only="true">✦ <span>Performance reviews</span></button>
      <button class="nav-item accountability-nav" data-page="employmentRecords" data-permission="view_employment_records" data-admin-only="true">▣ <span>Employment records</span></button>
      <button class="nav-item accountability-nav" data-page="payrollVerification" data-permission="view_payroll_verification" data-admin-only="true">₦ <span>Payroll verification</span></button>
      <button class="nav-item accountability-nav" data-page="myAttendance" data-worker-only="true">✓ <span>My duty check-ins</span></button>`;
    nav.appendChild(group);
    nav.addEventListener('click', event => {
      const button = event.target.closest('.accountability-nav');
      if (!button) return;
      event.preventDefault();
      if (!canAccessPage(button.dataset.page)) return alert('Your account does not have permission to open this section.');
      goPage(button.dataset.page);
    });
  }

  const pageArea = document.querySelector('.page-area');
  const pageTemplates = {
    monitoringDashboard: `
      <div class="page-heading"><div><p class="eyebrow">WORKER ACCOUNTABILITY</p><h2>Monitoring dashboard</h2><p class="muted">A fair, evidence-based view of assignments, attendance verification and follow-up items.</p></div></div>
      <div id="accountabilityMetrics" class="accountability-metrics"></div>
      <div class="accountability-two-col"><div class="panel"><div class="panel-head"><h3>Open follow-up alerts</h3><span class="count-tag" id="monitoringAlertCount">0 open</span></div><div id="monitoringAlertList" class="accountability-list"></div></div><div class="panel"><h3>Verification progress</h3><div id="monitoringProgress" class="accountability-list"></div></div></div>
      <div class="panel"><div class="panel-head"><h3>Latest branch reports</h3><button class="secondary" data-accountability-go="branchReports">View branch reports</button></div><div id="monitoringBranchReports" class="accountability-list"></div></div>`,
    assignments: `
      <div class="page-heading"><div><p class="eyebrow">MINISTRY PLACEMENT</p><h2>Worker assignments</h2><p class="muted">Keep current and previous roles, branches, schedules and supervisors on record.</p></div></div>
      <div class="permission-note"><b>Assignment history:</b> Changing an assignment closes the previous placement and creates a new dated record. It does not erase where the worker previously served.</div>
      <div class="panel"><h3>Create or reassign a worker placement</h3><form id="assignmentForm" class="accountability-form">
        <label>Worker<select id="assignmentWorker" required></select></label><label>Church branch<select id="assignmentBranch" required></select></label>
        <label>Assigned worker role<input id="assignmentRole" required placeholder="e.g. Pastor"></label><label>Department<input id="assignmentDepartment" required placeholder="e.g. Pastoral"></label>
        <label>Branch supervisor<select id="assignmentSupervisor"><option value="">Not assigned</option></select></label><label>Start date<input id="assignmentStart" type="date" required></label>
        <fieldset class="schedule-field"><legend>Expected service days</legend><div id="assignmentDays" class="day-picks">${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map(day=>`<label><input type="checkbox" value="${day}" checked> ${day.slice(0,3)}</label>`).join('')}</div></fieldset>
        <label>Expected services per month<input id="assignmentFrequency" type="number" min="0" max="40" value="4"></label><label>Assignment notes<textarea id="assignmentNotes" rows="2" placeholder="Optional assignment instructions"></textarea></label>
        <button class="primary" type="submit">Save assignment</button><p id="assignmentMessage" class="message" role="status"></p></form></div>
      <div class="panel"><div class="panel-head"><h3>Assignment register & history</h3><div class="accountability-inline"><input id="assignmentSearch" class="search" placeholder="Search worker, branch, role..."><button id="exportAssignmentHistoryBtn" class="secondary" type="button">Export assignment history</button></div></div><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Role / department</th><th>Branch</th><th>Supervisor</th><th>Period</th><th>Status</th></tr></thead><tbody id="assignmentTable"></tbody></table></div></div>`,
    attendanceVerification: `
      <div class="page-heading"><div><p class="eyebrow">BRANCH OPERATIONS</p><h2>Attendance verification</h2><p class="muted">Record attendance for each service or approved worker activity.</p></div></div>
      <div class="panel"><form id="branchAttendanceForm" class="accountability-form"><label>Branch<select id="attendanceBranch" required></select></label><label>Service / activity<input id="branchAttendanceEvent" required placeholder="Sunday worship service"></label><label>Date<input id="branchAttendanceDate" type="date" required></label><label>Record note <span class="optional">(optional)</span><input id="branchAttendanceNote" placeholder="Service / meeting details"></label><div class="field-span"><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Role</th><th>Attendance</th></tr></thead><tbody id="branchAttendanceTable"></tbody></table></div></div><button class="primary" type="submit">Save attendance register</button></form></div>
      <div class="panel"><h3>Recent attendance confirmations</h3><div id="attendanceVerificationList" class="accountability-list"></div></div>`,
    monthlyVerification: `
      <div class="page-heading"><div><p class="eyebrow">MONTHLY ACCOUNTABILITY</p><h2>Monthly worker verification</h2><p class="muted">Branch supervisors confirm each assigned worker monthly. Monitoring staff review exceptions.</p></div></div>
      <div class="permission-note"><b>Fair review:</b> Missing confirmation or low attendance creates a follow-up item; it is not proof of misconduct and does not automatically stop salary.</div>
      <div class="panel"><div class="accountability-inline"><label>Verification month<input id="verificationMonth" type="month" value="${monthISO()}"></label><label>Branch<select id="verificationBranch"></select></label><button id="generateVerificationBtn" class="primary" type="button">Prepare monthly register</button></div></div>
      <div class="panel"><div class="panel-head"><h3>Monthly verification register</h3><span id="verificationSummary" class="count-tag"></span></div><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Role</th><th>Branch</th><th>Status</th><th>Verified by / note</th><th>Action</th></tr></thead><tbody id="monthlyVerificationTable"></tbody></table></div></div>`,
    branchReports: `
      <div class="page-heading"><div><p class="eyebrow">BRANCH REPORTING</p><h2>Branch activity reports</h2><p class="muted">A monthly record of services, assigned workers, attendance and follow-up concerns.</p></div></div>
      <div class="panel"><h3>Submit a monthly branch report</h3><form id="branchReportForm" class="accountability-form"><label>Branch<select id="branchReportBranch" required></select></label><label>Report month<input id="branchReportMonth" type="month" value="${monthISO()}" required></label><label>Services / meetings held<input id="branchServicesHeld" type="number" min="0" value="4" required></label><label>Workers present in total<input id="branchWorkersPresent" type="number" min="0" value="0" required></label><label>Workers absent / excused<input id="branchWorkersAbsent" type="number" min="0" value="0" required></label><label>Issues requiring follow-up<input id="branchIssuesCount" type="number" min="0" value="0" required></label><label class="field-span">Report details / actions<textarea id="branchReportNotes" rows="4" placeholder="Summarize attendance, worker changes, issues and actions taken."></textarea></label><button class="primary" type="submit">Submit branch report</button></form></div>
      <div class="panel"><h3>Submitted branch reports</h3><div id="branchReportList" class="accountability-list"></div></div>`,
    inactiveWorkers: `
      <div class="page-heading"><div><p class="eyebrow">FOLLOW-UP QUEUE</p><h2>Potential inactivity alerts</h2><p class="muted">Identify records that need confirmation; investigate before taking employment or payroll action.</p></div></div>
      <div class="permission-note"><b>Do not assume:</b> A missing attendance entry can be a reporting gap, approved leave, illness or another legitimate reason. Contact the worker and branch supervisor before drawing conclusions.</div>
      <div id="inactiveAlertSummary" class="accountability-metrics"></div><div class="panel"><div class="panel-head"><h3>Workers requiring follow-up</h3><button id="refreshInactiveAlerts" class="secondary" type="button">Refresh checks</button></div><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Branch / role</th><th>Signal</th><th>Last confirmed</th><th>Action</th></tr></thead><tbody id="inactiveWorkersTable"></tbody></table></div></div>
      <div class="panel"><h3>Open and resolved investigation notes</h3><div id="monitoringFlagsList" class="accountability-list"></div></div>`,
    performanceReviews: `
      <div class="page-heading"><div><p class="eyebrow">WORKER DEVELOPMENT</p><h2>Performance reviews</h2><p class="muted">Record regular, fair reviews of service, reliability, conduct and support needs.</p></div></div>
      <div class="panel"><h3>Record a performance review</h3><form id="performanceReviewForm" class="accountability-form"><label>Worker<select id="reviewWorker" required></select></label><label>Review date<input id="reviewDate" type="date" value="${dateISO()}" required></label><label>Review cycle<select id="reviewCycle"><option value="annual">Annual review</option><option value="mid_year">Mid-year review</option><option value="probation">Probation review</option><option value="special">Special review</option></select></label><label>Attendance / reliability (1–5)<select id="reviewAttendance"><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3" selected>3 — Satisfactory</option><option value="2">2 — Needs support</option><option value="1">1 — Serious concern</option></select></label><label>Commitment (1–5)<select id="reviewCommitment"><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3" selected>3 — Satisfactory</option><option value="2">2 — Needs support</option><option value="1">1 — Serious concern</option></select></label><label>Role responsibilities (1–5)<select id="reviewDuties"><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3" selected>3 — Satisfactory</option><option value="2">2 — Needs support</option><option value="1">1 — Serious concern</option></select></label><label>Conduct / teamwork (1–5)<select id="reviewConduct"><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3" selected>3 — Satisfactory</option><option value="2">2 — Needs support</option><option value="1">1 — Serious concern</option></select></label><label class="field-span">Strengths and evidence<textarea id="reviewStrengths" rows="3"></textarea></label><label class="field-span">Support or improvement plan<textarea id="reviewSupport" rows="3"></textarea></label><label class="field-span">Recommendation<textarea id="reviewRecommendation" rows="2" placeholder="Training, mentoring, follow-up, commendation, etc."></textarea></label><button class="primary" type="submit">Save performance review</button></form></div>
      <div class="panel"><h3>Performance review history</h3><div id="performanceReviewList" class="accountability-list"></div></div>`,
    employmentRecords: `
      <div class="page-heading"><div><p class="eyebrow">EMPLOYMENT LIFECYCLE</p><h2>Employment records</h2><p class="muted">Track resignations, retirements, termination, approved leave and transfers without deleting worker history.</p></div></div>
      <div class="permission-note"><b>Owner approval:</b> Other administrators may submit evidence-based recommendations. Only Admin Owner 1 can approve a resignation, retirement or termination and change the final employment status.</div>
      <div class="panel"><h3>Submit an employment event / recommendation</h3><form id="employmentEventForm" class="accountability-form"><label>Worker<select id="employmentWorker" required></select></label><label>Event type<select id="employmentType"><option value="resignation">Resignation</option><option value="retirement">Retirement</option><option value="termination">Termination / dismissal</option><option value="transfer">Transfer to another branch</option><option value="leave">Approved leave</option><option value="return_from_leave">Return from leave</option><option value="reactivation">Reactivate worker (owner review)</option></select></label><label>Effective date<input id="employmentEffectiveDate" type="date" value="${dateISO()}" required></label><label id="employmentNewBranchWrap" class="hidden">New branch<select id="employmentNewBranch"></select></label><div id="retirementDetailsWrap" class="field-span hidden"><div class="accountability-form"><label>Retirement category<select id="retirementCategory"><option value="normal">Normal retirement</option><option value="early">Early retirement</option><option value="medical">Medical retirement</option><option value="other">Other / special approval</option></select></label><label>Service start date<input id="retirementServiceStart" type="date"></label><p id="retirementServiceYears" class="small-note">Years of service will be calculated from the service start date.</p></div></div><label class="field-span">Reason / supporting note<textarea id="employmentReason" rows="3" required placeholder="Record the notice, approval reference or supporting context."></textarea></label><label class="field-span">Final salary, outstanding benefits or handover note <span class="optional">(optional)</span><textarea id="employmentSettlementNote" rows="2" placeholder="Record any outstanding salary, benefits, property handover or clearance note."></textarea></label><button class="primary" type="submit">${isOwner()?'Record employment event':'Submit recommendation for owner review'}</button></form></div>
      <div class="panel"><div class="panel-head"><h3>Employment event register</h3><div class="accountability-inline"><select id="employmentEventFilter"><option value="all">All events</option><option value="resignation">Resignations</option><option value="retirement">Retirements</option><option value="termination">Terminations</option><option value="transfer">Transfers</option><option value="leave">Leave records</option><option value="return_from_leave">Returns from leave</option><option value="reactivation">Reactivations</option></select><button id="exportEmploymentBtn" class="secondary" type="button">Export employment CSV</button></div></div><div class="table-wrap"><table><thead><tr><th>Worker / last assignment</th><th>Event</th><th>Effective date</th><th>Submitted by</th><th>Status</th><th>Action</th></tr></thead><tbody id="employmentEventsTable"></tbody></table></div></div>
      <div class="panel"><h3>Employment status registers</h3><p class="muted">Historical status and event details are retained. Resigned, retired, terminated and transferred records are not deleted.</p><div id="employmentStatusLists" class="employment-status-grid"></div></div>`,
    payrollVerification: `
      <div class="page-heading"><div><p class="eyebrow">PAYROLL SAFEGUARD</p><h2>Monthly payroll verification</h2><p class="muted">Prepare a payroll control register after branch and worker verification; Admin Owner 1 authorizes the final batch.</p></div></div>
      <div class="permission-note"><b>Salary protection:</b> An attendance concern or missing verification places an item in review; it does not silently deduct salary. Finance prepares the register, Monitoring checks supporting evidence, and the Owner authorizes the final list.</div>
      <div class="panel"><div class="accountability-inline"><label>Payroll month<input id="payrollMonth" type="month" value="${monthISO()}"></label><button id="preparePayrollBtn" class="primary" type="button">Prepare monthly register</button><button id="exportPayrollBtn" class="secondary" type="button">Export payroll control CSV</button></div><div id="payrollBatchSummary" class="accountability-list"></div></div>
      <div class="panel"><div class="panel-head"><h3>Payroll verification items</h3><span class="count-tag" id="payrollItemCount">0 items</span></div><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Branch / role</th><th>Salary</th><th>Verification</th><th>Eligibility / reason</th><th>Action</th></tr></thead><tbody id="payrollItemsTable"></tbody></table></div><div id="payrollOwnerActions" class="role-card-actions"></div></div>`,
    myAttendance: `
      <div class="page-heading"><div><p class="eyebrow">MY CHURCH SERVICE</p><h2>My duty check-ins</h2><p class="muted">Confirm your attendance at a service or assigned activity. GPS is optional and is requested only when you press the button.</p></div></div>
      <div class="panel"><div id="myAssignmentSummary" class="accountability-list"></div><form id="workerCheckinForm" class="accountability-form"><label>Service / activity<input id="workerCheckinEvent" required placeholder="Sunday worship service"></label><label>Date<input id="workerCheckinDate" type="date" value="${dateISO()}" required></label><label class="field-span">Short note <span class="optional">(optional)</span><textarea id="workerCheckinNote" rows="2" placeholder="Optional note for your supervisor"></textarea></label><button class="primary" type="submit">Submit duty check-in</button><button id="workerGpsCheckinBtn" class="secondary" type="button">Use GPS for this check-in</button><p id="workerCheckinGpsStatus" class="small-note">No location requested yet. Your check-in can be submitted without GPS; your supervisor may verify it.</p><input id="workerCheckinLat" type="hidden"><input id="workerCheckinLng" type="hidden"></form></div>
      <div class="panel"><h3>My attendance history</h3><div id="myAttendanceHistory" class="accountability-list"></div></div>
      <div class="panel"><h3>Submit a resignation notice</h3><p class="muted">This sends a formal notice to church administration. It does not end your service until reviewed and approved by Admin Owner 1.</p><form id="workerResignationForm" class="accountability-form"><label>Proposed final service date<input id="workerResignationDate" type="date" required></label><label class="field-span">Notice / reason<textarea id="workerResignationReason" rows="3" required></textarea></label><button class="secondary" type="submit">Submit resignation notice for review</button></form></div>`
  };
  Object.entries(pageTemplates).forEach(([name, html]) => {
    if (!pageArea || document.getElementById(`page-${name}`)) return;
    const section = document.createElement('section'); section.className='page'; section.id=`page-${name}`; section.innerHTML=html; pageArea.appendChild(section);
  });

  // Add a shortcut from the overview to the monitoring dashboard, for authorized administrators.
  const quickActions = document.querySelector('.quick-actions');
  if (quickActions && !document.getElementById('accountabilityQuickLink')) {
    const button = document.createElement('button'); button.id='accountabilityQuickLink'; button.className='secondary'; button.textContent='Worker monitoring'; button.dataset.accountabilityGo='monitoringDashboard'; quickActions.appendChild(button);
  }
  document.addEventListener('click', e => {
    const go = e.target.closest('[data-accountability-go]'); if (!go) return;
    const target = go.dataset.accountabilityGo; if (canAccessPage(target)) goPage(target);
  });

  const priorCanOpenPage = window.canOpenPage || (typeof canOpenPage === 'function' ? canOpenPage : () => false);
  window.canOpenPage = function(name) { return PAGE_NAMES.includes(name) ? canAccessPage(name) : priorCanOpenPage(name); };
  const priorRenderPage = window.renderPage || (typeof renderPage === 'function' ? renderPage : () => {});
  window.renderPage = function(name) {
    if (PAGE_NAMES.includes(name)) { renderAccountabilityPage(name); return; }
    return priorRenderPage(name);
  };
  const priorShowDashboard = window.showDashboard || (typeof showDashboard === 'function' ? showDashboard : () => {});
  window.showDashboard = function() { priorShowDashboard(); refreshVisibility(); };

  const pastorAttendanceNav = document.getElementById('pastorChurchAttendanceNav');
  if (pastorAttendanceNav) pastorAttendanceNav.addEventListener('click', () => { window.location.href = 'church-attendance.html'; });

  function refreshVisibility() {
    const admin = !!(current && (current.isAdmin || current.isOwner));
    const owner = !!current?.isOwner;
    document.querySelectorAll('[data-admin-only="true"]').forEach(el => el.classList.toggle('hidden', !admin));
    document.querySelectorAll('[data-worker-only="true"]').forEach(el => el.classList.toggle('hidden', admin || !current));
    if (pastorAttendanceNav) pastorAttendanceNav.classList.toggle('hidden', !isWorkerAccount() || current.status !== 'active' || !/pastor/i.test(String(current.role || '')));
    document.querySelectorAll('.accountability-nav').forEach(button => button.classList.toggle('hidden', !canAccessPage(button.dataset.page)));
    const quick = document.getElementById('accountabilityQuickLink'); if (quick) quick.classList.toggle('hidden', !isMonitoringAdmin());
    const newAdminButton = document.getElementById('addAdminBtn'); if (newAdminButton) newAdminButton.classList.toggle('hidden', !owner);
  }

  function renderAccountabilityPage(name) {
    refreshVisibility();
    switch(name) {
      case 'monitoringDashboard': renderMonitoringDashboard(); break;
      case 'assignments': renderAssignments(); break;
      case 'attendanceVerification': renderAttendanceVerification(); break;
      case 'monthlyVerification': renderMonthlyVerification(); break;
      case 'branchReports': renderBranchReports(); break;
      case 'inactiveWorkers': renderInactiveWorkers(); break;
      case 'performanceReviews': renderPerformanceReviews(); break;
      case 'employmentRecords': renderEmploymentRecords(); break;
      case 'payrollVerification': renderPayrollVerification(); break;
      case 'myAttendance': renderMyAttendance(); break;
    }
  }

  function branchOptions(selected='', includeAll=false) {
    const rows = db.branches.filter(b => b.status !== 'inactive' && (!scopedBranchId() || b.id === scopedBranchId()));
    return `${includeAll&&!scopedBranchId()?'<option value="">All branches</option>':''}${rows.map(b=>`<option value="${esc(b.id)}" ${b.id===selected?'selected':''}>${esc(b.name)}</option>`).join('')}`;
  }
  function workerOptions(selected='') {
    return scopeWorkers().filter(u => !['resigned','retired','terminated','sacked'].includes(u.status)).map(u=>`<option value="${esc(u.id)}" ${u.id===selected?'selected':''}>${esc(u.fullName||u.username)} — ${esc(u.workerId||'')} (${esc(u.role)})</option>`).join('');
  }
  function setSelectOptions(selector, html) { const node=document.querySelector(selector); if(node) node.innerHTML=html; }
  function shortDate(value) { return value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-GB') : '—'; }
  function statusTag(status) { const s=String(status||'pending').toLowerCase().replace(/[^a-z0-9_-]/g,'-'); return `<span class="tag ${esc(s)}">${esc(String(status||'pending').replaceAll('_',' '))}</span>`; }
  function workerLabel(u) { return u ? `${u.fullName||u.username} · ${u.workerId||u.username}` : 'Unknown worker'; }
  function currentMonthVerification(workerId, month) { return db.monthlyVerifications.find(v=>v.workerId===workerId&&v.month===month) || null; }
  function recordsForWorker(workerId, startDate=null) { return db.workerAttendance.filter(a=>a.workerId===workerId&&(!startDate||a.date>=startDate)); }
  function lastPresent(workerId) { return recordsForWorker(workerId).filter(a=>a.status==='Present'||a.status==='present').sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0] || null; }
  function workerAssignedBranch(u) { const a=activeAssignment(u.id); return a?.branchId || u.branchId || null; }
  function scopedBranchesWorkers(branchId) { return scopeWorkers().filter(u=>workerAssignedBranch(u)===branchId); }

  function renderMonitoringDashboard() {
    const workers=scopeWorkers().filter(u=>u.status==='active');
    const assignments=db.workerAssignments.filter(a=>a.status==='active'&&(!scopedBranchId()||a.branchId===scopedBranchId()));
    const month=monthISO(); const verified=workers.filter(u=>currentMonthVerification(u.id,month)?.status==='verified').length;
    const alertRows=calculateAlerts();
    const metrics=[['Active workers',workers.length],['Active assignments',assignments.length],['Verified this month',verified],['Follow-up alerts',alertRows.length],['Branch reports this month',db.branchReports.filter(r=>r.month===month&&(!scopedBranchId()||r.branchId===scopedBranchId())).length]];
    $('#accountabilityMetrics').innerHTML=metrics.map(([label,value])=>`<div class="accountability-metric"><span>${esc(label)}</span><strong>${value}</strong></div>`).join('');
    $('#monitoringAlertCount').textContent=`${alertRows.length} open`;
    $('#monitoringAlertList').innerHTML=alertRows.slice(0,8).map(a=>`<div class="accountability-list-item"><div><strong>${esc(workerLabel(a.worker))}</strong><p>${esc(a.signal)} · ${esc(branchName(a.branchId))}</p></div>${statusTag(a.level)}</div>`).join('') || '<p class="muted">No open monitoring alerts. Continue monthly verification.</p>';
    $('#monitoringProgress').innerHTML=`<div class="accountability-list-item"><span>Monthly verification progress</span><b>${verified}/${workers.length}</b></div><div class="progress-track"><span style="width:${workers.length?Math.round(verified/workers.length*100):0}%"></span></div><div class="accountability-list-item"><span>Workers without an active assignment</span><b>${workers.filter(u=>!activeAssignment(u.id)).length}</b></div><div class="accountability-list-item"><span>Open monitoring notes</span><b>${db.monitoringFlags.filter(f=>f.status==='open'&&(!scopedBranchId()||f.branchId===scopedBranchId())).length}</b></div>`;
    $('#monitoringBranchReports').innerHTML=db.branchReports.filter(r=>!scopedBranchId()||r.branchId===scopedBranchId()).slice().sort((a,b)=>String(b.submittedAt).localeCompare(String(a.submittedAt))).slice(0,5).map(r=>`<div class="accountability-list-item"><div><strong>${esc(branchName(r.branchId))} · ${esc(r.month)}</strong><p>${esc(r.servicesHeld)} services · ${esc(r.workersPresent)} present · ${esc(r.issuesCount)} follow-ups</p></div><small>${esc(r.submittedBy||'')}</small></div>`).join('') || '<p class="muted">No branch reports have been submitted yet.</p>';
  }

  function renderAssignments() {
    const workerSelect=$('#assignmentWorker'); if(workerSelect) workerSelect.innerHTML='<option value="">Choose worker</option>'+workerOptions();
    setSelectOptions('#assignmentBranch','<option value="">Choose branch</option>'+branchOptions());
    setSelectOptions('#assignmentSupervisor','<option value="">Not assigned</option>'+db.users.filter(u=>u.isAdmin&&!u.isOwner&&u.status==='active'&&u.adminRole==='Branch Supervisor'&&(!scopedBranchId()||u.assignedBranchId===scopedBranchId())).map(u=>`<option value="${esc(u.id)}">${esc(u.fullName||u.username)} — ${esc(branchName(u.assignedBranchId))}</option>`).join(''));
    $('#assignmentStart').value=$('#assignmentStart').value||dateISO();
    const q=($('#assignmentSearch')?.value||'').toLowerCase();
    const list=db.workerAssignments.filter(a=>!scopedBranchId()||a.branchId===scopedBranchId()).filter(a=>{const u=byId(a.workerId);return `${u?.username||''} ${u?.fullName||''} ${a.role||''} ${branchName(a.branchId)}`.toLowerCase().includes(q);}).sort((a,b)=>String(b.startDate).localeCompare(String(a.startDate)));
    $('#assignmentTable').innerHTML=list.map(a=>{const u=byId(a.workerId),sup=byId(a.supervisorId)||db.users.find(x=>x.id===a.supervisorId);return `<tr><td>${esc(workerLabel(u))}</td><td>${esc(a.role)}<div class="subline">${esc(a.department)}</div></td><td>${esc(branchName(a.branchId))}</td><td>${esc(sup?.fullName||sup?.username||'Not assigned')}</td><td>${esc(shortDate(a.startDate))} – ${esc(a.endDate?shortDate(a.endDate):'Current')}</td><td>${statusTag(a.status)}</td></tr>`;}).join('')||'<tr><td colspan="6" class="empty">No assignments recorded. Create the first placement above.</td></tr>';
    const form=$('#assignmentForm'); if(form&&!form.dataset.bound){form.dataset.bound='1';form.addEventListener('submit',saveAssignment);$('#assignmentSearch').addEventListener('input',renderAssignments);$('#exportAssignmentHistoryBtn').addEventListener('click',exportAssignmentHistory);$('#assignmentBranch').addEventListener('change',()=>{const branch=$('#assignmentBranch').value;const supervisors=db.users.filter(u=>u.isAdmin&&!u.isOwner&&u.adminRole==='Branch Supervisor'&&u.assignedBranchId===branch);$('#assignmentSupervisor').innerHTML='<option value="">Not assigned</option>'+supervisors.map(u=>`<option value="${esc(u.id)}">${esc(u.fullName||u.username)}</option>`).join('');});}
  }
  function saveAssignment(event) {
    event.preventDefault(); if(!permitted('manage_assignments'))return;
    const worker=byId($('#assignmentWorker').value),branchId=$('#assignmentBranch').value,role=$('#assignmentRole').value.trim(),department=$('#assignmentDepartment').value.trim(),startDate=$('#assignmentStart').value;
    if(!worker||!branchById(branchId)||!role||!department||!startDate)return alert('Complete the worker, branch, role, department and start date.');
    if(scopedBranchId()&&branchId!==scopedBranchId())return alert('You can only manage your assigned branch.');
    const prior=activeAssignment(worker.id);
    if(prior){prior.status='closed';prior.endDate=new Date(Math.max(new Date(prior.startDate+'T00:00:00').getTime(),new Date(startDate+'T00:00:00').getTime()-86400000)).toISOString().slice(0,10);prior.closedAt=nowISO();prior.closedBy=current.id;db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:prior.id,workerId:worker.id,action:'closed_for_reassignment',date:nowISO(),changedBy:current.id,details:`Closed previous placement at ${branchName(prior.branchId)}.`});}
    const expectedDays=$$('#assignmentDays input:checked').map(x=>x.value);
    const assignment={id:id('assignment'),workerId:worker.id,branchId,role,department,supervisorId:$('#assignmentSupervisor').value||null,startDate,endDate:null,expectedDays,expectedServicesPerMonth:Number($('#assignmentFrequency').value||0),notes:$('#assignmentNotes').value.trim(),status:'active',createdAt:nowISO(),createdBy:current.id};
    db.workerAssignments.unshift(assignment);db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:assignment.id,workerId:worker.id,action:prior?'reassigned':'assigned',date:nowISO(),changedBy:current.id,details:`${role} · ${department} · ${branchName(branchId)} · from ${startDate}`});
    worker.role=role;worker.department=department;worker.branchId=branchId;worker.assignedAt=startDate;worker.assignedSupervisorId=assignment.supervisorId;worker.roleAcknowledgedAt=null;
    persist();audit('Worker assignment created',`${worker.workerId||worker.username}: ${role} at ${branchName(branchId)}`);$('#assignmentMessage').textContent='Assignment saved. Previous placement is retained in the assignment history.';renderAssignments();
  }
  function exportAssignmentHistory(){
    if(!(isMonitoringAdmin()||permitted('manage_assignments')||isOwner()))return;
    const events=(db.assignmentHistory||[]).filter(h=>{const a=db.workerAssignments.find(x=>x.id===h.assignmentId);return !scopedBranchId()||a?.branchId===scopedBranchId()||h.details?.includes(branchName(scopedBranchId()));});
    const rows=[['Worker ID','Worker','Action','Date','Branch','Details','Changed by'],...events.map(h=>{const w=byId(h.workerId),a=db.workerAssignments.find(x=>x.id===h.assignmentId);return [w?.workerId||'',w?.fullName||w?.username||'',h.action||'',h.date||'',branchName(a?.branchId||h.branchId),h.details||'',byId(h.changedBy)?.fullName||h.changedBy||''];})];
    const csv=rows.map(r=>r.map(x=>`"${String(x??'').replace(/"/g,'""')}"`).join(',')).join('\n');const blob=new Blob([csv],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ldc-worker-assignment-history.csv';a.click();URL.revokeObjectURL(url);audit('Worker assignment history exported',`${rows.length-1} records`);
  }

  function renderAttendanceVerification() {
    const branchSelect=$('#attendanceBranch'); if(branchSelect){branchSelect.innerHTML=branchOptions(scopedBranchId()||branchSelect.value);if(scopedBranchId())branchSelect.value=scopedBranchId();}
    $('#branchAttendanceDate').value=$('#branchAttendanceDate').value||dateISO();
    drawBranchAttendanceRows();
    if(!$('#branchAttendanceForm').dataset.bound){$('#branchAttendanceForm').dataset.bound='1';$('#attendanceBranch').addEventListener('change',drawBranchAttendanceRows);$('#branchAttendanceForm').addEventListener('submit',saveBranchAttendance);}
    $('#attendanceVerificationList').innerHTML=db.workerAttendance.filter(a=>!scopedBranchId()||a.branchId===scopedBranchId()).slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,30).map(a=>`<div class="accountability-list-item"><div><strong>${esc(workerLabel(byId(a.workerId)))}</strong><p>${esc(a.event)} · ${esc(a.date)} · ${esc(branchName(a.branchId))}</p></div>${statusTag(a.status)}<small>${esc(a.recordedByName||'')}</small></div>`).join('')||'<p class="muted">No attendance records have been recorded.</p>';
  }
  function drawBranchAttendanceRows() {
    const branchId=$('#attendanceBranch')?.value||scopedBranchId();
    const workers=scopedBranchesWorkers(branchId).filter(u=>u.status==='active');
    $('#branchAttendanceTable').innerHTML=workers.map(u=>`<tr><td>${esc(workerLabel(u))}</td><td>${esc(u.role)}</td><td><select data-branch-attendance="${esc(u.id)}"><option value="present">Present</option><option value="absent">Absent</option><option value="excused">Excused / approved leave</option></select></td></tr>`).join('')||'<tr><td colspan="3" class="empty">No active workers are assigned to this branch.</td></tr>';
  }
  function saveBranchAttendance(event) {
    event.preventDefault(); if(!(permitted('record_branch_attendance')||permitted('manage_attendance')))return;
    const branchId=$('#attendanceBranch').value,date=$('#branchAttendanceDate').value,eventName=$('#branchAttendanceEvent').value.trim();
    if(!branchById(branchId)||!date||!eventName)return alert('Choose a branch, date and service/activity.');
    if(scopedBranchId()&&branchId!==scopedBranchId())return alert('You can only record attendance for your assigned branch.');
    const rows=$$('[data-branch-attendance]').map(el=>({workerId:el.dataset.branchAttendance,status:el.value}));
    rows.forEach(row=>db.workerAttendance.unshift({id:id('attendance'),...row,branchId,date,event:eventName,note:$('#branchAttendanceNote').value.trim(),source:'branch_supervisor_register',recordedBy:current.id,recordedByName:current.fullName||current.username,createdAt:nowISO()}));
    persist();audit('Branch attendance recorded',`${branchName(branchId)} · ${eventName} · ${date} · ${rows.length} workers`);renderAttendanceVerification();alert('Attendance register saved.');
  }

  function renderMonthlyVerification() {
    const branch=$('#verificationBranch'); if(branch){branch.innerHTML=branchOptions(scopedBranchId(),true);if(scopedBranchId())branch.value=scopedBranchId();}
    if(!$('#generateVerificationBtn').dataset.bound){$('#generateVerificationBtn').dataset.bound='1';$('#generateVerificationBtn').addEventListener('click',generateMonthlyVerification);$('#verificationBranch').addEventListener('change',drawMonthlyVerification);$('#verificationMonth').addEventListener('change',drawMonthlyVerification);}
    drawMonthlyVerification();
  }
  function generateMonthlyVerification() {
    if(!(permitted('verify_branch_workers')||permitted('manage_worker_monitoring')))return;
    const month=$('#verificationMonth').value,branchId=$('#verificationBranch').value||null;if(!month)return alert('Choose a verification month.');
    const targets=scopeWorkers().filter(u=>u.status==='active'&&(!branchId||workerAssignedBranch(u)===branchId)&&!!workerAssignedBranch(u));
    let made=0;targets.forEach(u=>{if(!currentMonthVerification(u.id,month)){db.monthlyVerifications.unshift({id:id('verify'),workerId:u.id,branchId:workerAssignedBranch(u),month,status:'pending',verifiedAt:null,verifiedBy:null,note:'',createdAt:nowISO()});made++;}});
    persist();audit('Monthly verification register prepared',`${month} · ${targets.length} assigned workers · ${made} new entries`);drawMonthlyVerification();alert(`${made} verification entries created. Existing entries were preserved.`);
  }
  function drawMonthlyVerification() {
    const month=$('#verificationMonth').value||monthISO(),branchId=$('#verificationBranch').value||scopedBranchId();
    let rows=db.monthlyVerifications.filter(v=>v.month===month&&(!branchId||v.branchId===branchId)&&(!scopedBranchId()||v.branchId===scopedBranchId()));
    rows=rows.slice().sort((a,b)=>String(byId(a.workerId)?.fullName||byId(a.workerId)?.username).localeCompare(String(byId(b.workerId)?.fullName||byId(b.workerId)?.username)));
    const verified=rows.filter(x=>x.status==='verified').length;$('#verificationSummary').textContent=`${verified}/${rows.length} verified`;
    $('#monthlyVerificationTable').innerHTML=rows.map(v=>{const w=byId(v.workerId);const canReview=permitted('verify_branch_workers')||permitted('manage_worker_monitoring');return `<tr><td>${esc(workerLabel(w))}</td><td>${esc(w?.role||'')}</td><td>${esc(branchName(v.branchId))}</td><td>${statusTag(v.status)}</td><td>${esc(v.verifiedByName||'Not yet verified')}<div class="subline">${esc(v.note||'')}</div></td><td class="row-actions">${canReview?`<button onclick="window.accountabilityVerify('${v.id}','verified')">Verify</button><button class="mini-button" onclick="window.accountabilityVerify('${v.id}','needs_review')">Needs review</button><button class="mini-button" onclick="window.accountabilityVerify('${v.id}','on_leave')">Approved leave</button>`:''}</td></tr>`;}).join('')||'<tr><td colspan="6" class="empty">No entries for this month. Prepare the monthly register above.</td></tr>';
  }
  window.accountabilityVerify=(verificationId,status)=>{
    const v=db.monthlyVerifications.find(x=>x.id===verificationId);if(!v||!(permitted('verify_branch_workers')||permitted('manage_worker_monitoring')))return;
    if(scopedBranchId()&&v.branchId!==scopedBranchId())return alert('You can only verify workers for your assigned branch.');
    const note=prompt(status==='verified'?'Optional confirmation note:':`Explain why this worker is marked ${status.replace('_',' ')}:`);if(note===null)return;
    if(status!=='verified'&&!note.trim())return alert('Please add a short explanation for a review or leave status.');
    v.status=status;v.note=note.trim();v.verifiedAt=nowISO();v.verifiedBy=current.id;v.verifiedByName=current.fullName||current.username;persist();audit('Monthly worker verification updated',`${workerLabel(byId(v.workerId))} · ${v.month} · ${status}`);drawMonthlyVerification();
  };

  function renderBranchReports() {
    const branch=$('#branchReportBranch');if(branch){branch.innerHTML=branchOptions(scopedBranchId());if(scopedBranchId())branch.value=scopedBranchId();}
    if(!$('#branchReportForm').dataset.bound){$('#branchReportForm').dataset.bound='1';$('#branchReportForm').addEventListener('submit',submitBranchReport);}
    const rows=db.branchReports.filter(r=>!scopedBranchId()||r.branchId===scopedBranchId()).slice().sort((a,b)=>String(b.month).localeCompare(String(a.month)));
    $('#branchReportList').innerHTML=rows.map(r=>`<div class="accountability-list-item"><div><strong>${esc(branchName(r.branchId))} · ${esc(r.month)}</strong><p>${esc(r.servicesHeld)} services · ${esc(r.workersPresent)} present · ${esc(r.workersAbsent)} absent/excused · ${esc(r.issuesCount)} issues</p><small>${esc(r.notes||'')}</small></div><small>${esc(r.submittedByName||'')} · ${esc(shortDate(r.submittedAt?.slice(0,10)))}</small></div>`).join('')||'<p class="muted">No branch reports have been submitted.</p>';
  }
  function submitBranchReport(event) {
    event.preventDefault();if(!(permitted('manage_branch_reports')||isMonitoringAdmin()))return;
    const branchId=$('#branchReportBranch').value,month=$('#branchReportMonth').value;if(!branchId||!month)return alert('Choose the branch and report month.');if(scopedBranchId()&&branchId!==scopedBranchId())return alert('You can only report for your assigned branch.');
    const existing=db.branchReports.find(r=>r.branchId===branchId&&r.month===month);const row={...(existing||{id:id('branch-report')}),branchId,month,servicesHeld:Number($('#branchServicesHeld').value||0),workersPresent:Number($('#branchWorkersPresent').value||0),workersAbsent:Number($('#branchWorkersAbsent').value||0),issuesCount:Number($('#branchIssuesCount').value||0),notes:$('#branchReportNotes').value.trim(),submittedAt:nowISO(),submittedBy:current.id,submittedByName:current.fullName||current.username};
    if(existing)Object.assign(existing,row);else db.branchReports.unshift(row);persist();audit(existing?'Branch monthly report updated':'Branch monthly report submitted',`${branchName(branchId)} · ${month}`);renderBranchReports();alert(existing?'Branch report updated.':'Branch report submitted.');
  }

  function calculateAlerts() {
    const cutoff=new Date();cutoff.setDate(cutoff.getDate()-30);const cutoffDate=cutoff.toISOString().slice(0,10),alerts=[];
    scopeWorkers().filter(w=>w.status==='active').forEach(w=>{
      const branchId=workerAssignedBranch(w),assignment=activeAssignment(w.id),records=recordsForWorker(w.id,cutoffDate),absent=records.filter(r=>r.status==='Absent'||r.status==='absent').length,present=records.filter(r=>r.status==='Present'||r.status==='present').length,last=lastPresent(w.id),verification=currentMonthVerification(w.id,monthISO());
      if(!assignment)alerts.push({worker:w,branchId,signal:'No current assignment record; confirm where this worker is serving.',level:'needs review'});
      if(assignment&&!records.length)alerts.push({worker:w,branchId,signal:'No attendance confirmation recorded in the last 30 days; check for reporting gaps or approved leave.',level:'follow-up'});
      if(absent>=2)alerts.push({worker:w,branchId,signal:`${absent} absence entries in the last 30 days; contact the worker and confirm the reason.`,level:'needs review'});
      if(verification&&verification.status==='needs_review')alerts.push({worker:w,branchId,signal:`Monthly verification needs review: ${verification.note||'No note supplied.'}`,level:'needs review'});
      else if(assignment&&(!verification||verification.status==='pending'))alerts.push({worker:w,branchId,signal:'Monthly branch verification is still pending.',level:'pending'});
      if(verification?.status==='on_leave')alerts.push({worker:w,branchId,signal:'Approved leave recorded; check return-to-duty date.',level:'information'});
      if(present===0&&records.length)alerts.push({worker:w,branchId,signal:'No present attendance entry found in the last 30 days; verify with supervisor.',level:'follow-up'});
      if(last&&last.date<cutoffDate)alerts.push({worker:w,branchId,signal:`Last confirmed present: ${last.date}.`,level:'follow-up'});
    });
    return alerts;
  }
  function renderInactiveWorkers() {
    const alerts=calculateAlerts();const unique=[...new Map(alerts.map(a=>[`${a.worker.id}|${a.signal}`,a])).values()];
    $('#inactiveAlertSummary').innerHTML=[['Workers flagged',new Set(unique.map(x=>x.worker.id)).size],['Alerts requiring review',unique.filter(x=>x.level==='needs review').length],['Pending verification',unique.filter(x=>x.level==='pending').length]].map(([n,v])=>`<div class="accountability-metric"><span>${esc(n)}</span><strong>${v}</strong></div>`).join('');
    $('#inactiveWorkersTable').innerHTML=unique.map((a,i)=>`<tr><td>${esc(workerLabel(a.worker))}</td><td>${esc(branchName(a.branchId))}<div class="subline">${esc(a.worker.role)}</div></td><td>${esc(a.signal)}</td><td>${esc(lastPresent(a.worker.id)?.date||'No confirmation')}</td><td><button onclick="window.accountabilityOpenFlag('${a.worker.id}',${i})">Add investigation note</button></td></tr>`).join('')||'<tr><td colspan="5" class="empty">No potential inactivity signals found. Keep up monthly verification.</td></tr>';
    $('#monitoringFlagsList').innerHTML=db.monitoringFlags.filter(f=>!scopedBranchId()||f.branchId===scopedBranchId()).slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).map(f=>`<div class="accountability-list-item"><div><strong>${esc(workerLabel(byId(f.workerId)))}</strong><p>${esc(f.note)}</p><small>${esc(f.createdByName)} · ${esc(shortDate(f.createdAt?.slice(0,10)))}</small></div>${statusTag(f.status)}${f.status==='open'?`<button class="mini-button" onclick="window.accountabilityResolveFlag('${f.id}')">Resolve</button>`:''}</div>`).join('')||'<p class="muted">No investigation notes have been recorded.</p>';
    $('#refreshInactiveAlerts').onclick=renderInactiveWorkers;
  }
  window.accountabilityOpenFlag=(workerId)=>{
    if(!(isMonitoringAdmin()||isBranchSupervisor()))return;const w=byId(workerId);if(!w)return;const note=prompt(`Investigation note for ${workerLabel(w)}. Record what needs checking, not an assumed conclusion:`);if(note===null||!note.trim())return;
    db.monitoringFlags.unshift({id:id('flag'),workerId,branchId:workerAssignedBranch(w),note:note.trim(),status:'open',createdBy:current.id,createdByName:current.fullName||current.username,createdAt:nowISO()});persist();audit('Worker monitoring follow-up opened',`${w.workerId||w.username}: ${note.trim()}`);renderInactiveWorkers();
  };
  window.accountabilityResolveFlag=(flagId)=>{if(!(isMonitoringAdmin()||isBranchSupervisor()))return;const f=db.monitoringFlags.find(x=>x.id===flagId);if(!f)return;const resolution=prompt('Enter the outcome or follow-up completed:');if(resolution===null||!resolution.trim())return;f.status='resolved';f.resolution=resolution.trim();f.resolvedAt=nowISO();f.resolvedBy=current.id;persist();audit('Worker monitoring follow-up resolved',`${workerLabel(byId(f.workerId))}: ${resolution.trim()}`);renderInactiveWorkers();};

  function renderPerformanceReviews() {
    const worker=$('#reviewWorker');if(worker)worker.innerHTML='<option value="">Choose worker</option>'+workerOptions();
    if(!$('#performanceReviewForm').dataset.bound){$('#performanceReviewForm').dataset.bound='1';$('#performanceReviewForm').addEventListener('submit',savePerformanceReview);}
    $('#performanceReviewList').innerHTML=db.performanceReviews.filter(r=>!scopedBranchId()||r.branchId===scopedBranchId()).slice().sort((a,b)=>String(b.reviewDate).localeCompare(String(a.reviewDate))).map(r=>`<div class="accountability-list-item review-item"><div><strong>${esc(workerLabel(byId(r.workerId)))} · ${esc(r.reviewDate)}</strong><p>${esc((r.reviewCycle||'annual').replaceAll('_',' '))} · Attendance ${r.ratings.attendance}/5 · Commitment ${r.ratings.commitment}/5 · Duties ${r.ratings.duties}/5 · Conduct ${r.ratings.conduct}/5</p><small>${esc(r.strengths||'')} ${esc(r.supportPlan||'')} ${esc(r.recommendation||'')}</small></div><span class="count-tag">${esc(r.reviewerName)}</span></div>`).join('')||'<p class="muted">No performance reviews have been recorded yet.</p>';
  }
  function savePerformanceReview(event) {
    event.preventDefault();if(!(permitted('review_performance')||isMonitoringAdmin()))return;
    const worker=byId($('#reviewWorker').value);if(!worker)return alert('Choose a worker.');const branchId=workerAssignedBranch(worker);if(scopedBranchId()&&branchId!==scopedBranchId())return alert('You can only review workers assigned to your branch.');
    const review={id:id('review'),workerId:worker.id,branchId,reviewDate:$('#reviewDate').value,reviewCycle:$('#reviewCycle').value,ratings:{attendance:Number($('#reviewAttendance').value),commitment:Number($('#reviewCommitment').value),duties:Number($('#reviewDuties').value),conduct:Number($('#reviewConduct').value)},strengths:$('#reviewStrengths').value.trim(),supportPlan:$('#reviewSupport').value.trim(),recommendation:$('#reviewRecommendation').value.trim(),reviewerId:current.id,reviewerName:current.fullName||current.username,createdAt:nowISO()};
    db.performanceReviews.unshift(review);persist();audit('Worker performance review recorded',`${worker.workerId||worker.username} · ${review.reviewDate}`);renderPerformanceReviews();alert('Performance review saved.');
  }

  function renderEmploymentRecords() {
    const dueEvents=db.employmentEvents.filter(e=>e.status==='approved'&&!e.appliedAt&&e.effectiveDate<=dateISO());
    if(dueEvents.length){dueEvents.forEach(applyEmploymentEvent);persist();audit('Due approved employment events applied',`${dueEvents.length} event(s)`);}
    setSelectOptions('#employmentWorker','<option value="">Choose worker</option>'+workerOptions());
    setSelectOptions('#employmentNewBranch','<option value="">Choose new branch</option>'+db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${esc(b.id)}">${esc(b.name)}</option>`).join(''));
    const type=$('#employmentType').value;
    $('#employmentNewBranchWrap').classList.toggle('hidden',type!=='transfer');
    $('#retirementDetailsWrap').classList.toggle('hidden',type!=='retirement');
    const workerForm=$('#employmentWorker');
    const fillServiceDate=()=>{const w=byId(workerForm.value);const assignment=w?activeAssignment(w.id):null;$('#retirementServiceStart').value=w?.serviceStartDate||assignment?.startDate||'';updateRetirementServiceYears();};
    const updateRetirementServiceYears=()=>{const raw=$('#retirementServiceStart').value;const output=$('#retirementServiceYears');if(!raw){output.textContent='Enter the service start date to calculate years of service.';return;}const start=new Date(`${raw}T00:00:00`),end=new Date(`${$('#employmentEffectiveDate').value||dateISO()}T00:00:00`);if(Number.isNaN(start.getTime())||start>end){output.textContent='Check the service start date.';return;}let years=end.getFullYear()-start.getFullYear();if(end.getMonth()<start.getMonth()||(end.getMonth()===start.getMonth()&&end.getDate()<start.getDate()))years--;output.textContent=`Estimated completed service: ${Math.max(0,years)} year(s). The church should verify the official service record.`;};
    if(!$('#employmentEventForm').dataset.bound){$('#employmentEventForm').dataset.bound='1';$('#employmentEventForm').addEventListener('submit',submitEmploymentEvent);$('#employmentType').addEventListener('change',()=>{const t=$('#employmentType').value;$('#employmentNewBranchWrap').classList.toggle('hidden',t!=='transfer');$('#retirementDetailsWrap').classList.toggle('hidden',t!=='retirement');if(t==='retirement')fillServiceDate();});workerForm.addEventListener('change',fillServiceDate);$('#retirementServiceStart').addEventListener('change',updateRetirementServiceYears);$('#employmentEffectiveDate').addEventListener('change',updateRetirementServiceYears);$('#employmentEventFilter').addEventListener('change',renderEmploymentRecords);$('#exportEmploymentBtn').addEventListener('click',exportEmploymentRecords);}
    if(type==='retirement'&&!$('#retirementServiceStart').value)fillServiceDate();
    const filter=$('#employmentEventFilter').value||'all';
    const events=db.employmentEvents.filter(e=>(!scopedBranchId()||e.branchId===scopedBranchId()||e.submittedBy===current.id)&&(filter==='all'||e.type===filter)).slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    $('#employmentEventsTable').innerHTML=events.map(e=>`<tr><td>${esc(workerLabel(byId(e.workerId)))}<div class="subline">${esc(e.lastRoleSnapshot||byId(e.workerId)?.role||'')} · ${esc(e.lastDepartmentSnapshot||byId(e.workerId)?.department||'')} · ${esc(branchName(e.lastBranchId||e.branchId))}</div>${e.type==='retirement'?`<small>${esc(e.retirementCategory||'')} · ${esc(e.yearsOfService??'—')} years recorded</small>`:''}</td><td>${esc(e.type.replaceAll('_',' '))}</td><td>${esc(shortDate(e.effectiveDate))}</td><td>${esc(e.submittedByName||'')}</td><td>${statusTag(e.status)}</td><td>${e.status==='submitted'&&isOwner()?`<button onclick="window.accountabilityApproveEmployment('${e.id}')">Approve</button><button class="danger" onclick="window.accountabilityRejectEmployment('${e.id}')">Reject</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">No employment events match this register.</td></tr>';
    const groups=[['Active','active'],['On leave','on_leave'],['Under review','under_review'],['Suspended','suspended'],['Resigned','resigned'],['Retired','retired'],['Terminated','terminated'],['Sacked / dismissed','sacked'],['Inactive','inactive']];
    const statusCards=groups.map(([label,status])=>{const list=scopeWorkers().filter(u=>u.status===status);return `<article class="employment-status-card"><strong>${esc(label)} <span>${list.length}</span></strong><div class="employment-register-list">${list.map(u=>`<div><b>${esc(workerLabel(u))}</b><small>${esc(u.role||'')} · ${esc(u.department||'')} · ${esc(branchName(workerAssignedBranch(u)))}</small><small>${esc(u.statusReason||'')} ${u.employmentEffectiveDate?`· Effective ${esc(shortDate(u.employmentEffectiveDate))}`:''}</small></div>`).join('')||'<small>No records</small>'}</div></article>`;}).join('');
    const transfers=db.employmentEvents.filter(e=>e.type==='transfer'&&e.status==='approved'&&(!scopedBranchId()||e.branchId===scopedBranchId()||e.newBranchId===scopedBranchId())).sort((a,b)=>String(b.effectiveDate).localeCompare(String(a.effectiveDate)));
    const transferCard=`<article class="employment-status-card"><strong>Transferred workers (history) <span>${transfers.length}</span></strong><div class="employment-register-list">${transfers.map(e=>`<div><b>${esc(workerLabel(byId(e.workerId)))}</b><small>${esc(branchName(e.lastBranchId||e.branchId))} → ${esc(branchName(e.newBranchId))}</small><small>Effective ${esc(shortDate(e.effectiveDate))} · ${esc(e.reason)}</small></div>`).join('')||'<small>No completed transfers</small>'}</div></article>`;
    $('#employmentStatusLists').innerHTML=statusCards+transferCard;
  }
  function submitEmploymentEvent(event) {
    event.preventDefault();if(!(permitted('manage_employment_records')||isOwner()))return;
    const worker=byId($('#employmentWorker').value),type=$('#employmentType').value,effectiveDate=$('#employmentEffectiveDate').value,reason=$('#employmentReason').value.trim();if(!worker||!effectiveDate||!reason)return alert('Choose a worker, effective date and reason.');if(scopedBranchId()&&workerAssignedBranch(worker)!==scopedBranchId())return alert('You can only submit recommendations for workers in your assigned branch.');
    const serviceStart=$('#retirementServiceStart').value||worker.serviceStartDate||activeAssignment(worker.id)?.startDate||'';let yearsOfService=null;if(type==='retirement'&&!serviceStart)return alert('Enter and verify the worker service start date before recording retirement.');if(serviceStart&&type==='retirement'){ const start=new Date(`${serviceStart}T00:00:00`),end=new Date(`${effectiveDate}T00:00:00`);if(Number.isNaN(start.getTime())||start>end)return alert('Enter a valid service start date no later than the retirement date.');yearsOfService=end.getFullYear()-start.getFullYear();if(end.getMonth()<start.getMonth()||(end.getMonth()===start.getMonth()&&end.getDate()<start.getDate()))yearsOfService--;}
    if(type==='retirement'&&!$('#retirementCategory').value)return alert('Choose a retirement category.');
    const lastAssignment=activeAssignment(worker.id);const eventRow={id:id('employment-event'),workerId:worker.id,branchId:workerAssignedBranch(worker),lastBranchId:workerAssignedBranch(worker),lastRoleSnapshot:lastAssignment?.role||worker.role||'',lastDepartmentSnapshot:lastAssignment?.department||worker.department||'',serviceStartDate:type==='retirement'?serviceStart:null,yearsOfService,retirementCategory:type==='retirement'?$('#retirementCategory').value:null,finalPayOrBenefitsNote:$('#employmentSettlementNote').value.trim(),type,effectiveDate,reason,newBranchId:type==='transfer'?$('#employmentNewBranch').value:null,status:isOwner()?'approved':'submitted',submittedBy:current.id,submittedByName:current.fullName||current.username,createdAt:nowISO(),approvedBy:isOwner()?current.id:null,approvedAt:isOwner()?nowISO():null};
    if(type==='transfer'&&!eventRow.newBranchId)return alert('Choose the new branch for this transfer.');
    db.employmentEvents.unshift(eventRow);if(isOwner())applyEmploymentEvent(eventRow);persist();audit('Employment event recorded',`${worker.workerId||worker.username} · ${type} · ${effectiveDate} · ${eventRow.status}`);renderEmploymentRecords();alert(isOwner()?'Employment event recorded.':'Recommendation sent to Admin Owner 1 for approval.');
  }
  function applyEmploymentEvent(eventRow) {
    const worker=byId(eventRow.workerId);if(!worker||eventRow.appliedAt||eventRow.effectiveDate>dateISO())return;
    if(['resignation','retirement','termination'].includes(eventRow.type)){
      const prior=activeAssignment(worker.id);if(prior){prior.status='closed';prior.endDate=new Date(Math.max(new Date(prior.startDate+'T00:00:00').getTime(),new Date(eventRow.effectiveDate+'T00:00:00').getTime()-86400000)).toISOString().slice(0,10);prior.closedAt=nowISO();prior.closedBy=eventRow.approvedBy;db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:prior.id,workerId:worker.id,action:'closed_on_employment_event',date:nowISO(),changedBy:eventRow.approvedBy,details:`Closed because of approved ${eventRow.type}.`});}
    }
    if(eventRow.type==='resignation')worker.status='resigned';
    else if(eventRow.type==='retirement')worker.status='retired';
    else if(eventRow.type==='termination')worker.status='terminated';
    else if(eventRow.type==='leave')worker.status='on_leave';
    else if(eventRow.type==='return_from_leave'||eventRow.type==='reactivation')worker.status='active';
    else if(eventRow.type==='transfer'){
      const prior=activeAssignment(worker.id);if(prior){prior.status='closed';prior.endDate=new Date(Math.max(new Date(prior.startDate+'T00:00:00').getTime(),new Date(eventRow.effectiveDate+'T00:00:00').getTime()-86400000)).toISOString().slice(0,10);prior.closedAt=nowISO();prior.closedBy=eventRow.approvedBy;db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:prior.id,workerId:worker.id,action:'closed_for_transfer',date:nowISO(),changedBy:eventRow.approvedBy,details:`Closed previous placement at ${branchName(prior.branchId)}.`});}
      worker.branchId=eventRow.newBranchId;worker.status='active';
      const next={id:id('assignment'),workerId:worker.id,branchId:eventRow.newBranchId,role:worker.role,department:worker.department,supervisorId:null,startDate:eventRow.effectiveDate,endDate:null,expectedDays:[],expectedServicesPerMonth:0,notes:'Created from approved transfer event.',status:'active',createdAt:nowISO(),createdBy:eventRow.approvedBy};db.workerAssignments.unshift(next);db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:next.id,workerId:worker.id,action:'transferred',date:nowISO(),changedBy:eventRow.approvedBy,details:`Assigned to ${branchName(eventRow.newBranchId)} from ${eventRow.effectiveDate}.`});
    }
    const previousStatus=worker.status||'active';
    worker.employmentEventId=eventRow.id;worker.employmentEffectiveDate=eventRow.effectiveDate;worker.statusReason=eventRow.reason;worker.statusUpdatedAt=nowISO();worker.statusUpdatedBy=eventRow.approvedBy||eventRow.submittedBy;
    worker.statusHistory=worker.statusHistory||[];
    worker.statusHistory.unshift({from:previousStatus,to:worker.status||previousStatus,eventType:eventRow.type,effectiveDate:eventRow.effectiveDate,reason:eventRow.reason,changedAt:nowISO(),changedBy:eventRow.approvedBy||eventRow.submittedBy,changedByName:eventRow.approvedBy===current?.id?(current.fullName||current.username):(eventRow.submittedByName||'Church administration')});
    eventRow.appliedAt=nowISO();
  }
  window.accountabilityApproveEmployment=(eventId)=>{if(!isOwner())return;const e=db.employmentEvents.find(x=>x.id===eventId&&x.status==='submitted');if(!e)return;const w=byId(e.workerId);if(!w)return;e.status='approved';e.approvedBy=current.id;e.approvedAt=nowISO();applyEmploymentEvent(e);persist();audit('Employment recommendation approved',`${workerLabel(w)} · ${e.type}`);renderEmploymentRecords();};
  window.accountabilityRejectEmployment=(eventId)=>{if(!isOwner())return;const e=db.employmentEvents.find(x=>x.id===eventId&&x.status==='submitted');if(!e)return;const reason=prompt('Reason for rejecting this recommendation:');if(reason===null||!reason.trim())return;e.status='rejected';e.rejectedBy=current.id;e.rejectedAt=nowISO();e.reviewerNote=reason.trim();persist();audit('Employment recommendation rejected',`${workerLabel(byId(e.workerId))}: ${reason.trim()}`);renderEmploymentRecords();};
  function exportEmploymentRecords(){
    if(!(isMonitoringAdmin()||permitted('manage_employment_records')||isOwner()))return;
    const rows=[['Worker ID','Worker','Event','Effective date','Status','Last role','Last department','Last branch','Retirement category','Service start date','Years of service','Final pay / benefits note','Reason','Submitted by'],...db.employmentEvents.filter(e=>!scopedBranchId()||e.branchId===scopedBranchId()||e.submittedBy===current.id).map(e=>{const w=byId(e.workerId);return [w?.workerId||'',w?.fullName||w?.username||'',e.type,e.effectiveDate,e.status,e.lastRoleSnapshot||w?.role||'',e.lastDepartmentSnapshot||w?.department||'',branchName(e.lastBranchId||e.branchId),e.retirementCategory||'',e.serviceStartDate||'',e.yearsOfService??'',e.finalPayOrBenefitsNote||'',e.reason,e.submittedByName||''];})];
    const csv=rows.map(r=>r.map(x=>`"${String(x??'').replace(/"/g,'""')}"`).join(',')).join('\n');const blob=new Blob([csv],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ldc-employment-records.csv';a.click();URL.revokeObjectURL(url);audit('Employment records CSV exported',`${rows.length-1} events`);
  }

  function payrollState(worker, month) {
    if(['resigned','retired','terminated','sacked'].includes(worker.status))return {status:'not_eligible',reason:`Employment status is ${worker.status}.`};
    if(worker.status!=='active')return {status:'review_required',reason:`Employment status is ${worker.status}; owner review is required.`};
    const verification=currentMonthVerification(worker.id,month);
    if(!activeAssignment(worker.id))return {status:'review_required',reason:'No current assignment record.'};
    if(!verification)return {status:'review_required',reason:'Monthly verification has not been submitted.'};
    if(verification.status==='needs_review'||verification.status==='pending')return {status:'review_required',reason:`Monthly verification: ${verification.status}.`};
    if(verification.status==='on_leave')return {status:'review_required',reason:'Approved leave; apply the church leave/pay policy.'};
    return {status:'eligible',reason:'Active assignment and monthly verification confirmed.'};
  }
  function renderPayrollVerification() {
    if(!$('#preparePayrollBtn').dataset.bound){$('#preparePayrollBtn').dataset.bound='1';$('#preparePayrollBtn').addEventListener('click',preparePayrollBatch);$('#exportPayrollBtn').addEventListener('click',exportPayrollControl);}
    const month=$('#payrollMonth').value||monthISO();const batch=db.payrollBatches.find(b=>b.month===month)||null;
    $('#payrollBatchSummary').innerHTML=batch?`<div class="accountability-list-item"><strong>${esc(batch.month)} payroll control batch</strong>${statusTag(batch.status)}<small>Prepared by ${esc(batch.preparedByName||'—')} · ${batch.approvedByName?`Authorized by ${esc(batch.approvedByName)}`:'Awaiting Owner authorization'}</small></div>`:'<p class="muted">No payroll verification batch has been prepared for this month.</p>';
    const rows=batch?db.payrollItems.filter(i=>i.batchId===batch.id):[];
    $('#payrollItemCount').textContent=`${rows.length} workers`;
    $('#payrollItemsTable').innerHTML=rows.map(item=>{const w=byId(item.workerId);return `<tr><td>${esc(workerLabel(w))}</td><td>${esc(branchName(item.branchId))}<div class="subline">${esc(w?.role||'')}</div></td><td>${permitted('view_salary')?esc(money(w?.salary)):'Restricted'}</td><td>${statusTag(item.verificationStatus)}</td><td>${statusTag(item.eligibility)}<div class="subline">${esc(item.reason)}</div></td><td>${isOwner()&&batch?.status!=='owner_approved'&&item.eligibility==='review_required'?`<button onclick="window.accountabilityResolvePayrollItem('${item.id}')">Review exception</button>`:''}</td></tr>`;}).join('')||'<tr><td colspan="6" class="empty">No payroll items are available for this month.</td></tr>';
    const actions=$('#payrollOwnerActions');actions.innerHTML='';
    if(batch&&isOwner()&&batch.status!=='owner_approved'){
      const unresolved=rows.filter(i=>i.eligibility==='review_required').length;
      const button=document.createElement('button');button.className='primary';button.textContent=`Authorize verified payroll (${rows.filter(i=>i.eligibility==='eligible'||i.eligibility==='approved_exception').length} eligible)`;button.disabled=unresolved>0;button.title=unresolved?`Resolve ${unresolved} review items before authorization.`:'';button.onclick=()=>authorizePayroll(batch);actions.appendChild(button);
      const hint=document.createElement('p');hint.className='small-note';hint.textContent=unresolved?`${unresolved} items still require a documented decision. No salary is automatically withheld.`:'All items have a recorded eligibility decision. Owner approval is the final control.';actions.appendChild(hint);
    }
  }
  function preparePayrollBatch() {
    if(!(permitted('manage_payroll_verification')||isOwner()))return;const month=$('#payrollMonth').value;if(!month)return alert('Choose a payroll month.');
    let batch=db.payrollBatches.find(b=>b.month===month);
    if(batch&&batch.status==='owner_approved')return alert('This payroll batch has already been authorized and is locked.');
    if(!batch){batch={id:id('payroll-batch'),month,status:'draft',createdAt:nowISO()};db.payrollBatches.unshift(batch);}
    db.payrollItems=db.payrollItems.filter(i=>i.batchId!==batch.id);
    db.users.filter(u=>!u.isOwner&&u.salary!=null).forEach(worker=>{const state=payrollState(worker,month),verification=currentMonthVerification(worker.id,month);db.payrollItems.push({id:id('payroll-item'),batchId:batch.id,workerId:worker.id,branchId:workerAssignedBranch(worker),verificationStatus:verification?.status||'missing',eligibility:state.status,reason:state.reason,preparedAt:nowISO()});});
    batch.status='prepared';batch.preparedAt=nowISO();batch.preparedBy=current.id;batch.preparedByName=current.fullName||current.username;persist();audit('Payroll verification batch prepared',`${month} · ${db.payrollItems.filter(i=>i.batchId===batch.id).length} items`);renderPayrollVerification();
  }
  window.accountabilityResolvePayrollItem=(itemId)=>{if(!isOwner())return;const item=db.payrollItems.find(i=>i.id===itemId);if(!item||item.eligibility!=='review_required')return;const choice=prompt('Enter decision: type APPROVE to include as an approved exception, or EXCLUDE to exclude from this payroll. Then provide a reason.\n\nFormat: APPROVE — reason');if(!choice)return;const approved=choice.trim().toUpperCase().startsWith('APPROVE');const reason=choice.replace(/^APPROVE\s*[-:]?/i,'').replace(/^EXCLUDE\s*[-:]?/i,'').trim();if(!reason)return alert('A reason is required.');item.eligibility=approved?'approved_exception':'not_eligible';item.reason=`Owner decision: ${reason}`;item.reviewedBy=current.id;item.reviewedAt=nowISO();persist();audit('Payroll exception reviewed',`${workerLabel(byId(item.workerId))}: ${item.eligibility} — ${reason}`);renderPayrollVerification();};
  function authorizePayroll(batch) {
    if(!isOwner())return;const rows=db.payrollItems.filter(i=>i.batchId===batch.id);if(rows.some(i=>i.eligibility==='review_required'))return alert('Resolve every review item first.');if(!confirm(`Authorize the ${batch.month} payroll control register? This records approval; it does not transfer funds.`))return;batch.status='owner_approved';batch.approvedAt=nowISO();batch.approvedBy=current.id;batch.approvedByName=current.fullName||current.username;persist();audit('Payroll batch authorized by Admin Owner 1',`${batch.month} · ${rows.length} workers`);renderPayrollVerification();
  }
  function exportPayrollControl() {
    if(!(permitted('view_payroll_verification')||isOwner()))return;const month=$('#payrollMonth').value||monthISO(),batch=db.payrollBatches.find(b=>b.month===month);if(!batch)return alert('Prepare the payroll batch before exporting.');const rows=[['Month','Worker ID','Worker','Role','Branch','Eligibility','Verification status','Reason'],...db.payrollItems.filter(i=>i.batchId===batch.id).map(i=>{const w=byId(i.workerId);return [month,w?.workerId||'',w?.fullName||w?.username||'',w?.role||'',branchName(i.branchId),i.eligibility,i.verificationStatus,i.reason];})];const csv=rows.map(r=>r.map(x=>`"${String(x??'').replace(/"/g,'""')}"`).join(',')).join('\n');const blob=new Blob([csv],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`ldc-payroll-verification-${month}.csv`;a.click();URL.revokeObjectURL(url);audit('Payroll verification CSV exported',month);
  }

  function renderMyAttendance() {
    const assignment=activeAssignment(current.id),branch=branchById(assignment?.branchId||current.branchId);
    $('#myAssignmentSummary').innerHTML=assignment?`<div class="accountability-list-item"><div><strong>${esc(assignment.role)} · ${esc(assignment.department)}</strong><p>${esc(branch?.name||'Branch not assigned')} · Supervisor: ${esc((byId(assignment.supervisorId)||db.users.find(u=>u.id===assignment.supervisorId))?.fullName||'Not assigned')}</p><small>Serving since ${esc(shortDate(assignment.startDate))} · Expected: ${esc((assignment.expectedDays||[]).join(', ')||'Schedule not set')}</small></div>${statusTag('active')}</div>`:'<p class="muted">No active assignment is linked to your account. Contact church administration to confirm your placement.</p>';
    $('#workerCheckinDate').value=$('#workerCheckinDate').value||dateISO();
    if(!$('#workerCheckinForm').dataset.bound){$('#workerCheckinForm').dataset.bound='1';$('#workerCheckinForm').addEventListener('submit',submitWorkerCheckin);$('#workerGpsCheckinBtn').addEventListener('click',getWorkerGPS);$('#workerResignationForm').addEventListener('submit',submitWorkerResignation);}
    $('#myAttendanceHistory').innerHTML=db.workerAttendance.filter(a=>a.workerId===current.id).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,30).map(a=>`<div class="accountability-list-item"><div><strong>${esc(a.event)} · ${esc(a.date)}</strong><p>${esc(branchName(a.branchId))} · ${esc(a.source==='worker_checkin'?'Worker GPS check-in':'Branch attendance register')}</p><small>${esc(a.note||'')}</small></div>${statusTag(a.status)}<small>${a.gpsStatus==='inside_geofence'?'GPS within branch radius':a.gpsStatus==='outside_geofence'?'GPS outside branch radius':'GPS not supplied'}</small></div>`).join('')||'<p class="muted">No duty check-ins have been recorded yet.</p>';
  }
  async function getWorkerGPS() {
    const status=$('#workerCheckinGpsStatus');if(!navigator.geolocation){status.textContent='This browser does not support GPS. You can submit without location.';return;}
    status.textContent='Waiting for GPS permission…';navigator.geolocation.getCurrentPosition(pos=>{const lat=pos.coords.latitude,lng=pos.coords.longitude;$('#workerCheckinLat').value=lat;$('#workerCheckinLng').value=lng;const a=activeAssignment(current.id),b=branchById(a?.branchId||current.branchId);if(b?.latitude!=null&&b?.longitude!=null){const distance=haversine(lat,lng,Number(b.latitude),Number(b.longitude));$('#workerCheckinGpsStatus').textContent=`GPS captured. Approx. ${Math.round(distance)} metres from the registered branch location. This is a supporting signal, not proof by itself.`;}else $('#workerCheckinGpsStatus').textContent='GPS captured. The branch has no registered coordinates, so the distance could not be calculated.';},err=>{status.textContent=`GPS was not available (${err.message}). You can still submit without GPS.`;},{enableHighAccuracy:true,timeout:12000,maximumAge:30000});
  }
  function haversine(lat1,lon1,lat2,lon2){const rad=v=>v*Math.PI/180,R=6371000,dLat=rad(lat2-lat1),dLon=rad(lon2-lon1),a=Math.sin(dLat/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(dLon/2)**2;return 2*R*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));}
  function submitWorkerCheckin(event) {
    event.preventDefault();if(!isWorkerAccount()||current.status!=='active')return alert('Only active workers can submit a duty check-in.');const assignment=activeAssignment(current.id),branchId=assignment?.branchId||current.branchId;if(!branchId)return alert('Your account has no church branch assignment. Contact your supervisor first.');
    const date=$('#workerCheckinDate').value,eventName=$('#workerCheckinEvent').value.trim();if(!date||!eventName)return alert('Enter the service/activity and date.');
    if(db.workerAttendance.some(a=>a.workerId===current.id&&a.date===date&&a.event.toLowerCase()===eventName.toLowerCase()))return alert('A check-in for this activity and date has already been submitted.');
    const lat=$('#workerCheckinLat').value?Number($('#workerCheckinLat').value):null,lng=$('#workerCheckinLng').value?Number($('#workerCheckinLng').value):null,b=branchById(branchId);let distance=null,gpsStatus='not_provided';if(lat!=null&&lng!=null&&b?.latitude!=null&&b?.longitude!=null){distance=haversine(lat,lng,Number(b.latitude),Number(b.longitude));gpsStatus=distance<=500?'inside_geofence':'outside_geofence';}
    db.workerAttendance.unshift({id:id('checkin'),workerId:current.id,branchId,date,event:eventName,status:'present',note:$('#workerCheckinNote').value.trim(),source:'worker_checkin',gpsLatitude:lat,gpsLongitude:lng,gpsDistanceM:distance,gpsStatus,createdAt:nowISO(),recordedBy:current.id,recordedByName:current.fullName||current.username,supervisorVerified:false});persist();audit('Worker duty check-in submitted',`${current.workerId||current.username} · ${eventName} · ${date}`);$('#workerCheckinForm').reset();$('#workerCheckinDate').value=dateISO();$('#workerCheckinGpsStatus').textContent='Check-in submitted. The branch supervisor can review it.';renderMyAttendance();
  }
  function submitWorkerResignation(event) {
    event.preventDefault();if(!isWorkerAccount()||current.status!=='active')return alert('Only active workers can submit a resignation notice.');const effectiveDate=$('#workerResignationDate').value,reason=$('#workerResignationReason').value.trim();if(!effectiveDate||!reason)return alert('Enter your proposed final service date and notice.');if(effectiveDate<dateISO())return alert('Choose today or a future proposed final service date.');if(db.employmentEvents.some(e=>e.workerId===current.id&&e.type==='resignation'&&e.status==='submitted'))return alert('You already have a resignation notice awaiting review.');db.employmentEvents.unshift({id:id('employment-event'),workerId:current.id,branchId:workerAssignedBranch(current),type:'resignation',effectiveDate,reason,status:'submitted',submittedBy:current.id,submittedByName:current.fullName||current.username,createdAt:nowISO(),workerInitiated:true});persist();audit('Worker submitted resignation notice',`${current.workerId||current.username} · ${effectiveDate}`);$('#workerResignationForm').reset();alert('Your resignation notice has been sent to church administration. Your account remains active until Admin Owner 1 reviews it.');
  }




  window.viewWorkerStatusHistory=(workerId)=>{
    if(!isOwner())return;
    const worker=byId(workerId);if(!worker)return;
    const statuses=worker.statusHistory||[];
    const assignments=(db.assignmentHistory||[]).filter(h=>h.workerId===worker.id);
    const statusHtml=statuses.length?statuses.map(h=>`<div class="accountability-list-item"><div><strong>${esc(String(h.from||'—'))} → ${esc(String(h.to||'—'))}</strong><p>${esc(h.eventType||'Employment status change')} · Effective ${esc(shortDate(h.effectiveDate||h.changedAt?.slice(0,10)))}</p><small>${esc(h.reason||'No reason recorded')}</small></div><small>${esc(h.changedByName||h.changedBy||'')}<br>${esc(h.changedAt?new Date(h.changedAt).toLocaleString('en-GB'):'')}</small></div>`).join(''):'<p class="muted">No employment status changes have been recorded.</p>';
    const assignmentHtml=assignments.length?assignments.map(h=>`<div class="accountability-list-item"><div><strong>${esc(h.action||'Assignment change')}</strong><p>${esc(h.details||'')}</p></div><small>${esc(h.changedByName||h.changedBy||'')}<br>${esc(h.date?new Date(h.date).toLocaleString('en-GB'):'')}</small></div>`).join(''):'<p class="muted">No assignment history has been recorded.</p>';
    openModal(`Worker history — ${worker.fullName||worker.username}`,`<h3>Employment status history</h3><div class="accountability-list">${statusHtml}</div><hr><h3>Assignment history</h3><div class="accountability-list">${assignmentHtml}</div>`);
  };
  // Close a worker's active placement when Admin Owner 1 sacks them. Suspensions
  // retain the placement so a later reactivation can be reviewed against it.
  const baseOwnerWorkerAction=window.ownerWorkerAction;
  if(typeof baseOwnerWorkerAction==='function') window.ownerWorkerAction=(workerId,action)=>{
    const before=byId(workerId),prior=before?activeAssignment(before.id):null;
    baseOwnerWorkerAction(workerId,action);
    if(action==='sack'&&before?.status==='sacked'&&prior&&prior.status==='active'){
      prior.status='closed';prior.endDate=dateISO();prior.closedAt=nowISO();prior.closedBy=current?.id;
      db.assignmentHistory.unshift({id:id('assignment-history'),assignmentId:prior.id,workerId:before.id,action:'closed_on_sacking',date:nowISO(),changedBy:current?.id,details:'Closed after Admin Owner 1 approved the worker sacking.'});
      persist();audit('Worker assignment closed after sacking',`${before.workerId||before.username} · ${branchName(prior.branchId)}`);
    }
  };
  // Route the older Workers-table Reassign button through the assignment register.
  // This closes the prior assignment and preserves the full placement history.
  window.reassignWorker=(workerId)=>{
    if(!isOwner())return;
    const worker=byId(workerId);if(!worker)return;
    if(!canAccessPage('assignments'))return alert('The assignment register is unavailable for this account.');
    goPage('assignments');
    setTimeout(()=>{
      const select=$('#assignmentWorker');
      if(select){select.value=worker.id;$('#assignmentRole').value=worker.role||'';$('#assignmentDepartment').value=worker.department||'';$('#assignmentForm')?.scrollIntoView({behavior:'smooth',block:'center'});}
    },60);
  };
  // Branch-scope assignment is an owner-only setting on administrator accounts.
  window.setAdminBranchScope=(adminId)=>{
    if(!isOwner())return;const user=db.users.find(u=>u.id===adminId&&u.isAdmin&&!u.isOwner);if(!user)return;
    openModal(`Branch access — ${user.fullName||user.username}`,`<p class="modal-help">Branch Supervisors should be scoped to one branch. Monitoring and Finance administrators may leave this blank for cross-branch responsibilities where their role permits it.</p><label>Assigned branch<select id="adminBranchScope"><option value="">No branch scope</option>${db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${esc(b.id)}" ${user.assignedBranchId===b.id?'selected':''}>${esc(b.name)}</option>`).join('')}</select></label>`,[{label:'Save branch scope',kind:'primary',run:()=>{const chosen=$('#adminBranchScope').value||null;if(user.adminRole==='Branch Supervisor'&&!chosen)return alert('A Branch Supervisor must have one assigned branch.');user.assignedBranchId=chosen;persist();audit('Administrator branch scope updated',`${user.username} · ${branchName(chosen)}`);closeModal();renderAdmins();}}]);
  };
  // Extend the owner appointment form with an assigned-branch requirement for Branch Supervisors.
  const addAdminButton=$('#addAdminBtn');
  if(addAdminButton) addAdminButton.onclick=()=>{
    if(!isOwner())return;const candidates=db.users.filter(u=>!u.isOwner&&!u.isAdmin&&u.status==='active');if(!candidates.length)return alert('Register and approve a worker account before appointing that person as an administrator.');
    const branches=db.branches.filter(b=>b.status!=='inactive');
    openModal('Appoint administrator',`<p class="modal-help">Admin Owner 1 can appoint unlimited administrators. Branch Supervisors must be assigned to one church branch. Each appointee must read and acknowledge their administrator duties before permissions activate.</p><label>Worker account<select id="adminCandidate">${candidates.map(u=>`<option value="${esc(u.id)}">${esc(u.fullName||u.username)} — ${esc(u.workerId||'')} (${esc(u.email)})</option>`).join('')}</select></label><label>Administrator role<select id="adminRoleChoice">${db.adminRoles.map(r=>`<option value="${esc(r.name)}">${esc(r.name)}</option>`).join('')}</select></label><label id="adminBranchScopeWrap" class="hidden">Assigned branch<select id="adminBranchScopeChoice"><option value="">Choose branch</option>${branches.map(b=>`<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select></label><div id="adminRolePreview" class="modal-help"></div>`,[{label:'Appoint administrator',kind:'primary',run:()=>{const u=byId($('#adminCandidate').value),r=db.adminRoles.find(x=>x.name===$('#adminRoleChoice').value);if(!u||!r)return;if(r.name==='Branch Supervisor'&&!$('#adminBranchScopeChoice').value)return alert('Choose the branch this supervisor will be responsible for.');u.isAdmin=true;u.adminRole=r.name;u.permissions=[...r.permissions];u.assignedBranchId=r.name==='Branch Supervisor'?$('#adminBranchScopeChoice').value:null;u.adminRoleAcknowledgedAt=null;u.status='active';persist();audit('Administrator appointed',`${u.username} appointed as ${r.name}${u.assignedBranchId?` for ${branchName(u.assignedBranchId)}`:''}`);closeModal();renderAdmins();renderStats();alert(`${u.username} has been appointed as ${r.name}.`);}}]);
    const update=()=>{const role=$('#adminRoleChoice').value;$('#adminBranchScopeWrap').classList.toggle('hidden',role!=='Branch Supervisor');const r=db.adminRoles.find(x=>x.name===role);$('#adminRolePreview').textContent=r?`${r.description} Duties: ${r.duties.join(' ')} Permissions: ${r.permissions.map(permissionLabel).join(', ')}`:'';};$('#adminRoleChoice').addEventListener('change',update);update();
  };
  window.changeAdminRole=(adminId)=>{
    if(!isOwner())return;const user=db.users.find(u=>u.id===adminId&&u.isAdmin&&!u.isOwner);if(!user)return;
    const roles=db.adminRoles.map(r=>`<option value="${esc(r.name)}" ${r.name===user.adminRole?'selected':''}>${esc(r.name)}</option>`).join('');
    const branches=db.branches.filter(b=>b.status!=='inactive').map(b=>`<option value="${esc(b.id)}" ${b.id===user.assignedBranchId?'selected':''}>${esc(b.name)}</option>`).join('');
    openModal(`Change administrator role — ${user.fullName||user.username}`,`<label>Administrator role<select id="changeAdminRoleChoice">${roles}</select></label><label id="changeAdminBranchWrap" class="hidden">Assigned branch<select id="changeAdminBranchChoice"><option value="">Choose branch</option>${branches}</select></label><div id="changeAdminRolePreview" class="modal-help"></div><p class="modal-help">Changing the role replaces this administrator's permission set. Branch Supervisors must have exactly one assigned branch.</p>`,[{label:'Update administrator role',kind:'primary',run:()=>{const role=db.adminRoles.find(r=>r.name===$('#changeAdminRoleChoice').value);if(!role)return;const branch=$('#changeAdminBranchChoice').value||null;if(role.name==='Branch Supervisor'&&!branch)return alert('Choose the branch this supervisor will be responsible for.');user.adminRole=role.name;user.permissions=[...role.permissions];user.assignedBranchId=role.name==='Branch Supervisor'?branch:null;user.adminRoleAcknowledgedAt=null;persist();audit('Administrator role changed',`${user.username}: ${role.name}${user.assignedBranchId?` · ${branchName(user.assignedBranchId)}`:''}`);closeModal();renderAdmins();}}]);
    const update=()=>{const role=db.adminRoles.find(r=>r.name===$('#changeAdminRoleChoice').value);$('#changeAdminBranchWrap').classList.toggle('hidden',role?.name!=='Branch Supervisor');$('#changeAdminRolePreview').textContent=role?`${role.description} Duties: ${role.duties.join(' ')} Permissions: ${role.permissions.map(permissionLabel).join(', ')}`:'';};$('#changeAdminRoleChoice').addEventListener('change',update);update();
  };
  const baseRenderAdmins=window.renderAdmins || (typeof renderAdmins==='function'?renderAdmins:null);
  if(baseRenderAdmins) window.renderAdmins=function(){baseRenderAdmins();const rows=$$('#adminsTable tr');rows.forEach(row=>{const button=row.querySelector('button[onclick*="changeAdminRole"]');if(!button)return;const match=button.getAttribute('onclick').match(/changeAdminRole\('([^']+)'\)/);if(!match)return;const u=db.users.find(x=>x.id===match[1]);if(!u)return;const cell=row.querySelector('td');if(cell&&!cell.querySelector('.admin-branch-scope')){const label=document.createElement('div');label.className='subline admin-branch-scope';label.textContent=`Branch scope: ${branchName(u.assignedBranchId)}`;cell.appendChild(label);}const actions=row.querySelector('td:last-child');if(actions&&!actions.querySelector('.branch-scope-button')){const b=document.createElement('button');b.className='mini-button branch-scope-button';b.textContent='Set branch';b.onclick=()=>setAdminBranchScope(u.id);actions.appendChild(b);}});};

  // Keep the current browser-local session from opening restricted pages after a worker's employment ends.
  const terminalStatuses=['suspended','inactive','transferred','retired','sacked','resigned','terminated'];
  document.addEventListener('submit', event=>{
    if(event.target?.id!=='loginForm')return;const form=new FormData(event.target),login=String(form.get('loginId')||'').trim().toLowerCase(),worker=db.users.find(u=>!u.isAdmin&&!u.isOwner&&(u.username.toLowerCase()===login||String(u.email||'').toLowerCase()===login||String(u.phone||'').toLowerCase()===login));
    if(worker&&terminalStatuses.includes(worker.status)){event.preventDefault();event.stopImmediatePropagation();$('#authMessage').textContent=`This account is marked ${worker.status.replaceAll('_',' ')}. Contact church administration if you believe this is incorrect.`;}
  },true);
  if(current&&terminalStatuses.includes(current.status)){clearAuthSession();current=null;$('#dashboardView')?.classList.add('hidden');$('#authView')?.classList.remove('hidden');$('#logoutBtn')?.classList.add('hidden');}

  // Restore the extension's navigation visibility after app.js auto-restores a session.
  refreshVisibility();
  document.addEventListener('accountability:refresh', refreshVisibility);
  window.WorkerAccountability = { refresh: refreshVisibility, calculateAlerts, activeAssignment };
})();
