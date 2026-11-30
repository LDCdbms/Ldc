/* LDC worker/admin HR request submission with automatically generated formal letters. */
(() => {
  'use strict';
  const root = document.getElementById('ldcStaffRequestApp');
  if (!root) return;
  const portal = document.body.dataset.ldcRequestPortal || '';
  const $ = selector => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const fmt = value => value ? new Date(`${String(value).slice(0,10)}T00:00:00`).toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' }) : '—';
  const humanDate = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-NG', { day:'numeric', month:'long', year:'numeric' }) : '[proposed date]';
  let client, user, profile, rows = [], letterDraft = null, letterTimer = null;

  function noticeMonths(type) { return type === 'transfer' || type === 'resignation' ? 6 : type === 'leave' ? 3 : 0; }
  function minDate(months) {
    const date = new Date(); date.setHours(12,0,0,0);
    if (!months) return date.toISOString().slice(0,10);
    const day = date.getDate(); date.setDate(1); date.setMonth(date.getMonth() + months);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, last)); return date.toISOString().slice(0,10);
  }
  function message(text, error = false) {
    const element = $('#hrFormFeedback');
    if (element) { element.textContent = text; element.classList.toggle('error', !!error); }
  }
  function randomInt(max) {
    if (window.crypto?.getRandomValues) {
      const buffer = new Uint32Array(1); window.crypto.getRandomValues(buffer); return buffer[0] % max;
    }
    return Math.floor(Math.random() * max);
  }
  function choose(list) { return list[randomInt(list.length)]; }
  function referenceCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = ''; for (let i = 0; i < 8; i++) suffix += alphabet[randomInt(alphabet.length)];
    return `LDC-HR-${new Date().getFullYear()}-${suffix}`;
  }
  function applicantName() {
    return profile?.full_name || profile?.username || user.user_metadata?.full_name || user.user_metadata?.name || user.email || (portal === 'admin' ? 'Administrator' : 'Worker');
  }
  function applicantRole() { return portal === 'admin' ? 'Administrator' : 'Worker'; }
  function letterCopy(type, values) {
    const { name, date, reason, staffId, role, email, reference } = values;
    const libraries = {
      leave: {
        subject: [
          'FORMAL APPLICATION FOR LEAVE OF ABSENCE',
          'REQUEST FOR APPROVAL OF LEAVE',
          'APPLICATION TO PROCEED ON LEAVE',
          'REQUEST FOR AUTHORISED LEAVE OF ABSENCE',
          'FORMAL REQUEST FOR LEAVE COMMENCEMENT',
          'APPLICATION FOR PERMISSION TO TAKE LEAVE',
          'REQUEST FOR AUTHORISED ABSENCE ON LEAVE',
          'SUBMISSION OF LEAVE APPLICATION FOR APPROVAL'
        ],
        opening: [
          `I respectfully write to request approval to proceed on leave with effect from ${date}.`,
          `I wish to formally seek your approval for a period of leave commencing on ${date}.`,
          `Please consider this letter as my official application for leave, proposed to begin on ${date}.`,
          `I humbly submit this request for permission to be away from my assigned duties on leave from ${date}.`,
          `I am writing to place before your office my request for authorised leave starting ${date}.`,
          `I respectfully request that your office consider granting me leave beginning on ${date}.`,
          `I wish to seek formal permission to proceed on leave from the proposed date of ${date}.`,
          `I submit this written application for your approval to commence leave on ${date}.`
        ],
        details: [
          `The reason for this application, together with my intended leave duration and proposed resumption arrangements, is stated here: ${reason}.`,
          `For your consideration, my circumstances and the period/resumption plan I am proposing are as follows: ${reason}.`,
          `I have set out the reason for the request and the leave-period details for your review: ${reason}.`,
          `The background to my request, including the duration I am seeking and any proposed resumption details, is: ${reason}.`,
          `My reason for seeking leave and the proposed arrangements for its duration and conclusion are recorded below: ${reason}.`
        ],
        assurance: [
          'I will comply with the approved leave conditions, complete any necessary handover, and confirm my resumption with the appropriate office.',
          'I undertake to follow the Church’s leave procedure and to make the necessary arrangements for continuity of my responsibilities.',
          'I will ensure that outstanding duties are properly communicated and that I return to service on the date authorised by the Church.',
          'I am ready to provide supporting information and to coordinate any handover required before the leave begins.',
          'I understand that the leave period and resumption date remain subject to the approval and direction of the Church.',
          'I will make myself available to clarify the request and will respect the dates and conditions stated in the approval issued by the Church.',
          'I will arrange for urgent matters to be handed over appropriately and resume my responsibilities in line with the authorised schedule.',
          'I undertake to maintain proper communication with my supervisor and the relevant office throughout the leave process.'
        ],
        closing: [
          'I would be grateful for your kind consideration and approval of this request.',
          'Thank you for considering my application. I respectfully await your decision and guidance.',
          'I appreciate your time and trust that this request will receive favourable consideration.',
          'Please accept my sincere thanks for reviewing this application.',
          'I shall be grateful for your response and any administrative guidance you consider necessary.',
          'I sincerely appreciate your attention to this matter and respectfully await approval.',
          'Thank you for giving this application your careful consideration.'
        ]
      },
      transfer: {
        subject: [
          'FORMAL APPLICATION FOR TRANSFER',
          'REQUEST FOR APPROVAL OF STAFF TRANSFER',
          'APPLICATION FOR A CHANGE OF DUTY STATION',
          'FORMAL REQUEST FOR TRANSFER TO ANOTHER LDC ASSIGNMENT',
          'REQUEST FOR REASSIGNMENT / TRANSFER',
          'APPLICATION FOR TRANSFER TO A DIFFERENT CHURCH POSTING',
          'REQUEST TO CHANGE MY CURRENT LDC DUTY STATION',
          'SUBMISSION OF STAFF TRANSFER REQUEST FOR APPROVAL'
        ],
        opening: [
          `I respectfully submit this application for a transfer from my present assignment, with the proposed effective date of ${date}.`,
          `I write to request your approval for a change of my current duty station or assignment, proposed to take effect on ${date}.`,
          `Please accept this letter as my formal request to be considered for transfer within the Church, effective ${date}.`,
          `I wish to place before your office my request for transfer to another suitable LDC branch or assignment from ${date}.`,
          `I humbly seek consideration for a transfer from my current posting, with ${date} proposed as the effective date.`,
          `I respectfully ask to be considered for reassignment within the Church, with the requested change to take effect from ${date}.`,
          `I submit this formal request for a transfer from my present role or duty station, proposed to begin on ${date}.`,
          `I am seeking the approval of your office for a transfer to another suitable LDC assignment from ${date}.`
        ],
        details: [
          `The circumstances behind this request and any preferred destination or branch are explained here: ${reason}.`,
          `My reasons for seeking a transfer, including any location preference or relevant personal circumstances, are as follows: ${reason}.`,
          `For clarity, I have stated the basis of my request and the preferred transfer arrangements below: ${reason}.`,
          `The reasons supporting this application and the location/assignment I would prefer, where operationally possible, are: ${reason}.`,
          `I respectfully provide the following explanation and any preferred destination for your consideration: ${reason}.`,
          `The basis of my request and the branch, location or assignment I would prefer, if available, are explained here: ${reason}.`,
          `I ask that the following circumstances and destination preference be considered when assessing my application: ${reason}.`,
          `My explanation for requesting a change of posting, together with my preferred placement details, is as follows: ${reason}.`
        ],
        assurance: [
          'I will continue to discharge my responsibilities diligently while this application is being considered and will observe the approved handover and reporting instructions.',
          'Should the transfer be approved, I will cooperate fully with the transition, handover of duties, and reporting arrangements set by the Church.',
          'I remain committed to the work of the Church and will follow the administrative directions issued in connection with any approved reassignment.',
          'I am willing to provide further information and to support an orderly transition should the Church approve this request.',
          'I understand that any transfer is subject to the needs of the Church and the final approval of the appropriate authority.',
          'Until a written decision is issued, I will remain at my current post and continue to follow the instructions of my supervisor.',
          'I will not change my duty station before receiving formal approval and reporting instructions from the Church.',
          'I am prepared to cooperate with any assessment or documentation required to process this request.'
        ],
        closing: [
          'I respectfully request your kind consideration and approval of this application.',
          'Thank you for your attention. I await your decision and any further direction you may give.',
          'I would appreciate your guidance and favourable consideration of this transfer request.',
          'Please accept my gratitude for taking time to review my application.',
          'I shall be grateful for your consideration and any direction regarding the next administrative steps.',
          'Thank you for your leadership and for considering the reasons presented in this letter.',
          'I respectfully look forward to your decision on this application.'
        ]
      },
      resignation: {
        subject: [
          'FORMAL NOTICE OF RESIGNATION',
          'APPLICATION TO RESIGN FROM MY LDC APPOINTMENT',
          'NOTICE OF INTENDED RESIGNATION AND HANDOVER',
          'FORMAL REQUEST FOR ACCEPTANCE OF RESIGNATION',
          'RESIGNATION FROM CURRENT CHURCH ASSIGNMENT',
          'WRITTEN NOTICE OF MY INTENDED DEPARTURE FROM SERVICE',
          'APPLICATION FOR FORMAL PROCESSING OF RESIGNATION',
          'SUBMISSION OF RESIGNATION NOTICE FOR CONSIDERATION'
        ],
        opening: [
          `I respectfully submit formal notice of my intention to resign from my current Church assignment, with ${date} proposed as my effective date.`,
          `Please receive this letter as my formal notice that I intend to resign from my present role, effective ${date}, subject to the Church’s procedures.`,
          `I am writing to formally tender my resignation from my current LDC appointment, proposing ${date} as my final effective date.`,
          `With respect, I hereby notify your office of my decision to resign from my current assignment on the proposed date of ${date}.`,
          `I wish to place on record my formal intention to bring my current service in this assignment to an end with effect from ${date}.`,
          `I respectfully notify the Church of my intention to conclude my present appointment on the proposed date of ${date}.`,
          `I submit this letter as written notice of my decision to leave my current assignment, with ${date} proposed as the effective date.`,
          `I request that my intention to resign from my current LDC role be formally considered for effect from ${date}.`
        ],
        details: [
          `The reason for my decision and the circumstances I wish the Church to take into account are stated below: ${reason}.`,
          `For the record, my reason for resigning and any relevant personal or service-related explanation are as follows: ${reason}.`,
          `I respectfully provide this explanation for my decision and request that it be considered as part of the resignation process: ${reason}.`,
          `The circumstances informing this decision are set out here for your review: ${reason}.`,
          `My reasons for tendering this resignation, together with the relevant explanation, are: ${reason}.`,
          `I wish to provide the following explanation for my decision and the proposed arrangements for concluding my service: ${reason}.`,
          `The personal or professional considerations behind this notice are outlined below for your understanding: ${reason}.`,
          `I respectfully ask that the following grounds and circumstances be placed on record with this resignation: ${reason}.`
        ],
        assurance: [
          'I will cooperate with the required notice, handover, return of Church property, and clearance procedures, and I will make myself available for any outstanding administrative steps.',
          'I undertake to support an orderly handover of my responsibilities and to return any Church documents, equipment, or property in my custody.',
          'I will comply with the applicable notice and clearance process and will work with the designated officer to ensure a responsible transition.',
          'I acknowledge the importance of completing the required handover and administrative formalities before my departure is concluded.',
          'I remain willing to assist with the transition and to resolve any outstanding work-related matters in accordance with my terms of service.',
          'I will not regard the process as complete until the designated office confirms that the required handover and clearance steps have been addressed.',
          'I undertake to cooperate with my supervisor to transfer files, records and responsibilities in an orderly manner.',
          'I will respect the notice provisions and any other obligations contained in my appointment or service terms.'
        ],
        closing: [
          'Thank you for the opportunity to serve. I respectfully request your acknowledgement and guidance on the next steps.',
          'I appreciate the opportunity I have had to serve the Church and ask that this notice be considered in accordance with the applicable procedure.',
          'Please accept my gratitude for the opportunity to serve, and kindly advise me of any further steps required.',
          'I respectfully await your acknowledgement and any instructions concerning the completion of the resignation process.',
          'I am grateful for the opportunity to have served and will cooperate with the Church through the close-out process.',
          'Thank you for receiving this notice and guiding me through the applicable formalities.',
          'I appreciate the opportunity to serve and respectfully request written acknowledgement of this application.'
        ]
      }
    };
    const bank = libraries[type];
    if (!bank) return null;
    const subject = choose(bank.subject), opening = choose(bank.opening), details = choose(bank.details), assurance = choose(bank.assurance), closing = choose(bank.closing);
    const salutations = ['Dear General Overseer,', 'Respected General Overseer,', 'Dear LDC G.O.,', 'Esteemed General Overseer,', 'Dear Sir/Madam,'];
    const signoffs = ['Yours faithfully,', 'Yours sincerely,', 'Respectfully yours,', 'With sincere respect,'];
    const salutation = choose(salutations), signoff = choose(signoffs);
    const templateCode = `${type}-s${bank.subject.indexOf(subject)+1}-o${bank.opening.indexOf(opening)+1}-d${bank.details.indexOf(details)+1}-a${bank.assurance.indexOf(assurance)+1}-c${bank.closing.indexOf(closing)+1}-g${salutations.indexOf(salutation)+1}-f${signoffs.indexOf(signoff)+1}`;
    const letter = [
      new Date().toLocaleDateString('en-NG', { day:'numeric', month:'long', year:'numeric' }),
      `Our Reference: ${reference}`,
      '',
      'THE GENERAL OVERSEER (LDC G.O.)',
      'THE LATTER DAY CHURCH OF JESUS CHRIST',
      'Through: The Appropriate Administrative Office',
      '',
      salutation,
      '',
      `RE: ${subject}`,
      '',
      opening,
      '',
      details,
      '',
      assurance,
      '',
      closing,
      '',
      'Thank you for your attention and consideration.',
      '',
      signoff,
      '',
      name,
      `${role} · LDC`,
      `Church Staff ID: ${staffId}`,
      `Email: ${email || 'Not supplied'}`,
      '',
      `Application Reference: ${reference}`
    ].join('\n');
    return { text:letter, reference, templateCode };
  }
  function currentLetterInputs() {
    return {
      type: $('#hrRequestType')?.value || '',
      date: $('#hrEffectiveDate')?.value || '',
      reason: $('#hrReason')?.value.trim() || '',
      staffId: $('#hrStaffId')?.value.trim() || ''
    };
  }
  function renderLetterDraft(force = false) {
    const type = $('#hrRequestType')?.value || '';
    const panel = $('#hrLetterPreview');
    if (!panel) return;
    if (!['leave','transfer','resignation'].includes(type)) {
      letterDraft = null; panel.hidden = true; return;
    }
    const inputs = currentLetterInputs();
    const fingerprint = JSON.stringify(inputs);
    if (!force && letterDraft?.fingerprint === fingerprint) return;
    const name = applicantName();
    const reference = referenceCode();
    const generated = letterCopy(type, {
      name, date:humanDate(inputs.date), reason:inputs.reason || '[reason and relevant details]',
      staffId:inputs.staffId ? inputs.staffId.toUpperCase() : '[church staff ID]', role:applicantRole(),
      email:profile?.email || user.email || '', reference
    });
    letterDraft = { ...generated, fingerprint };
    $('#hrLetterReference').textContent = reference;
    $('#hrApplicationLetter').textContent = generated.text;
    panel.hidden = false;
  }
  function queueLetterRefresh() {
    clearTimeout(letterTimer);
    letterTimer = setTimeout(() => renderLetterDraft(true), 350);
  }
  function downloadLetter(reference, text) {
    const blob = new Blob([text], { type:'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = url;
    anchor.download = `${String(reference || 'LDC-HR-letter').replace(/[^A-Za-z0-9-]/g,'_')}.txt`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function letterDetails(record) {
    if (!record.application_letter) return '';
    return `<details class="hr-letter-details"><summary>View generated formal letter <span>${esc(record.letter_reference || '')}</span></summary><pre>${esc(record.application_letter)}</pre><div class="hr-actions"><button class="hr-btn secondary" type="button" data-download-letter="${esc(record.id)}">Download letter</button></div></details>`;
  }
  function renderHistory() {
    const target = $('#hrRequestHistory'); if (!target) return;
    target.innerHTML = rows.length ? rows.map(record => `<article class="hr-record"><div class="hr-record-head"><div><h3>${esc(record.request_type[0].toUpperCase()+record.request_type.slice(1))} application</h3><div class="hr-record-meta">Ref: ${esc(String(record.id || '').slice(0,8).toUpperCase())} · Submitted ${esc(fmt(String(record.submitted_at || '').slice(0,10)))} · Staff ID ${esc(record.staff_id_number)}</div></div><span class="hr-badge ${esc(record.status)}">${esc(record.status)}</span></div><div class="hr-details"><div class="hr-detail"><small>Proposed effective date</small><b>${esc(fmt(record.effective_date))}</b></div><div class="hr-detail"><small>Notice period</small><b>${Number(record.notice_period_months)||0} month(s)</b></div><div class="hr-detail"><small>Submitted as</small><b>${esc(record.applicant_role)}</b></div></div>${record.reason ? `<div class="hr-reason">${esc(record.reason)}</div>` : ''}${letterDetails(record)}${record.review_note ? `<div class="hr-notice ${record.status==='rejected'?'warning':''}"><b>G.O. review note:</b> ${esc(record.review_note)}</div>` : ''}</article>`).join('') : '<div class="hr-empty">You have not submitted any HR requests yet.</div>';
  }
  function renderForm() {
    const id = profile?.worker_code || '';
    root.innerHTML = `
      <section class="hr-card"><h2>Applicant information</h2><p class="hr-help">Your identity is read from your signed-in LDC account. Enter your church staff ID number below.</p><div class="hr-grid">
        <label class="hr-field">Full name<input value="${esc(applicantName())}" readonly></label>
        <label class="hr-field">Account email<input value="${esc(profile?.email || user.email)}" readonly></label>
        <label class="hr-field">Account category<input value="${esc(applicantRole())}" readonly></label>
        <label class="hr-field">Church ID number<input id="hrStaffId" value="${esc(id)}" maxlength="80" autocomplete="off" required placeholder="e.g. LDC-000123" ${id?'readonly':''}></label>
      </div></section>
      <section class="hr-card"><h2>Request details</h2><p class="hr-help">Select the request type and proposed effective date. The system applies the minimum notice periods automatically.</p>
        <form id="hrRequestForm"><div class="hr-grid">
          <label class="hr-field">Request type<select name="requestType" id="hrRequestType" required><option value="">Choose request type</option><option value="retirement">Retirement</option><option value="transfer">Transfer</option><option value="leave">Leave</option><option value="resignation">Resignation</option></select></label>
          <label class="hr-field">Proposed effective date<input type="date" name="effectiveDate" id="hrEffectiveDate" min="${minDate(0)}" required></label>
          <label class="hr-field wide" id="hrReasonWrap" hidden>Reason and supporting details<textarea name="reason" id="hrReason" rows="4" maxlength="4000" placeholder="For leave, include the reason, intended duration and proposed resumption date. For transfer, include the reason and preferred branch/location. For resignation, include the reason and handover plan."></textarea><small id="hrReasonHint">A clear explanation is required for leave, transfer and resignation. This information will be included in your formal letter.</small></label>
          <div class="wide" id="hrNotice" hidden></div>
          <label class="hr-check wide" id="hrResignationAck" hidden><input type="checkbox" name="resignationAck" id="hrResignationAckInput"><span>I have read the LDC resignation and handover procedure. I understand that leaving without completing the required notice and handover process may affect eligibility for church-provided retirement or gratuity benefits, subject to my terms of service and applicable law. This acknowledgement does not waive any statutory pension rights.</span></label>
        </div>
        <div class="hr-actions"><button class="hr-btn primary" id="hrSubmitButton" type="submit">Submit request to LDC G.O.</button><button class="hr-btn secondary" type="reset">Clear form</button></div><p id="hrFormFeedback" class="hr-feedback" role="status"></p></form>
      </section>
      <section class="hr-card hr-generated-letter" id="hrLetterPreview" hidden><div class="hr-record-head"><div><h2>Automatically generated formal letter</h2><p class="hr-help">The system selects and shuffles approved wording for this application. Review the letter below before submitting.</p></div><span class="hr-letter-ref" id="hrLetterReference"></span></div><pre id="hrApplicationLetter" class="hr-letter-paper"></pre><div class="hr-actions"><button class="hr-btn secondary" type="button" id="hrRegenerateLetter">Shuffle letter wording</button></div></section>
      <section class="hr-card"><h2>My submitted requests</h2><p class="hr-help">Track decisions made by LDC G.O. Requests remain pending until reviewed.</p><div id="hrRequestHistory"><div class="hr-empty">Loading your requests…</div></div></section>`;

    const type = $('#hrRequestType'), date = $('#hrEffectiveDate'), notice = $('#hrNotice');
    const reasonWrap = $('#hrReasonWrap'), reason = $('#hrReason');
    const ack = $('#hrResignationAck'), ackInput = $('#hrResignationAckInput');
    function updateType() {
      const selected = type.value, months = noticeMonths(selected);
      date.min = minDate(months);
      const needsLetter = ['leave','transfer','resignation'].includes(selected);
      reasonWrap.hidden = !(['leave','transfer','resignation'].includes(selected));
      reason.required = needsLetter;
      ack.hidden = selected !== 'resignation'; ackInput.required = selected === 'resignation';
      notice.hidden = !selected;
      notice.className = 'hr-notice' + (selected === 'resignation' ? ' warning' : '');
      notice.textContent = selected === 'transfer' || selected === 'resignation'
        ? 'Notice requirement: submit at least six months before the proposed effective date. The date is also validated by the server.'
        : selected === 'leave'
          ? 'Notice requirement: submit at least three months before the proposed leave start date. Include the reason, intended duration and proposed resumption date in the supporting details. The date is also validated by the server.'
          : selected === 'retirement'
            ? 'Retirement requests can be submitted here. Confirm your retirement date against your appointment terms and applicable pension requirements.' : '';
      if (selected === 'transfer') reason.placeholder = 'Explain why you are requesting a transfer and include your preferred location or branch.';
      else if (selected === 'resignation') reason.placeholder = 'Explain your reason for resigning and confirm your planned handover arrangements.';
      else if (selected === 'leave') reason.placeholder = 'State the reason for leave, intended duration and proposed resumption date.';
      else reason.placeholder = 'Add any supporting details (optional).';
      renderLetterDraft(true);
    }
    type.addEventListener('change', updateType);
    date.addEventListener('change', () => renderLetterDraft(true));
    reason.addEventListener('input', queueLetterRefresh);
    reason.addEventListener('blur', () => renderLetterDraft(true));
    $('#hrStaffId').addEventListener('change', () => renderLetterDraft(true));
    $('#hrRegenerateLetter').addEventListener('click', () => renderLetterDraft(true));
    $('#hrRequestForm').addEventListener('reset', () => { letterDraft = null; setTimeout(updateType, 0); });

    $('#hrRequestForm').addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('#hrSubmitButton'); button.disabled = true;
      message('Submitting your application securely…');
      try {
        const requestType = type.value, reasonText = reason.value.trim(), effectiveDate = date.value;
        const staffId = $('#hrStaffId').value.trim();
        if (!staffId) throw new Error('Enter your church staff ID number.');
        if (['leave','transfer','resignation'].includes(requestType) && reasonText.length < 10) {
          throw new Error('Provide at least 10 characters explaining your leave, transfer or resignation request.');
        }
        if (requestType === 'resignation' && !ackInput.checked) throw new Error('Please acknowledge the resignation and handover procedure.');
        if (effectiveDate < minDate(noticeMonths(requestType))) throw new Error(`This request requires ${noticeMonths(requestType)} months of advance notice.`);
        renderLetterDraft(false);
        let generatedLetter = letterDraft;
        let submissionError = null;
        const maximumAttempts = ['leave','transfer','resignation'].includes(requestType) ? 12 : 1;
        for (let attempt = 0; attempt < maximumAttempts; attempt++) {
          generatedLetter = letterDraft;
          const result = await client.rpc('submit_ldc_staff_change_request', {
            p_staff_id_number: staffId,
            p_request_type: requestType,
            p_reason: reasonText,
            p_effective_date: effectiveDate,
            p_resignation_policy_ack: ackInput.checked,
            p_application_letter: generatedLetter?.text || null,
            p_letter_reference: generatedLetter?.reference || null,
            p_letter_template_code: generatedLetter?.templateCode || null
          });
          submissionError = result.error;
          if (!submissionError) break;
          const duplicatePattern = /duplicate key|unique constraint|letter_template_code_uidx|letter_reference_uidx|letter_body_uidx/i.test(submissionError.message || '');
          if (!duplicatePattern || attempt === maximumAttempts - 1 || !['leave','transfer','resignation'].includes(requestType)) break;
          message('Selecting a wording combination that has not been used before…');
          renderLetterDraft(true);
        }
        if (submissionError) throw submissionError;
        message(requestType === 'retirement' ? 'Your request has been submitted to LDC G.O. You can track its status below.' : `Your application and generated formal letter (${generatedLetter.reference}) have been submitted to LDC G.O.`);
        $('#hrRequestForm').reset(); await loadHistory();
      } catch (error) {
        const raw = error?.message || 'The request could not be submitted.';
        message(raw.toLowerCase().includes('duplicate') || raw.toLowerCase().includes('unique') ? 'The system could not reserve a new wording combination. Please select “Shuffle letter wording” and submit again.' : raw, true);
      } finally { button.disabled = false; }
    });
  }
  async function loadHistory() {
    const { data, error } = await client.from('ldc_staff_change_requests').select('*').eq('applicant_user_id', user.id).order('submitted_at', { ascending:false });
    if (error) throw error; rows = data || []; renderHistory();
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-download-letter]'); if (!button) return;
    const record = rows.find(item => item.id === button.dataset.downloadLetter);
    if (record?.application_letter) downloadLetter(record.letter_reference, record.application_letter);
  });
  async function start() {
    try {
      client = window.LDC_SUPABASE_CLIENT;
      if (!client) throw new Error('Supabase is not configured. Check Js/supabase-config.js.');
      const { data, error } = await client.auth.getUser();
      if (error || !data?.user) throw new Error('Your LDC login session has expired. Sign in again.');
      user = data.user;
      let saved = {}; try { saved = JSON.parse(localStorage.getItem('latterday_workers_auth_session_v1') || '{}'); } catch (_) {}
      if (saved.portal !== portal || saved.supabaseUserId !== user.id || !(await window.LDC_LIVE_AUTH?.verifySession(saved))) {
        throw new Error('Your signed-in account does not match this request portal. Sign in through the correct Worker or Admin portal.');
      }
      if (portal === 'admin') {
        const { data: admin, error: adminError } = await client.from('admin_members').select('user_id,is_active,is_owner').eq('user_id', user.id).maybeSingle();
        if (adminError) throw adminError;
        if (!admin?.is_active) throw new Error('Only active administrators can use this request form.');
        const { data: worker, error: workerError } = await client.from('workers').select('worker_code,full_name,username,email').eq('id', user.id).maybeSingle();
        if (workerError) throw workerError; profile = worker || {};
      } else {
        const { data: worker, error: workerError } = await client.from('workers').select('worker_code,full_name,username,email,approval_status').eq('id', user.id).maybeSingle();
        if (workerError) throw workerError;
        if (!worker || worker.approval_status !== 'active') throw new Error('Only active workers can submit HR requests.');
        profile = worker;
      }
      renderForm(); await loadHistory();
    } catch (error) {
      root.innerHTML = `<section class="hr-card"><h2>Request access unavailable</h2><div class="hr-notice warning">${esc(error.message || 'Could not verify your account.')}</div><p><a class="hr-back" href="${portal === 'admin' ? 'login.html' : '../Workers/login.html'}">Return to sign in</a></p></section>`;
    }
  }
  start();
})();
