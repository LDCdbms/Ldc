/*
 * LDC Officiating Ministers bulk uploader.
 * Images are selected locally by an authorized administrator and uploaded
 * directly to Supabase Storage. No photo file is requested from the website
 * assets folder or hosted in the GitHub repository.
 */
(() => {
  'use strict';

  const BUCKET = 'ldc-photo-albums';
  const STORAGE_REVISION = 'enhanced-20261202';
  const CATEGORY_OPTIONS = {
    officiating_ministers_section_one: {
      label: 'Officiating Ministers (Section One)',
      href: '../photo-album-officiating-ministers-section-one.html'
    },
    officiating_ministers_section_two: {
      label: 'Officiating Ministers (Section Two)',
      href: '../photo-album-officiating-ministers-section-two.html'
    }
  };

  // Captions and names are transcribed from the supplied printed page.
  const ITEMS = [
    ['01-a-david.jpg','A. David','Deaconess'],
    ['02-omopeloye-timothy.jpg','Omopeloye Timothy','Evangelist'],
    ['03-mabel-eyika.jpg','Mabel Eyika','Deaconess'],
    ['04-tunde-adediran.jpg','Tunde Adediran','Evangelist'],
    ['05-hannah-aroge.jpg','Hannah Aroge','Evangelist'],
    ['06-florence-edward.jpg','Florence Edward','Deaconess'],
    ['07-sarah-arikora.jpg','Sarah Arikora','Deaconess'],
    ['08-alice-giwa.jpg','Alice Giwa','Deaconess'],
    ['09-magaret-obaniyi.jpg','Magaret Obaniyi','Deaconess'],
    ['10-christianah-kolawole.jpg','Christianah Kolawole','Deaconess'],
    ['11-umaru-elizabeth.jpg','Umaru Elizabeth','Deaconess'],
    ['12-rachael-alabi.jpg','Rachael Alabi','Deaconess'],
    ['13-a-ibrahim.jpg','A. Ibrahim','Lady/Evangelist'],
    ['14-mercy-solomon.jpg','Mercy Solomon','Lady/Evangelist'],
    ['15-helen-salami.jpg','Helen Salami','Deaconess'],
    ['16-d-akpana.jpg','D. Akpana','Elder'],
    ['17-caroline-balogun.jpg','Caroline Balogun','Evangelist'],
    ['18-oyejemi-johnson.jpg','Oyejemi Johnson','Pastor'],
    ['19-oyeyemi-eunice.jpg','Oyeyemi Eunice','Deaconess'],
    ['20-paul-omotayo.jpg','Paul Omotayo','Pastor']
  ].map((row, index) => ({ sequence: index + 1, filename: row[0], person_name: row[1], office_role: row[2] }));

  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const status = message => { const el = $('#importStatus'); if (el) el.textContent = message; };
  const selectedFiles = new Map();
  const objectUrls = new Set();
  let busy = false;
  let sessionReady = false;

  function revokePreviews() {
    objectUrls.forEach(url => URL.revokeObjectURL(url));
    objectUrls.clear();
  }

  function collectLocalFiles() {
    selectedFiles.clear();
    const inputs = [$('#photoFiles'), $('#photoFolder')].filter(Boolean);
    inputs.forEach(input => Array.from(input.files || []).forEach(file => {
      const key = file.name.toLowerCase();
      if (/\.jpe?g$/i.test(file.name) && !selectedFiles.has(key)) selectedFiles.set(key, file);
    }));
    renderPreview();
    updateReadyState();
  }

  function renderPreview() {
    revokePreviews();
    const grid = $('#portraitGrid');
    if (!grid) return;
    grid.innerHTML = ITEMS.map(item => {
      const file = selectedFiles.get(item.filename.toLowerCase());
      let preview = '<div class="portrait-placeholder">Select photo file</div>';
      if (file) {
        const url = URL.createObjectURL(file);
        objectUrls.add(url);
        preview = `<img src="${url}" alt="${escapeHtml(item.person_name)}" loading="lazy">`;
      }
      return `<article class="portrait-card ${file ? 'is-selected' : 'is-missing'}">${preview}<div class="portrait-caption"><b>${String(item.sequence).padStart(2,'0')}. ${escapeHtml(item.person_name)}</b><small>${escapeHtml(item.office_role)}</small><em>${file ? 'Photo selected' : 'Photo not selected'}</em></div></article>`;
    }).join('');
  }

  function updateReadyState() {
    const missing = ITEMS.filter(item => !selectedFiles.has(item.filename.toLowerCase()));
    const summary = $('#selectionSummary');
    if (summary) {
      if (!missing.length) {
        summary.className = 'selection-summary full-width ready';
        summary.textContent = 'All 20 matching enhanced photos are selected and ready for direct upload to Supabase.';
      } else {
        summary.className = 'selection-summary full-width';
        const names = missing.map(item => item.filename).join(', ');
        summary.textContent = `${selectedFiles.size} of 20 matching photos selected. Still needed: ${names}`;
      }
    }
    const button = $('#startImport');
    if (button) button.disabled = busy || !sessionReady || missing.length > 0 || !$('#confirmApproved')?.checked;
  }

  function addLog(message, kind = 'ok') {
    const log = $('#importLog');
    if (!log) return;
    const line = document.createElement('div');
    line.className = kind;
    line.textContent = message;
    log.appendChild(line);
  }

  function setProgress(done, total) {
    const percentage = total ? Math.round(done / total * 100) : 0;
    const bar = $('#progressBar');
    if (bar) bar.style.width = `${percentage}%`;
    status(`${done} of ${total} photographs uploaded and saved (${percentage}%).`);
  }

  async function getSignedInUser(client) {
    const { data, error } = await client.auth.getUser();
    if (error) throw new Error(`Could not verify the administrator session: ${error.message}`);
    if (!data?.user) throw new Error('No active Supabase session was found. Sign in to the Admin Portal, then reopen this import page.');
    return data.user;
  }

  async function findExistingCard(client, newPath, oldPath) {
    const current = await client.from('ldc_photo_album_items').select('id,image_path').eq('image_path', newPath).maybeSingle();
    if (current.error) throw new Error(`Could not check the current photo card: ${current.error.message}`);
    if (current.data) return current.data;
    const previous = await client.from('ldc_photo_album_items').select('id,image_path').eq('image_path', oldPath).maybeSingle();
    if (previous.error) throw new Error(`Could not check the earlier imported photo card: ${previous.error.message}`);
    return previous.data || null;
  }

  async function uploadOne(client, user, item, file, categoryKey) {
    const oldPath = `printed-directory-page-06/${item.filename}`;
    const newPath = `printed-directory-page-06/${STORAGE_REVISION}/${item.filename}`;
    const existing = await findExistingCard(client, newPath, oldPath);

    // Every run uploads the selected local file bytes to Supabase. upsert=true
    // replaces an existing object at the same revision path without duplicates.
    const upload = await client.storage.from(BUCKET).upload(newPath, file, {
      cacheControl: '3600',
      contentType: 'image/jpeg',
      upsert: true
    });
    if (upload.error) throw new Error(`Direct Supabase Storage upload failed for ${item.person_name}: ${upload.error.message || upload.error}`);

    const now = new Date().toISOString();
    const payload = {
      category_key: categoryKey,
      person_name: item.person_name,
      office_role: item.office_role,
      image_path: newPath,
      is_published: true,
      sort_order: -200 + item.sequence,
      updated_by: user.id,
      updated_at: now
    };

    if (existing?.id) {
      const updated = await client.from('ldc_photo_album_items').update(payload).eq('id', existing.id).select('id').single();
      if (updated.error) throw new Error(`Image was stored, but the photo card for ${item.person_name} could not be updated: ${updated.error.message}`);
      if (existing.image_path && existing.image_path !== newPath) {
        // Cleanup of the old object is best-effort after the card points to the new one.
        const removed = await client.storage.from(BUCKET).remove([existing.image_path]);
        if (removed.error) console.warn('Old LDC album image cleanup warning:', removed.error.message);
      }
      return 'uploaded to Supabase and existing card updated/published';
    }

    const inserted = await client.from('ldc_photo_album_items').insert({ ...payload, created_by: user.id }).select('id').single();
    if (inserted.error) {
      // Leave the object in place so a retry can safely upsert it and finish the row.
      throw new Error(`Image was stored, but its photo card could not be created: ${inserted.error.message}`);
    }
    return 'uploaded to Supabase and published';
  }

  async function startImport() {
    if (busy) return;
    if (!$('#confirmApproved')?.checked) {
      status('Confirm that the photographs, names and ministry roles are approved for publication before importing.');
      return;
    }
    const missing = ITEMS.filter(item => !selectedFiles.has(item.filename.toLowerCase()));
    if (missing.length) {
      status(`Select all 20 matching JPG files first. ${missing.length} file(s) are missing.`);
      updateReadyState();
      return;
    }
    const client = window.LDC_SUPABASE_CLIENT;
    if (!client) {
      status('The LDC Supabase client is not configured. Check Js/supabase-config.js and redeploy the website.');
      return;
    }

    busy = true;
    const button = $('#startImport');
    button.disabled = true;
    button.textContent = 'Uploading directly to Supabase…';
    $('#importLog').innerHTML = '';
    $('#importComplete').hidden = true;
    $('#progressBar').style.width = '0%';
    let successful = 0;
    const failures = [];

    try {
      const user = await getSignedInUser(client);
      const categoryKey = $('#destinationCategory').value;
      const category = CATEGORY_OPTIONS[categoryKey];
      if (!category) throw new Error('Choose one of the two officiating-minister album sections.');
      status(`Authenticated. Uploading enhanced photos directly into the ${BUCKET} Supabase Storage bucket…`);

      for (let index = 0; index < ITEMS.length; index += 1) {
        const item = ITEMS[index];
        try {
          const file = selectedFiles.get(item.filename.toLowerCase());
          const result = await uploadOne(client, user, item, file, categoryKey);
          successful += 1;
          addLog(`${item.sequence}. ${item.person_name} — ${result}.`, 'ok');
        } catch (error) {
          failures.push({ item, error });
          addLog(`${item.sequence}. ${item.person_name} — ${error.message || error}`, 'bad');
        }
        setProgress(index + 1, ITEMS.length);
      }

      const destinationLink = $('#openDestination');
      if (destinationLink) {
        destinationLink.href = category.href;
        destinationLink.textContent = `Open ${category.label}`;
      }
      if (successful === ITEMS.length) {
        status(`Complete: all ${successful} photos are stored in Supabase and published in ${category.label}. No photo files were served from GitHub.`);
        $('#importComplete').hidden = false;
      } else {
        status(`${successful} of ${ITEMS.length} photographs were published. ${failures.length} failed. Correct the reported issue and retry; completed cards will be updated rather than duplicated.`);
        $('#importComplete').hidden = successful === 0;
      }
    } catch (error) {
      status(error.message || 'The import could not start.');
      addLog(error.message || String(error), 'bad');
    } finally {
      busy = false;
      button.textContent = failures.length ? 'Retry failed photos / update all 20' : 'Run import again / verify all 20';
      updateReadyState();
    }
  }

  async function init() {
    $('#photoFiles')?.addEventListener('change', collectLocalFiles);
    $('#photoFolder')?.addEventListener('change', collectLocalFiles);
    $('#confirmApproved')?.addEventListener('change', updateReadyState);
    $('#startImport')?.addEventListener('click', startImport);
    $('#destinationCategory')?.addEventListener('change', () => {
      const category = CATEGORY_OPTIONS[$('#destinationCategory').value];
      const link = $('#openDestination');
      if (link && category) link.href = category.href;
    });

    renderPreview();
    const client = window.LDC_SUPABASE_CLIENT;
    if (!client) {
      status('The shared Supabase client is not configured. Check Js/supabase-config.js and redeploy the website.');
      updateReadyState();
      return;
    }
    try {
      const { data, error } = await client.auth.getUser();
      if (error || !data?.user) {
        status('Sign in through the Admin Portal as Admin Owner 1 or a Photo Albums Administrator, then reopen this page.');
        sessionReady = false;
      } else {
        sessionReady = true;
        status('Secure Supabase session detected. Select the 20 local JPG photos to continue. Upload permission is checked by Supabase policies.');
      }
    } catch (error) {
      status(`Could not verify your Supabase session: ${error.message || error}`);
      sessionReady = false;
    }
    updateReadyState();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
