/* LDC portal appearance preference. Shared by worker and administrator pages. */
(() => {
  'use strict';
  const KEY = 'ldc-portal-theme';
  const valid = value => value === 'dark' ? 'dark' : 'light';
  const read = () => {
    try { return valid(localStorage.getItem(KEY) || 'light'); }
    catch (_) { return 'light'; }
  };
  const updateButton = () => {
    const theme = valid(document.documentElement.dataset.ldcTheme || read());
    document.querySelectorAll('[data-ldc-theme-toggle]').forEach(button => {
      const dark = theme === 'dark';
      const label = button.querySelector('[data-ldc-theme-label]');
      const icon = button.querySelector('[data-ldc-theme-icon]');
      if (label) label.textContent = dark ? 'Light theme' : 'Dark theme';
      if (icon) icon.textContent = dark ? '☀' : '☾';
      button.setAttribute('aria-pressed', String(dark));
      button.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      button.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
    });
  };
  const apply = value => {
    const theme = valid(value);
    document.documentElement.dataset.ldcTheme = theme;
    if (document.body) document.body.dataset.ldcTheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#111827' : '#172847');
    updateButton();
  };
  apply(read());
  document.addEventListener('click', event => {
    const button = event.target.closest && event.target.closest('[data-ldc-theme-toggle]');
    if (!button) return;
    const next = valid(document.documentElement.dataset.ldcTheme) === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (_) { /* Theme remains active for this page. */ }
    apply(next);
  });
  document.addEventListener('DOMContentLoaded', updateButton, { once: true });
  window.addEventListener('storage', event => {
    if (event.key === KEY) apply(event.newValue);
  });
})();
