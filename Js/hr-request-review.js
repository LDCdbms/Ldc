/* Owner-only HR review inbox for LDC staff/admin applications. */
(() => {
  'use strict';
  const root = document.getElementById('ldcHrReviewApp'); if (!root) return;
  const $ = selector => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const fmt = value => value ? new Date(`${String(value).slice(0,10)}T00:00:00`).toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' }) : '—';
  let client, rows = [];
  function feedback(text, error = false) { const element = $('#hrReviewFeedback'); if (element) { element.textContent = text; element.classList.toggle('error', !!error); } }
  function downloadLetter(record) {
    if (!record?.application_letter) return;
    const blob = new Blob([record.application_letter], { type:'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${String(record.letter_reference || 'LDC-HR-letter').replace(/[^A-Za-z0-9-]/g,'_')}.txt`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function recordMarkup(record) {
    const pending = record.status === 'pending';
    const letter = record.application_letter
      ? `<details class="hr-letter-details" open><summary>Generated formal application letter <span>${esc(record.letter_reference || '')}</span></summary><pre>${esc(record.application_letter)}</pre><div class="hr-actions"><button class="hr-btn secondary" type="button" data-download-letter="${esc(record.id)}">Download formal letter</button></div></details>`
      : (['leave','transfer','resignation'].includes(record.request_type) ? '<div class="hr-notice warning">This older request has no stored generated letter. New submissions include the formal letter automatically.</div>' : '');
    return `<article class="hr-record"><div class="hr-record-head"><div><h3>${esc(record.applicant_name)} · ${esc(record.request_type[0].toUpperCase()+record.request_type.slice(1))}</h3><div class="hr-record-meta">Request: ${esc(String(record.id || '').slice(0,8).toUpperCase())} · ${esc(record.applicant_role)} · ${esc(record.applicant_email)} · Staff ID: ${esc(record.staff_id_number)}</div></div><span class="hr-badge ${esc(record.status)}">${esc(record.status)}</span></div><div class="hr-details"><div class="hr-detail"><small>Proposed effective date</small><b>${esc(fmt(record.effective_date))}</b></div><div class="hr-detail"><small>Notice requirement</small><b>${Number(record.notice_period_months)||0} month(s)</b></div><div class="hr-detail"><small>Submitted on</small><b>${esc(fmt(record.submitted_at))}</b></div></div>${record.reason ? `<div class="hr-reason"><b>Applicant’s reason and supporting details</b><br>${esc(record.reason)}</div>` : '<div class="hr-reason">No additional reason was provided.</div>'}${letter}${record.request_type === 'resignation' ? `<div class="hr-notice warning">Resignation procedure acknowledgement: ${record.resignation_policy_acknowledged ? 'Confirmed' : 'Not confirmed'}</div>` : ''}${record.review_note ? `<div class="hr-notice ${record.status === 'rejected' ? 'warning' : ''}"><b>Review note:</b> ${esc(record.review_note)}</div>` : ''}${pending ? `<div class="hr-review-box"><label class="hr-field">G.O. review note<textarea id="hrNote-${esc(record.id)}" maxlength="2500" placeholder="Add guidance or reason for the decision. A note is required when rejecting."></textarea></label><div class="hr-actions"><button class="hr-btn approve" data-review="approved" data-id="${esc(record.id)}">Approve request</button><button class="hr-btn reject" data-review="rejected" data-id="${esc(record.id)}">Reject request</button></div></div>` : `<div class="hr-record-meta">Reviewed ${esc(fmt(record.reviewed_at))} · Decision recorded by LDC G.O.</div>`}</article>`;
  }
  function render() {
    const filter = $('#hrReviewFilter')?.value || 'pending';
    const visible = filter === 'all' ? rows : rows.filter(record => record.status === filter);
    const pending = rows.filter(record => record.status === 'pending').length;
    $('#hrReviewStats').innerHTML = `<div class="hr-details"><div class="hr-detail"><small>Total requests</small><b>${rows.length}</b></div><div class="hr-detail"><small>Awaiting decision</small><b>${pending}</b></div><div class="hr-detail"><small>Completed</small><b>${rows.length-pending}</b></div></div>`;
    $('#hrReviewRecords').innerHTML = visible.length ? visible.map(recordMarkup).join('') : '<div class="hr-empty">No requests match this filter.</div>';
  }
  async function load() {
    const { data, error } = await client.from('ldc_staff_change_requests').select('*').order('submitted_at', { ascending:false });
    if (error) throw error; rows = data || []; render();
  }
  root.addEventListener('click', async event => {
    const download = event.target.closest('[data-download-letter]');
    if (download) { downloadLetter(rows.find(record => record.id === download.dataset.downloadLetter)); return; }
    const button = event.target.closest('[data-review]'); if (!button) return;
    const id = button.dataset.id, decision = button.dataset.review;
    const note = $(`#hrNote-${CSS.escape(id)}`)?.value.trim() || '';
    if (decision === 'rejected' && note.length < 3) { feedback('Enter a reason before rejecting this application.', true); return; }
    if (!confirm(`Are you sure you want to ${decision} this ${button.closest('.hr-record')?.querySelector('h3')?.textContent || 'request'}?`)) return;
    button.disabled = true;
    try {
      const record = rows.find(item => String(item.id) === String(id));
      const { error } = await client.rpc('review_ldc_staff_change_request', { p_request_id:id, p_decision:decision, p_review_note:note });
      if (error) throw error;
      let emailNote='';
      try {
        const message = `Your LDC ${record?.request_type || 'staff'} request has been ${decision}.\n\nReview note: ${note || 'No additional note was provided.'}\n\nPlease sign in to your LDC dashboard for the recorded decision and further instructions.\n\nThe Latter Day Church of Jesus Christ`;
        const sent = await client.functions.invoke('ldc-work-email', { body: { action:'send_user_notice', user_id:record?.applicant_user_id, title:`LDC ${record?.request_type || 'staff'} request ${decision}`, message, source_type:'hr_request_decision', source_id:id } });
        if (sent.error) throw sent.error;
        emailNote = sent.data?.newly_queued ? ` ${sent.data.newly_queued} email notification queued.` : sent.data?.workspace_configured === false ? ' Email is pending Workspace configuration.' : '';
      } catch (mailError) { console.warn('HR decision saved but email notification could not be queued:',mailError.message); emailNote=' The decision was saved, but email notification could not be queued.'; }
      feedback(`Request ${decision}.${emailNote}`); await load();
    } catch (error) { feedback(error.message || 'Could not save the decision.', true); button.disabled = false; }
  });
  async function start() {
    try {
      client = window.LDC_SUPABASE_CLIENT; if (!client) throw new Error('Supabase is not configured.');
      const { data, error } = await client.auth.getUser(); if (error || !data?.user) throw new Error('Your session has expired. Sign in as LDC G.O.');
      const email = String(data.user.email || '').toLowerCase();
      const ownerEmail = String(window.LDC_SUPABASE_CONFIG?.ownerEmail || 'ldcdbms@gmail.com').toLowerCase();
      if (email !== ownerEmail) throw new Error('This page is restricted to the configured LDC G.O. account.');
      const { data: member, error: memberError } = await client.from('admin_members').select('user_id,is_owner,is_active').eq('user_id', data.user.id).maybeSingle();
      if (memberError) throw memberError; if (!member?.is_owner || !member?.is_active) throw new Error('Your account is not the active LDC G.O. owner.');
      root.innerHTML = `<section class="hr-card"><div class="hr-record-head"><div><h2>G.O. HR inbox</h2><p class="hr-help">Review each application and its automatically generated formal letter before recording a decision. Only the active LDC G.O. owner can make decisions.</p></div><select id="hrReviewFilter" class="hr-filter" aria-label="Filter requests"><option value="pending">Pending requests</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="all">All requests</option></select></div><div id="hrReviewStats"></div><p id="hrReviewFeedback" class="hr-feedback" role="status"></p><div id="hrReviewRecords" class="hr-records"><div class="hr-empty">Loading requests…</div></div></section>`;
      $('#hrReviewFilter').addEventListener('change', render); await load();
    } catch (error) {
      root.innerHTML = `<section class="hr-card"><h2>G.O. review access unavailable</h2><div class="hr-notice warning">${esc(error.message || 'Could not verify owner access.')}</div><p><a class="hr-back" href="overview.html" style="background:#172847">Return to G.O. dashboard</a></p></section>`;
    }
  }
  start();
})();
