/* LDC receipt-backed payslips for active workers and administrators.
 * OCR is performed in the browser; extracted values are suggestions and must be checked.
 * Salary receipts are uploaded to private Supabase Storage and database writes use RPCs/RLS.
 */
(() => {
  'use strict';
  const ROOT = document.getElementById('payslipsRoot');
  if (!ROOT) return;
  const BUCKET = 'ldc-payslip-receipts';
  const STORE = 'latterday_workers_admin_v2';
  const SESSION = 'latterday_workers_auth_session_v1';
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
  const money = value => `₦${Number(value || 0).toLocaleString('en-NG', {minimumFractionDigits:2, maximumFractionDigits:2})}`;
  const niceDate = value => value ? new Date(`${String(value).slice(0,10)}T00:00:00`).toLocaleDateString('en-GB', {day:'2-digit',month:'short',year:'numeric'}) : '—';
  const currentMonth = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`; };
  const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`; };
  const slug = value => String(value || 'recipient').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,45) || 'recipient';
  const fmtPeriod = value => value ? new Date(`${String(value).slice(0,7)}-01T00:00:00`).toLocaleDateString('en-GB',{month:'long',year:'numeric'}) : '—';
  const statusLabel = value => ({pending_review:'Awaiting G.O review',verified:'Verified by G.O',disputed:'Needs clarification'}[value] || String(value || 'Pending').replaceAll('_',' '));
  let client, authUser, account, records = [], ownerYear = 'all', tableSearch = '', receiptFile = null, receiptPreviewUrl = '', isBusy = false, actionsBound = false;

  function showDenied(message, adminUrl = '../Admin/login.html') {
    ROOT.className = '';
    ROOT.innerHTML = `<section class="pl-denied"><img src="../assets/church-logo.jpg" alt="Church logo"><h1>My Payslips</h1><p>${esc(message)}</p><div class="pl-actions" style="justify-content:center"><a class="pl-btn primary" href="../index.html">Worker sign in</a><a class="pl-btn" href="${esc(adminUrl)}">Administrator sign in</a></div></section>`;
  }

  async function verifyAccount() {
    client = window.LDC_SUPABASE_CLIENT;
    if (!client) throw new Error('The live church database is not configured on this website.');
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError || !authData?.user) {
      showDenied('Your church session is not active. Sign in through your normal Worker or Admin Portal first.');
      return false;
    }
    authUser = authData.user;
    let localSession = null;
    try { localSession = JSON.parse(localStorage.getItem(SESSION) || 'null'); } catch (_) {}
    if (!localSession || localSession.supabaseUserId !== authUser.id || !window.LDC_LIVE_AUTH?.verifySession) {
      showDenied('Your LDC portal session could not be verified. Sign in through your normal Worker or Admin Portal first.');
      return false;
    }
    const sessionValid = await window.LDC_LIVE_AUTH.verifySession(localSession);
    if (!sessionValid) {
      showDenied('Your LDC portal session has expired or your account is no longer active. Sign in again.');
      return false;
    }

    const [adminResult, profileResult] = await Promise.all([
      client.from('admin_members').select('user_id,is_owner,is_active,admin_role_id').eq('user_id', authUser.id).maybeSingle(),
      client.from('workers').select('id,worker_code,username,full_name,email,phone,approval_status,branch_id,worker_role_id,department_id').eq('id', authUser.id).maybeSingle()
    ]);
    if (adminResult.error) throw new Error(`Could not verify administrator access: ${adminResult.error.message}`);
    if (profileResult.error) throw new Error(`Could not load your church profile: ${profileResult.error.message}`);
    const admin = adminResult.data;
    const profile = profileResult.data;
    if (admin && !admin.is_active) {
      showDenied('This administrator account is not active. Contact the LDC General Overseer.');
      return false;
    }
    const isAdmin = !!admin?.is_active;
    const isOwner = isAdmin && !!admin.is_owner;
    if (!isAdmin && (!profile || profile.approval_status !== 'active')) {
      showDenied('Payslips are available only to active LDC workers and administrators.');
      return false;
    }
    let roleName = isOwner ? 'General Overseer' : isAdmin ? 'Administrator' : 'Church Worker';
    if (isAdmin && !isOwner && admin.admin_role_id) {
      const roleResult = await client.from('admin_roles').select('role_name').eq('id', admin.admin_role_id).maybeSingle();
      if (!roleResult.error && roleResult.data?.role_name) roleName = roleResult.data.role_name;
    }
    account = {
      id: authUser.id,
      name: profile?.full_name || authUser.user_metadata?.full_name || profile?.username || authUser.email || 'LDC account',
      email: profile?.email || authUser.email || '',
      code: profile?.worker_code || (isOwner ? 'LDC-GO' : isAdmin ? 'LDC-ADMIN' : 'LDC-WORKER'),
      role: roleName,
      isAdmin,
      isOwner,
      profile
    };
    return true;
  }

  async function fetchAllRows() {
    const output = [];
    const pageSize = 1000;
    for (let page = 0; page < 100; page += 1) {
      const from = page * pageSize;
      const { data, error } = await client.from('ldc_payslips').select('*')
        .order('pay_period', {ascending:false}).order('created_at', {ascending:false})
        .range(from, from + pageSize - 1);
      if (error) throw new Error(`Could not load payslip records: ${error.message}`);
      output.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    records = output;
  }

  function pageShell(content) {
    const portalUrl = account.isAdmin ? '../Admin/overview.html' : '../Workers/overview.html';
    ROOT.className = '';
    ROOT.innerHTML = `<div class="pl-shell">
      <header class="pl-topbar"><a class="pl-brand" href="${portalUrl}"><img src="../assets/church-logo.jpg" alt="The Latter Day Church of Christ logo"><span><b>The Latter Day Church of Christ</b><small>Private salary and payslip records</small></span></a><div class="pl-top-actions"><span>${esc(account.name)} · ${esc(account.isOwner?'LDC G.O':account.isAdmin?'Administrator':'Worker')}</span><a class="pl-btn soft" href="${portalUrl}">Back to portal</a><button class="pl-btn" id="plSignOut" type="button">Sign out</button></div></header>
      <main class="pl-container">${content}</main>
      <footer class="pl-footer">© ${new Date().getFullYear()} The Latter Day Church of Christ · Confidential salary information</footer>
    </div>`;
    $('#plSignOut')?.addEventListener('click', async () => {
      if (window.LDC_LIVE_AUTH?.signOut) await window.LDC_LIVE_AUTH.signOut();
      else await client.auth.signOut();
      try { localStorage.removeItem(SESSION); } catch (_) {}
      location.href = account.isAdmin ? '../Admin/login.html' : '../index.html';
    });
  }

  function receiptFormMarkup() {
    return `<section class="pl-card">
      <div class="pl-card-head"><h2>Upload salary transaction receipt</h2><span class="pl-status pending_review">New payslip</span></div>
      <p class="pl-muted" style="margin:0 0 14px">Upload the bank or transfer receipt for salary paid to you. The receipt is scanned in your browser to suggest the amount, transaction reference and session number. Check every extracted value before submitting.</p>
      <form id="plReceiptForm" novalidate>
        <div class="pl-form-grid">
          <label class="pl-field"><span>Payroll month</span><input name="payPeriod" id="plPayPeriod" type="month" value="${currentMonth()}" max="${currentMonth()}" required><small class="pl-help">The month this salary is for, which may differ from the transfer date.</small></label>
          <label class="pl-field"><span>Payment date</span><input name="paymentDate" id="plPaymentDate" type="date" max="${today()}" value="${today()}" required></label>
          <label class="pl-field"><span>Salary amount received (₦)</span><input name="amount" id="plAmount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="e.g. 85000.00" required></label>
          <label class="pl-field"><span>Transaction reference</span><input name="transactionReference" id="plReference" type="text" maxlength="160" autocomplete="off" placeholder="Reference / RRN / transaction ID" required></label>
          <label class="pl-field"><span>Session number / Session ID</span><input name="sessionNumber" id="plSession" type="text" maxlength="160" autocomplete="off" placeholder="Enter session number or N/A" required><small class="pl-help">Enter N/A when your bank receipt does not show a session number.</small></label>
          <label class="pl-field"><span>Currency</span><input type="text" value="Nigerian Naira (NGN)" readonly></label>
          <label class="pl-field wide"><span>Transaction receipt (JPG, PNG, WebP or PDF · max 10 MB)</span><input id="plReceiptFile" type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf" required><small class="pl-help">Receipt files are kept in a private church storage bucket. Other workers and administrators cannot view your receipt.</small><div id="plReceiptPreview" class="pl-receipt-preview" hidden></div><div id="plOcrStatus" class="pl-scan-status" role="status" aria-live="polite">Choose a receipt to scan it automatically.</div></label>
          <label class="pl-field wide"><span>Note (optional)</span><textarea name="note" id="plNote" maxlength="500" placeholder="Optional note about this payment"></textarea></label>
        </div>
        <div class="pl-form-actions"><button class="pl-btn primary" id="plSubmit" type="submit">Upload receipt & generate payslip</button><button class="pl-btn" id="plScanAgain" type="button" disabled>Scan receipt again</button></div>
        <p id="plFormFeedback" class="pl-feedback" role="status" aria-live="polite"></p>
      </form>
    </section>`;
  }

  function docMarkup(row) {
    const period = fmtPeriod(row.pay_period);
    const ackLine = row.acknowledged_at
      ? `Received and acknowledged by ${row.recipient_name} on ${new Date(row.acknowledged_at).toLocaleString('en-GB')}.`
      : 'Recipient acknowledgement is pending. This document records the submitted transfer evidence and does not itself initiate a bank transfer.';
    return `<div class="payslip-document" id="plDoc-${esc(row.id)}">
      <header class="pl-doc-brand"><img src="../assets/church-logo.jpg" alt="The Latter Day Church of Christ logo"><div><h2>THE LATTER DAY CHURCH OF CHRIST</h2><p>OFFICIAL SALARY PAYMENT RECORD</p></div></header>
      <div class="pl-doc-title"><h3>SALARY PAYSLIP</h3><p>${esc(period)} · Reference record ${esc(String(row.id).slice(0,8).toUpperCase())}</p></div>
      <div class="pl-doc-summary">
        <div class="pl-doc-item"><small>Recipient name</small><b>${esc(row.recipient_name)}</b></div>
        <div class="pl-doc-item"><small>Recipient category</small><b>${esc(row.recipient_type==='general_overseer'?'General Overseer':row.recipient_type==='administrator'?'Administrator':'Church Worker')}</b></div>
        <div class="pl-doc-item"><small>Worker / account ID</small><b>${esc(row.recipient_code||'—')}</b></div>
        <div class="pl-doc-item"><small>Payroll month</small><b>${esc(period)}</b></div>
        <div class="pl-doc-item"><small>Date payment received</small><b>${esc(niceDate(row.payment_date))}</b></div>
        <div class="pl-doc-item"><small>Transaction reference</small><b>${esc(row.transaction_reference)}</b></div>
        <div class="pl-doc-item"><small>Session number / ID</small><b>${esc(row.session_number)}</b></div>
        <div class="pl-doc-item"><small>Payment evidence status</small><b>${esc(statusLabel(row.review_status))}</b></div>
      </div>
      <div class="pl-doc-amount"><small>NET SALARY AMOUNT RECORDED</small><strong>${money(row.amount)}</strong></div>
      <div class="pl-doc-ack"><b>Salary receipt acknowledgement</b><br>${esc(ackLine)}${row.review_note?`<br><br><b>Review note:</b> ${esc(row.review_note)}`:''}</div>
      <div class="pl-doc-foot"><span>Generated ${esc(new Date().toLocaleDateString('en-GB'))}</span><span>The Latter Day Church of Christ · Confidential</span></div>
      <div class="pl-doc-watermark">This payslip is generated from a receipt uploaded by the recipient. Keep it for your records.</div>
    </div>`;
  }

  function ownPayslipsMarkup() {
    const own = records.filter(row => row.recipient_user_id === account.id).sort((a,b) => String(b.pay_period).localeCompare(String(a.pay_period)) || String(b.created_at).localeCompare(String(a.created_at)));
    const content = own.map(row => `<article class="pl-record">
      <div class="pl-record-head"><div><strong>${esc(fmtPeriod(row.pay_period))} · ${money(row.amount)}</strong><small>Paid ${esc(niceDate(row.payment_date))} · Ref: ${esc(row.transaction_reference)}</small><div class="pl-status-line"><span class="pl-status ${esc(row.review_status)}">${esc(statusLabel(row.review_status))}</span><span class="pl-status ${row.acknowledged_at?'acknowledged':'pending_review'}">${row.acknowledged_at?'Salary acknowledged':'Awaiting your acknowledgement'}</span></div></div>
        <div class="pl-record-actions"><button class="pl-btn soft" type="button" data-action="download-pdf" data-id="${esc(row.id)}">Download PDF</button><button class="pl-btn soft" type="button" data-action="download-jpg" data-id="${esc(row.id)}">Download JPG</button>${row.acknowledged_at?'':`<button class="pl-btn success" type="button" data-action="acknowledge" data-id="${esc(row.id)}">I acknowledge receipt</button>`}<button class="pl-btn" type="button" data-action="view-receipt" data-id="${esc(row.id)}">View my receipt</button></div></div>
      ${docMarkup(row)}
    </article>`).join('');
    return `<section class="pl-card"><div class="pl-card-head"><h2>My generated payslips</h2><span class="pl-muted">${own.length} record(s)</span></div><div class="pl-records">${content || '<div class="pl-empty">You have not generated a payslip yet. Upload your salary transaction receipt above to create your first record.</div>'}</div></section>`;
  }

  function ownerSummaryMarkup() {
    const years = [...new Set(records.map(row => String(row.pay_period || '').slice(0,4)).filter(year => /^\d{4}$/.test(year)))].sort((a,b) => Number(b)-Number(a));
    if (ownerYear !== 'all' && !years.includes(ownerYear)) ownerYear = 'all';
    const relevant = records.filter(row => ownerYear === 'all' || String(row.pay_period).slice(0,4) === ownerYear);
    const total = list => list.reduce((sum,row) => sum + Number(row.amount || 0), 0);
    const verified = relevant.filter(row => row.review_status === 'verified');
    const acknowledged = relevant.filter(row => !!row.acknowledged_at);
    const uniqueRecipients = new Set(relevant.map(row => row.recipient_user_id));
    const monthMap = new Map();
    relevant.forEach(row => {
      const month = String(row.pay_period).slice(0,7);
      const aggregate = monthMap.get(month) || {month, count:0, total:0, verified:0, acknowledged:0};
      aggregate.count += 1;
      aggregate.total += Number(row.amount || 0);
      if (row.review_status === 'verified') aggregate.verified += Number(row.amount || 0);
      if (row.acknowledged_at) aggregate.acknowledged += Number(row.amount || 0);
      monthMap.set(month, aggregate);
    });
    const monthly = [...monthMap.values()].sort((a,b) => b.month.localeCompare(a.month));
    const allYearMap = new Map();
    records.forEach(row => {
      const year = String(row.pay_period).slice(0,4);
      const aggregate = allYearMap.get(year) || {year, count:0, total:0, verified:0, acknowledged:0};
      aggregate.count += 1;
      aggregate.total += Number(row.amount || 0);
      if (row.review_status === 'verified') aggregate.verified += Number(row.amount || 0);
      if (row.acknowledged_at) aggregate.acknowledged += Number(row.amount || 0);
      allYearMap.set(year, aggregate);
    });
    const yearCards = [...allYearMap.values()].sort((a,b) => b.year.localeCompare(a.year)).map(row => `<article class="pl-year-item"><b>${esc(row.year)}</b><strong>${money(row.total)}</strong><small>${row.count} payment record(s) · Verified ${money(row.verified)}</small></article>`).join('');
    return `<section class="pl-card" id="plOwnerSummary">
      <div class="pl-card-head"><h2>LDC G.O · Salary payment overview</h2><span class="pl-status verified">General Overseer access</span></div>
      <p class="pl-muted" style="margin:0 0 14px">This dashboard calculates salary amounts from recipient-uploaded transfer receipts. Pending and disputed items are shown separately from payments verified by the G.O.</p>
      <div class="pl-toolbar"><label class="pl-field"><span>Reporting year</span><select id="plOwnerYear"><option value="all" ${ownerYear==='all'?'selected':''}>All years</option>${years.map(year=>`<option value="${year}" ${ownerYear===year?'selected':''}>${year}</option>`).join('')}</select></label><button class="pl-btn" type="button" data-action="export-owner-csv">Export salary report CSV</button></div>
      <div class="pl-metrics">
        <article class="pl-metric"><span>Salary received reports</span><strong>${money(total(relevant))}</strong><small>${relevant.length} transaction receipt(s)</small></article>
        <article class="pl-metric"><span>G.O verified amount</span><strong>${money(total(verified))}</strong><small>${verified.length} verified receipt(s)</small></article>
        <article class="pl-metric"><span>Recipient acknowledged</span><strong>${money(total(acknowledged))}</strong><small>${acknowledged.length} acknowledgement(s)</small></article>
        <article class="pl-metric"><span>Recipients in period</span><strong>${uniqueRecipients.size}</strong><small>Distinct workers and administrators</small></article>
      </div>
      <div class="pl-card-head"><h2>Salary totals by year</h2><span class="pl-muted">All recorded years</span></div>
      <div class="pl-year-list">${yearCards || '<div class="pl-empty">No receipt-backed salary payments have been submitted yet.</div>'}</div>
      <div class="pl-card-head" style="margin-top:22px"><h2>Monthly salary summary</h2><span class="pl-muted">${ownerYear==='all'?'All years':ownerYear}</span></div>
      <div class="pl-table-wrap"><table class="pl-table"><thead><tr><th>Payroll month</th><th>Receipts</th><th>Total reported</th><th>G.O verified</th><th>Acknowledged</th></tr></thead><tbody>${monthly.map(row=>`<tr><td><b>${esc(fmtPeriod(`${row.month}-01`))}</b></td><td>${row.count}</td><td>${money(row.total)}</td><td>${money(row.verified)}</td><td>${money(row.acknowledged)}</td></tr>`).join('') || '<tr><td colspan="5">No salary records for this period.</td></tr>'}</tbody></table></div>
      <div class="pl-card-head" style="margin-top:22px"><h2>All worker and administrator salary submissions</h2><span class="pl-muted">${relevant.length} record(s)</span></div>
      <div class="pl-toolbar"><label class="pl-field" style="flex:1;min-width:220px"><span>Search recipient, ID or reference</span><input id="plOwnerSearch" type="search" value="${esc(tableSearch)}" placeholder="Search name, worker ID or transaction reference"></label></div>
      <div id="plOwnerTable">${ownerTableMarkup(relevant)}</div>
    </section>`;
  }

  function ownerTableMarkup(list) {
    const q = tableSearch.trim().toLowerCase();
    const filtered = list.filter(row => !q || [row.recipient_name,row.recipient_code,row.transaction_reference,row.session_number,row.recipient_type].join(' ').toLowerCase().includes(q));
    const rows = filtered.map(row => `<tr>
      <td><b>${esc(row.recipient_name)}</b><small>${esc(row.recipient_code)} · ${esc(row.recipient_type.replaceAll('_',' '))}</small></td>
      <td>${esc(fmtPeriod(row.pay_period))}<small>Paid ${esc(niceDate(row.payment_date))}</small></td>
      <td><b>${money(row.amount)}</b></td>
      <td>${esc(row.transaction_reference)}<small>Session: ${esc(row.session_number)}</small></td>
      <td><span class="pl-status ${esc(row.review_status)}">${esc(statusLabel(row.review_status))}</span><small>${row.acknowledged_at?'Acknowledged':'Not acknowledged'}</small></td>
      <td><div class="pl-actions" style="margin:0"><button class="pl-btn soft" type="button" data-action="view-receipt" data-id="${esc(row.id)}">Receipt</button>${row.review_status!=='verified'?`<button class="pl-btn success" type="button" data-action="verify" data-id="${esc(row.id)}">Verify</button>`:''}${row.review_status!=='disputed'?`<button class="pl-btn danger" type="button" data-action="dispute" data-id="${esc(row.id)}">Dispute</button>`:''}</div></td>
    </tr>`).join('');
    return `<div class="pl-table-wrap"><table class="pl-table"><thead><tr><th>Recipient</th><th>Payroll month</th><th>Amount</th><th>Bank details</th><th>Acknowledgement / review</th><th>G.O actions</th></tr></thead><tbody>${rows || `<tr><td colspan="6">No salary records match this search.</td></tr>`}</tbody></table></div>`;
  }

  function render() {
    const owner = account.isOwner;
    const summary = owner ? ownerSummaryMarkup() : '';
    const content = `<header class="pl-heading"><div><span class="eyebrow">${owner?'LDC GENERAL OVERSEER':'WORKER & ADMINISTRATOR ACCOUNT'}</span><h1>My Payslips</h1><p>Upload your salary transaction receipt, confirm the extracted bank reference and session number, generate an official LDC payslip, and acknowledge salary received.</p></div></header>
      <div class="pl-note"><strong>How it works:</strong> Upload your bank receipt. The browser scans it for payment details; you confirm the amount, reference and session number before saving. Your receipt stays private to your account and the LDC G.O.</div>
      ${summary}
      ${receiptFormMarkup()}
      ${ownPayslipsMarkup()}`;
    pageShell(content);
    bindPage();
  }

  function bindPage() {
    const form = $('#plReceiptForm');
    const fileInput = $('#plReceiptFile');
    const scanAgain = $('#plScanAgain');
    form?.addEventListener('submit', submitPayslip);
    fileInput?.addEventListener('change', async event => {
      receiptFile = event.target.files?.[0] || null;
      showReceiptPreview(receiptFile);
      scanAgain.disabled = !receiptFile;
      if (receiptFile) await scanReceipt(receiptFile);
    });
    scanAgain?.addEventListener('click', () => receiptFile && scanReceipt(receiptFile));
    bindOwnerFilters();
    if (!actionsBound) { ROOT.addEventListener('click', handleActions); actionsBound = true; }
  }

  function bindOwnerFilters() {
    $('#plOwnerYear')?.addEventListener('change', event => {
      ownerYear = event.target.value;
      const summary = $('#plOwnerSummary');
      if (summary) summary.outerHTML = ownerSummaryMarkup();
      bindOwnerFilters();
    });
    $('#plOwnerSearch')?.addEventListener('input', event => {
      tableSearch = event.target.value;
      const filtered = records.filter(row => ownerYear === 'all' || String(row.pay_period).slice(0,4) === ownerYear);
      const table = $('#plOwnerTable');
      if (table) table.innerHTML = ownerTableMarkup(filtered);
    });
  }

  function showReceiptPreview(file) {
    const preview = $('#plReceiptPreview');
    if (!preview) return;
    if (receiptPreviewUrl) { URL.revokeObjectURL(receiptPreviewUrl); receiptPreviewUrl = ''; }
    if (!file) { preview.hidden = true; preview.innerHTML = ''; return; }
    preview.hidden = false;
    const fileSize = `${(file.size / 1024 / 1024).toFixed(2)} MB`;
    if (normalizedMime(file).startsWith('image/')) {
      receiptPreviewUrl = URL.createObjectURL(file);
      preview.innerHTML = `<img src="${receiptPreviewUrl}" alt="Receipt preview"><div><b>${esc(file.name)}</b><small>${fileSize} · image receipt</small></div>`;
    } else {
      preview.innerHTML = `<div><b>PDF receipt selected</b><small>${esc(file.name)} · ${fileSize}</small></div>`;
    }
  }

  function setOcrStatus(message, type = '') {
    const status = $('#plOcrStatus');
    if (status) { status.textContent = message; status.className = `pl-scan-status ${type}`.trim(); }
  }

  async function fileToCanvas(file) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {willReadFrequently:true});
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      if (!window.pdfjsLib) throw new Error('PDF receipt scanning is unavailable. You can still enter the receipt details manually.');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const pdf = await window.pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
      const parts = [];
      const pageCount = Math.min(pdf.numPages, 3);
      for (let index = 1; index <= pageCount; index += 1) {
        const page = await pdf.getPage(index);
        const viewport = page.getViewport({scale:1.7});
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({canvasContext:context, viewport}).promise;
        parts.push(await ocrCanvas(canvas, index, pageCount));
      }
      return parts.join('\n');
    }
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(2, 2200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return ocrCanvas(canvas, 1, 1);
  }

  async function ocrCanvas(canvas, pageNo, pageTotal) {
    if (!window.Tesseract?.recognize) throw new Error('Receipt scanning library did not load. Enter the receipt details manually.');
    const result = await window.Tesseract.recognize(canvas, 'eng', {
      logger: message => {
        if (message?.status === 'recognizing text') {
          const percent = Math.round((message.progress || 0) * 100);
          setOcrStatus(`Scanning receipt page ${pageNo} of ${pageTotal}… ${percent}%`);
        }
      }
    });
    return result?.data?.text || '';
  }

  function firstLabelValue(text, regex) {
    const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = regex.exec(line);
      regex.lastIndex = 0;
      if (!match) continue;
      const tail = line.slice(match.index + match[0].length).replace(/^\s*[:#=\-–—|]?\s*/, '').trim();
      const candidate = tail || lines[i+1] || '';
      const cleaned = candidate.replace(/^[#:|\-\s]+|[\s|]+$/g, '').trim();
      if (cleaned) {
        const token = cleaned.match(/^(?:is\s+)?([A-Z0-9][A-Z0-9._\/-]{2,})/i);
        return token ? token[1] : cleaned.split(/\s{2,}/)[0].trim();
      }
    }
    return '';
  }

  function parseReceiptText(text) {
    const reference = firstLabelValue(text, /(?:transaction\s*(?:reference|ref(?:erence)?|id|no\.?|number)|reference\s*(?:no\.?|number|id)?|ref(?:erence)?\s*(?:no\.?|number|id)?|rrn)\s*/i);
    const session = firstLabelValue(text, /session\s*(?:id|number|no\.?|code)?\s*/i);
    const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    let amount = '';
    for (const line of lines) {
      const match = line.match(/(?:transaction\s*amount|amount\s*(?:paid|transferred|sent)?|total\s*amount|credited\s*amount)\s*[:#=\-]?\s*(?:NGN\s*|N\s*|₦\s*)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
      if (match) { amount = match[1].replace(/,/g,''); break; }
    }
    let paymentDate = '';
    for (const line of lines) {
      const match = line.match(/(?:transaction\s*date|payment\s*date|date)\s*[:#=\-]?\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})/i);
      if (match) { paymentDate = normalizeOcrDate(match[1]); if (paymentDate) break; }
    }
    const safeToken = value => String(value || '').replace(/[|,;]+$/g,'').trim().slice(0,160);
    return {reference:safeToken(reference),session:safeToken(session),amount,paymentDate};
  }

  function normalizeOcrDate(value) {
    const raw = String(value || '').trim();
    let year, month, day;
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)) [year,month,day] = raw.split('-').map(Number);
    else {
      const parts = raw.split(/[\/\-.]/).map(Number);
      if (parts.length !== 3) return '';
      [day,month,year] = parts;
      if (year < 100) year += year >= 70 ? 1900 : 2000;
    }
    if (!year || month < 1 || month > 12 || day < 1 || day > 31) return '';
    const date = new Date(year,month-1,day);
    if (date.getFullYear() !== year || date.getMonth() !== month-1 || date.getDate() !== day) return '';
    const formatted = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    return formatted <= today() ? formatted : '';
  }

  async function scanReceipt(file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setOcrStatus('The selected receipt is larger than 10 MB. Choose a smaller file.', 'error'); return; }
    const allowed = ['image/jpeg','image/png','image/webp','application/pdf'];
    if (!allowed.includes(file.type) && !/\.(jpe?g|png|webp|pdf)$/i.test(file.name)) {
      setOcrStatus('Unsupported receipt type. Choose JPG, PNG, WebP or PDF.', 'error'); return;
    }
    setOcrStatus('Preparing receipt for scanning…');
    try {
      const text = await fileToCanvas(file);
      const parsed = parseReceiptText(text);
      if (parsed.reference && !$('#plReference').value.trim()) $('#plReference').value = parsed.reference;
      if (parsed.session && !$('#plSession').value.trim()) $('#plSession').value = parsed.session;
      if (parsed.amount && !$('#plAmount').value.trim()) $('#plAmount').value = parsed.amount;
      if (parsed.paymentDate && $('#plPaymentDate') && (!$('#plPaymentDate').value || $('#plPaymentDate').value === today())) $('#plPaymentDate').value = parsed.paymentDate;
      const detected = [parsed.reference && 'transaction reference', parsed.session && 'session number', parsed.amount && 'amount', parsed.paymentDate && 'payment date'].filter(Boolean);
      if (detected.length) setOcrStatus(`Receipt scanned. Suggested fields: ${detected.join(', ')}. Review and correct them before submitting.`, 'success');
      else setOcrStatus('The receipt was scanned, but the key fields were not recognised clearly. Enter the reference, session number and amount manually.', 'error');
    } catch (error) {
      console.warn('LDC receipt OCR:', error);
      setOcrStatus(`${error?.message || 'Receipt scanning failed.'} You can enter all transaction details manually.`, 'error');
    }
  }

  function setBusy(value) {
    isBusy = value;
    const button = $('#plSubmit');
    if (button) { button.disabled = value; button.textContent = value ? 'Saving payslip…' : 'Upload receipt & generate payslip'; }
  }

  async function submitPayslip(event) {
    event.preventDefault();
    if (isBusy) return;
    const feedback = $('#plFormFeedback');
    const form = event.currentTarget;
    const data = new FormData(form);
    const payPeriod = String(data.get('payPeriod') || '').trim();
    const paymentDate = String(data.get('paymentDate') || '').trim();
    const amount = Number(data.get('amount'));
    const reference = String(data.get('transactionReference') || '').trim();
    const sessionNumber = String(data.get('sessionNumber') || '').trim();
    if (!/^\d{4}-\d{2}$/.test(payPeriod)) { feedback.textContent = 'Choose the payroll month.'; feedback.className = 'pl-feedback error'; return; }
    if (payPeriod > currentMonth()) { feedback.textContent = 'A future payroll month cannot be submitted.'; feedback.className = 'pl-feedback error'; return; }
    if (!paymentDate || paymentDate > today()) { feedback.textContent = 'Enter a valid payment date that is not in the future.'; feedback.className = 'pl-feedback error'; return; }
    if (!Number.isFinite(amount) || amount <= 0) { feedback.textContent = 'Enter the salary amount shown on the receipt.'; feedback.className = 'pl-feedback error'; return; }
    if (reference.length < 4) { feedback.textContent = 'Enter the transaction reference from the receipt.'; feedback.className = 'pl-feedback error'; return; }
    if (!sessionNumber) { feedback.textContent = 'Enter the session number, or N/A if the receipt does not show one.'; feedback.className = 'pl-feedback error'; return; }
    if (!receiptFile) { feedback.textContent = 'Upload the transaction receipt before generating a payslip.'; feedback.className = 'pl-feedback error'; return; }
    if (receiptFile.size > MAX_FILE_BYTES) { feedback.textContent = 'The receipt must be 10 MB or smaller.'; feedback.className = 'pl-feedback error'; return; }
    const mime = normalizedMime(receiptFile);
    if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(mime)) { feedback.textContent = 'Upload a JPG, PNG, WebP or PDF transaction receipt.'; feedback.className = 'pl-feedback error'; return; }

    setBusy(true);
    feedback.textContent = 'Uploading your receipt to the private church storage…';
    feedback.className = 'pl-feedback';
    let uploadedPath = '';
    try {
      const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const extension = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      uploadedPath = `${authUser.id}/${suffix}.${extension}`;
      const {error:uploadError} = await client.storage.from(BUCKET).upload(uploadedPath, receiptFile, {
        contentType:mime, cacheControl:'3600', upsert:false
      });
      if (uploadError) throw new Error(`Receipt upload failed: ${uploadError.message}`);
      feedback.textContent = 'Receipt uploaded. Generating your payslip record…';
      const {data: payslipId, error:rpcError} = await client.rpc('ldc_create_payslip', {
        p_pay_period:`${payPeriod}-01`,
        p_payment_date:paymentDate,
        p_amount:amount,
        p_transaction_reference:reference,
        p_session_number:sessionNumber,
        p_receipt_path:uploadedPath,
        p_receipt_file_name:receiptFile.name.slice(0,240),
        p_receipt_mime_type:mime,
        p_recipient_note:String(data.get('note') || '').trim()
      });
      if (rpcError) throw new Error(rpcError.message || 'Could not generate the payslip.');
      await fetchAllRows();
      receiptFile = null;
      render();
      const success = $('#plFormFeedback');
      if (success) { success.textContent = 'Your payslip has been generated. Open it below to download PDF/JPG and acknowledge the salary received.'; success.className = 'pl-feedback success'; }
      document.querySelector('.pl-record')?.scrollIntoView({behavior:'smooth',block:'start'});
    } catch (error) {
      if (uploadedPath) {
        try { await client.storage.from(BUCKET).remove([uploadedPath]); } catch (_) {}
      }
      const message = String(error?.message || error);
      feedback.textContent = /duplicate key|ldc_payslips_transaction_reference_uidx|unique constraint/i.test(message)
        ? 'This transaction reference has already been recorded. Check your payslip history or confirm the reference on your receipt.'
        : message;
      feedback.className = 'pl-feedback error';
    } finally { setBusy(false); }
  }

  function normalizedMime(file) {
    const supported = ['image/jpeg','image/png','image/webp','application/pdf'];
    const given = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
    if (supported.includes(given)) return given;
    const ext = String(file.name).split('.').pop().toLowerCase();
    return ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',pdf:'application/pdf'})[ext] || '';
  }

  async function handleActions(event) {
    const button = event.target.closest?.('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const id = button.dataset.id;
    const row = records.find(item => item.id === id);
    if (action === 'acknowledge' && row) {
      if (!confirm(`Confirm that you have received ${money(row.amount)} for ${fmtPeriod(row.pay_period)}?`)) return;
      button.disabled = true;
      try {
        const {error} = await client.rpc('ldc_acknowledge_payslip',{p_payslip_id:id});
        if (error) throw error;
        await fetchAllRows(); render();
      } catch (error) { alert(`Could not record your acknowledgement: ${error.message || error}`); button.disabled = false; }
      return;
    }
    if (action === 'download-pdf' && row) { await downloadPayslip(row,'pdf'); return; }
    if (action === 'download-jpg' && row) { await downloadPayslip(row,'jpg'); return; }
    if (action === 'view-receipt' && row) { const popup = window.open('about:blank','_blank'); await openReceipt(row,popup); return; }
    if (action === 'verify' && row && account.isOwner) {
      if (!confirm(`Mark ${row.recipient_name}'s ${fmtPeriod(row.pay_period)} salary receipt as verified?`)) return;
      await reviewRow(row,'verified',''); return;
    }
    if (action === 'dispute' && row && account.isOwner) {
      const note = prompt('Enter the reason this receipt needs clarification:');
      if (!note || note.trim().length < 5) { if (note !== null) alert('Enter a reason of at least five characters.'); return; }
      await reviewRow(row,'disputed',note.trim()); return;
    }
    if (action === 'export-owner-csv' && account.isOwner) { exportOwnerCsv(); }
  }

  async function reviewRow(row,status,note) {
    try {
      const {error} = await client.rpc('ldc_review_payslip',{p_payslip_id:row.id,p_review_status:status,p_review_note:note || null});
      if (error) throw error;
      await fetchAllRows(); render();
    } catch (error) { alert(`Could not update payslip review: ${error.message || error}`); }
  }

  async function openReceipt(row,popup) {
    try {
      const {data,error} = await client.storage.from(BUCKET).createSignedUrl(row.receipt_path,300);
      if (error) throw error;
      if (!data?.signedUrl) throw new Error('The private receipt link could not be created.');
      if (popup) { popup.opener = null; popup.location.href = data.signedUrl; }
      else { window.location.href = data.signedUrl; }
    } catch (error) { try { popup?.close(); } catch (_) {} alert(`Could not open the receipt: ${error.message || error}`); }
  }

  async function capturePayslip(row) {
    if (!window.html2canvas) throw new Error('Payslip image export is unavailable. Refresh the page and try again.');
    const element = document.getElementById(`plDoc-${row.id}`);
    if (!element) throw new Error('The payslip document is not available on this page.');
    const canvas = await window.html2canvas(element,{scale:2,backgroundColor:'#ffffff',useCORS:true,logging:false,windowWidth:Math.max(element.scrollWidth,850)});
    return canvas;
  }

  async function downloadPayslip(row,format) {
    try {
      const canvas = await capturePayslip(row);
      const baseName = `LDC-Payslip-${String(row.pay_period).slice(0,7)}-${slug(row.recipient_name)}`;
      if (format === 'jpg') {
        const link = document.createElement('a');
        link.href = canvas.toDataURL('image/jpeg',0.94);
        link.download = `${baseName}.jpg`;
        link.click();
        return;
      }
      const JsPDF = window.jspdf?.jsPDF;
      if (!JsPDF) throw new Error('PDF export is unavailable. Refresh the page and try again.');
      const pdf = new JsPDF({orientation:'portrait',unit:'mm',format:'a4'});
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 12;
      const width = pageWidth - margin * 2;
      const height = canvas.height * width / canvas.width;
      const image = canvas.toDataURL('image/png');
      if (height <= pageHeight - margin * 2) pdf.addImage(image,'PNG',margin,margin,width,height);
      else {
        const scale = (pageHeight - margin * 2) / height;
        const fittedWidth = width * scale;
        pdf.addImage(image,'PNG',(pageWidth-fittedWidth)/2,margin,fittedWidth,pageHeight-margin*2);
      }
      pdf.save(`${baseName}.pdf`);
    } catch (error) { alert(`Payslip download failed: ${error.message || error}`); }
  }

  function exportOwnerCsv() {
    const rows = [['Payroll month','Payment date','Recipient','Recipient type','Recipient ID','Amount NGN','Transaction reference','Session number','Acknowledged','Review status','Review note']];
    records.forEach(row => rows.push([
      row.pay_period,row.payment_date,row.recipient_name,row.recipient_type,row.recipient_code,
      Number(row.amount).toFixed(2),row.transaction_reference,row.session_number,
      row.acknowledged_at ? 'Yes' : 'No',row.review_status,row.review_note || ''
    ]));
    const csv = rows.map(line => line.map(value => `"${String(value ?? '').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `LDC-salary-payment-report-${today()}.csv`; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function boot() {
    try {
      if (!(await verifyAccount())) return;
      await fetchAllRows();
      render();
    } catch (error) {
      console.error('LDC payslips failed to initialise:',error);
      showDenied(error?.message || 'The payslip service could not be loaded. Check your connection and try again.');
    }
  }

  boot();
})();
