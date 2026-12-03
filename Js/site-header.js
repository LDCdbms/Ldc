/* Shared public-site header and route navigation for LDC. */
(() => {
  'use strict';
  const SCRIPT_URL = document.currentScript?.src || '';
  const DEFAULT_LOGO = SCRIPT_URL ? new URL('../assets/church-logo.jpg', SCRIPT_URL).href : 'assets/church-logo.jpg';
  const svg = {
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>',
    worker: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1.5a6.5 6.5 0 0 1 13 0V20zM17 4.5a3.5 3.5 0 0 1 0 7M18 14a5 5 0 0 1 3.5 4.8V20h-3"/></svg>',
    admin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 6v5.5c0 4.6-3.1 7.8-8 9.5-4.9-1.7-8-4.9-8-9.5V6z"/><path d="m9 12 2 2 4-4"/></svg>',
    attendance: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="17" rx="2"/><path d="M8 2.5v4M16 2.5v4M3 9h18M8 14l2.2 2.2L16 11.5"/></svg>',
    contact: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="m4 7 8 6 8-6"/></svg>',
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 23.5 12a31 31 0 0 0-.5-4.8ZM9.7 15.4V8.6l6 3.4z"/></svg>'
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeUrl = value => {
    const v = String(value || '').trim();
    if (!v) return '';
    try { const url = new URL(v); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
    catch (_) { return ''; }
  };

  function render(root) {
    if (!root || root.dataset.ldcHeaderReady === 'true') return;
    root.dataset.ldcHeaderReady = 'true';
    const base = root.dataset.base || '';
    const current = root.dataset.current || '';
    const isPortal = root.dataset.portalHeader === 'true';
    const links = [
      {key:'home', label:'Home', href:`${base}index.html`, icon:svg.home},
      {key:'worker', label:'Worker Portal', href:`${base}index.html#authView`, icon:svg.worker},
      {key:'admin', label:'Admin Portal', href:`${base}Admin/login.html`, icon:svg.admin},
      {key:'attendance', label:'Church Attendance', href:`${base}church-attendance.html`, icon:svg.attendance},
      {key:'contact', label:'Contact', href:`${base}index.html#ldcGlobalFooter`, icon:svg.contact}
    ];
    root.classList.add('ldc-site-header');
    root.innerHTML = `<div class="ldc-header-inner">
      <a class="ldc-header-brand" href="${esc(base)}index.html" aria-label="The Latter Day Church of Christ home">
        <img src="${esc(DEFAULT_LOGO)}" alt="The Latter Day Church of Christ logo">
        <span class="ldc-header-brand-copy"><strong>The Latter Day Church of Christ</strong><small>Faith · Service · Accountability</small></span>
      </a>
      <button class="ldc-header-menu-toggle" type="button" aria-label="Open website navigation" aria-controls="ldcPublicSiteNav" aria-expanded="false">${svg.menu}</button>
      <nav class="ldc-header-nav" id="ldcPublicSiteNav" aria-label="Main website navigation">
        ${links.map(link => `<a class="ldc-header-link" href="${esc(link.href)}" data-ldc-nav="${link.key}" ${link.key===current?'aria-current="page"':''}>${link.icon}<span>${link.label}</span></a>`).join('')}
      </nav>
      <div class="ldc-header-actions">
        <a class="ldc-header-youtube" data-ldc-header-youtube href="#" target="_blank" rel="noopener noreferrer" aria-label="Visit our YouTube channel" title="YouTube" hidden>${svg.youtube}</a>
        ${isPortal ? `<div class="ldc-header-portal-actions"><button id="dashboardMenuBtn" class="dashboard-menu-btn hidden" type="button" aria-controls="dashboardSideNav" aria-expanded="false">☰ <span>Menu</span></button><span id="sessionName" class="session-name hidden"></span><button id="logoutBtn" class="ghost hidden">Log out</button></div>` : ''}
      </div>
    </div>`;
    const menuButton = root.querySelector('.ldc-header-menu-toggle');
    const nav = root.querySelector('#ldcPublicSiteNav');
    const closeMenu = () => { nav?.classList.remove('is-open'); menuButton?.setAttribute('aria-expanded','false'); menuButton?.setAttribute('aria-label','Open website navigation'); };
    menuButton?.addEventListener('click', () => {
      const open = menuButton.getAttribute('aria-expanded') !== 'true';
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close website navigation' : 'Open website navigation');
      nav?.classList.toggle('is-open', open);
    });
    nav?.addEventListener('click', event => {
      const anchor = event.target.closest('a[data-ldc-nav]');
      if (!anchor) return;
      closeMenu();
      const isIndexPage = location.pathname.endsWith('/index.html') || location.pathname === '/';
      if (anchor.dataset.ldcNav === 'worker' && isIndexPage) {
        event.preventDefault();
        document.querySelector('[data-tab="login"]')?.click();
        document.getElementById('authView')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth', block:'start'});
      }
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); }, {once:false});
    updateYoutube();
  }

  function updateYoutube(settings) {
    const shared = settings || window.LDC_SHARED_FOOTER_SETTINGS || {};
    const url = safeUrl(shared.youtubeUrl);
    document.querySelectorAll('[data-ldc-header-youtube]').forEach(link => {
      if (url) { link.href = url; link.hidden = false; }
      else { link.removeAttribute('href'); link.hidden = true; }
    });
  }
  function init() { document.querySelectorAll('[data-ldc-site-header]').forEach(render); updateYoutube(); }
  window.LDCSiteHeader = {mount:init, updateYoutube};
  window.addEventListener('ldc:footer-settings-loaded', event => updateYoutube(event.detail));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true}); else init();
})();
