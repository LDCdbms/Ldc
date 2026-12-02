/* Public LDC photo albums. Only published records are rendered. */
(() => {
  'use strict';
  const BUCKET = 'ldc-photo-albums';
  const CATEGORIES = [
    { key: 'ministers_councils', label: 'Ministers Councils', description: 'Photographs of the LDC Ministers Councils.' },
    { key: 'officiating_ministers_section_one', label: 'Officiating Ministers (Section One)', description: 'Photographs of the officiating ministers in Section One.' },
    { key: 'officiating_ministers_section_two', label: 'Officiating Ministers (Section Two)', description: 'Photographs of the officiating ministers in Section Two.' },
    { key: 'ldc_president_founder', label: 'LDC PRESIDENT (FOUNDER)', description: 'Official portrait of the LDC President and Founder.', featured: true },
    { key: 'ldc_general_overseer', label: 'LDC (GENERAL OVERSEER)', description: 'Official portrait of the LDC General Overseer.', featured: true }
  ];
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const category = CATEGORIES.find(item => item.key === document.body.dataset.albumCategory);

  function cardMarkup(row, client) {
    const url = row.image_path ? client.storage.from(BUCKET).getPublicUrl(row.image_path).data?.publicUrl : '';
    if (!url) return '';
    return `<article class="ldc-photo-card ${category?.featured ? 'is-featured' : ''}">
      <a class="ldc-photo-image-link" href="${esc(url)}" target="_blank" rel="noopener" aria-label="View full photograph of ${esc(row.person_name)}">
        <img src="${esc(url)}" alt="${esc(row.person_name)}${row.office_role ? ` — ${esc(row.office_role)}` : ''}" loading="lazy" decoding="async">
        <span class="ldc-photo-zoom" aria-hidden="true">↗</span>
      </a>
      <div class="ldc-photo-caption"><h2>${esc(row.person_name)}</h2><p>${esc(row.office_role)}</p></div>
    </article>`;
  }

  async function loadAlbum() {
    const grid = $('#ldcPhotoAlbumGrid');
    const status = $('#ldcPhotoAlbumStatus');
    const client = window.LDC_SUPABASE_CLIENT;
    if (!grid) return;
    if (!category) {
      grid.innerHTML = '<p class="ldc-album-empty">This album category could not be found.</p>';
      return;
    }
    if (!client) {
      grid.innerHTML = '<p class="ldc-album-empty">The photo album service is not available at the moment. Please try again later.</p>';
      return;
    }
    try {
      const pageSize = 500;
      let offset = 0;
      const rows = [];
      while (true) {
        const { data, error } = await client.from('ldc_photo_album_items')
          .select('id,category_key,person_name,office_role,image_path,sort_order,created_at')
          .eq('category_key', category.key)
          .eq('is_published', true)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        const page = data || [];
        rows.push(...page.filter(row => row.image_path));
        if (page.length < pageSize) break;
        offset += pageSize;
      }
      grid.innerHTML = rows.length
        ? rows.map(row => cardMarkup(row, client)).join('')
        : '<div class="ldc-album-empty"><span aria-hidden="true">▧</span><h2>No photographs published yet</h2><p>Published photographs for this album will appear here.</p></div>';
      if (status) status.textContent = rows.length === 1 ? '1 published photo' : `${rows.length} published photos`;
    } catch (error) {
      console.warn('LDC public photo album could not be loaded:', error);
      grid.innerHTML = '<div class="ldc-album-empty"><h2>Album temporarily unavailable</h2><p>Please refresh this page in a little while.</p></div>';
      if (status) status.textContent = 'Unable to load photos';
    }
  }

  function setup() {
    if (!category) return;
    document.title = `${category.label} | LDC Photo Albums`;
    const title = $('#ldcPhotoAlbumTitle');
    const description = $('#ldcPhotoAlbumDescription');
    if (title) title.textContent = category.label;
    if (description) description.textContent = category.description;
    document.body.classList.toggle('ldc-photo-album-featured', !!category.featured);
    loadAlbum();
    window.addEventListener('focus', loadAlbum);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadAlbum(); });
    window.setInterval(() => { if (document.visibilityState === 'visible') loadAlbum(); }, 45000);
    try {
      window.LDC_SUPABASE_CLIENT?.channel(`ldc-public-album-${category.key}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ldc_photo_album_items', filter: `category_key=eq.${category.key}` }, loadAlbum)
        .subscribe();
    } catch (_) { /* Focus and interval refresh are the fallback. */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, { once: true });
  else setup();
})();
