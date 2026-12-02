/* Shared published-only LDC photo gallery for workers, administrators and visitors. */
(() => {
  'use strict';

  const BUCKET = 'ldc-photo-albums';
  const PAGE_SIZE = 500;
  const CATEGORIES = [
    { key: 'ministers_councils', label: 'Ministers Councils', description: 'Photographs of the LDC Ministers Councils.', href: 'photo-album-ministers-councils.html' },
    { key: 'officiating_ministers_section_one', label: 'Officiating Ministers (Section One)', description: 'Photographs of the officiating ministers in Section One.', href: 'photo-album-officiating-ministers-section-one.html' },
    { key: 'officiating_ministers_section_two', label: 'Officiating Ministers (Section Two)', description: 'Photographs of the officiating ministers in Section Two.', href: 'photo-album-officiating-ministers-section-two.html' },
    { key: 'ldc_president_founder', label: 'LDC PRESIDENT (FOUNDER)', description: 'Official LDC President and Founder photographs.', href: 'photo-album-ldc-president-founder.html', featured: true },
    { key: 'ldc_general_overseer', label: 'LDC (GENERAL OVERSEER)', description: 'Official LDC General Overseer photographs.', href: 'photo-album-ldc-general-overseer.html', featured: true }
  ];

  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  let loading = false;
  let queuedRefresh = false;
  let liveChannel = null;

  function publicImageUrl(client, imagePath) {
    if (!imagePath) return '';
    const result = client.storage.from(BUCKET).getPublicUrl(imagePath);
    return result?.data?.publicUrl || '';
  }

  function cardMarkup(row, client, category) {
    const url = publicImageUrl(client, row.image_path);
    if (!url) return '';
    const featured = category.featured ? ' is-featured' : '';
    const office = row.office_role ? ` — ${row.office_role}` : '';
    return `<article class="ldc-photo-card${featured}">
      <a class="ldc-photo-image-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open full photograph of ${esc(row.person_name)}">
        <img src="${esc(url)}" alt="${esc(row.person_name)}${esc(office)}" loading="lazy" decoding="async">
        <span class="ldc-photo-zoom" aria-hidden="true">↗</span>
      </a>
      <div class="ldc-photo-caption"><h2>${esc(row.person_name)}</h2><p>${esc(row.office_role)}</p></div>
    </article>`;
  }

  function renderQuickNav(counts) {
    const target = $('#ldcGalleryQuickNav');
    if (!target) return;
    target.innerHTML = CATEGORIES.map(category => {
      const count = counts[category.key] || 0;
      return `<a class="ldc-gallery-chip" href="#${category.key}"><span>${esc(category.label)}</span><b>${count}</b></a>`;
    }).join('');
  }

  function renderSections(rows, client) {
    const target = $('#ldcGallerySections');
    if (!target) return;
    const counts = Object.fromEntries(CATEGORIES.map(category => [category.key, 0]));
    rows.forEach(row => { if (Object.prototype.hasOwnProperty.call(counts, row.category_key)) counts[row.category_key] += 1; });
    renderQuickNav(counts);

    target.innerHTML = CATEGORIES.map(category => {
      const categoryRows = rows.filter(row => row.category_key === category.key && row.image_path);
      const cards = categoryRows.map(row => cardMarkup(row, client, category)).join('');
      const gridContent = cards || `<div class="ldc-album-empty"><span aria-hidden="true">▧</span><h2>No photographs published yet</h2><p>Approved photographs for this category will appear here after an administrator publishes them.</p></div>`;
      return `<section class="ldc-gallery-section ${category.featured ? 'ldc-gallery-featured' : ''}" id="${esc(category.key)}">
        <div class="ldc-gallery-section-head">
          <div><span class="ldc-gallery-section-kicker">LDC PHOTO ALBUM</span><h2>${esc(category.label)}</h2><p>${esc(category.description)}</p></div>
          <a href="${esc(category.href)}">Open album ↗</a>
        </div>
        <div class="ldc-photo-grid ldc-gallery-grid">${gridContent}</div>
      </section>`;
    }).join('');

    const countTarget = $('#ldcGalleryCount');
    if (countTarget) {
      const total = rows.filter(row => row.image_path).length;
      countTarget.textContent = `${total.toLocaleString()} published photograph${total === 1 ? '' : 's'} across ${CATEGORIES.length} albums`;
    }
  }

  async function readAllPublishedRows(client) {
    const rows = [];
    let offset = 0;
    while (true) {
      const { data, error } = await client.from('ldc_photo_album_items')
        .select('id,category_key,person_name,office_role,image_path,sort_order,created_at')
        .eq('is_published', true)
        .order('category_key', { ascending: true })
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      const page = data || [];
      rows.push(...page.filter(row => CATEGORIES.some(category => category.key === row.category_key)));
      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return rows;
  }

  async function loadGallery() {
    if (loading) { queuedRefresh = true; return; }
    loading = true;
    const status = $('#ldcGalleryStatus');
    const client = window.LDC_SUPABASE_CLIENT;
    try {
      if (!client) throw new Error('The shared photo service is not configured on this website. Check the Supabase URL and publishable/anon key in Js/supabase-config.js.');
      const rows = await readAllPublishedRows(client);
      renderSections(rows, client);
      if (status) status.textContent = `Last refreshed ${new Date().toLocaleTimeString()}. Only published photographs are shown.`;
    } catch (error) {
      console.warn('LDC published photo gallery could not be loaded:', error);
      const target = $('#ldcGallerySections');
      if (target) target.innerHTML = `<section class="ldc-gallery-error"><b>Photo gallery could not be loaded</b><p>Check that the LDC photo-albums database migration has been applied and that the published-photo read policy is active.</p><small>${esc(error?.message || 'Unknown gallery error')}</small><button id="ldcGalleryTryAgain" type="button" class="ldc-gallery-refresh">Try again</button></section>`;
      if (status) status.textContent = 'Unable to load photographs.';
      $('#ldcGalleryTryAgain')?.addEventListener('click', loadGallery, { once: true });
      const countTarget = $('#ldcGalleryCount');
      if (countTarget) countTarget.textContent = 'Gallery unavailable';
    } finally {
      loading = false;
      if (queuedRefresh) {
        queuedRefresh = false;
        loadGallery();
      }
    }
  }

  function startLiveRefresh() {
    if (window.__LDC_PHOTO_GALLERY_LIVE) return;
    window.__LDC_PHOTO_GALLERY_LIVE = true;
    const refresh = () => { if (document.visibilityState === 'visible') loadGallery(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.setInterval(refresh, 45000);
    try {
      liveChannel = window.LDC_SUPABASE_CLIENT?.channel('ldc-published-photo-gallery')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ldc_photo_album_items' }, refresh)
        .subscribe();
    } catch (error) {
      console.warn('Live photo gallery updates are not available; periodic refresh remains enabled.', error);
    }
  }

  function setup() {
    $('#ldcGalleryRefresh')?.addEventListener('click', loadGallery);
    loadGallery();
    startLiveRefresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, { once: true });
  else setup();
})();
