/* Ensures recovery links are present even when the Admin Portal sign-in form
   is rendered dynamically by admin-portal.js. This does not handle credentials. */
(() => {
  'use strict';
  const isAdminPath = /\/Admin\//i.test(window.location.pathname);
  const recoveryHref = isAdminPath ? '../password-recovery.html' : 'password-recovery.html';

  function addRecoveryLink(form) {
    if (!form || form.querySelector('.password-recovery-inline')) return;
    const password = form.querySelector('input[type="password"]');
    if (!password) return;
    const row = document.createElement('p');
    row.className = 'password-recovery-inline';
    const link = document.createElement('a');
    link.href = recoveryHref;
    link.textContent = 'Forgot password?';
    row.appendChild(link);
    const label = password.closest('label, .field');
    (label || password).insertAdjacentElement('afterend', row);
  }

  function addPasswordToggle(form) {
    if (!form) return;
    const input = form.querySelector('input[data-password-toggle="ready"]') || form.querySelector('input[type="password"]');
    if (!input || input.dataset.passwordToggle === 'ready') return;
    const wrapper = document.createElement('span');
    wrapper.className = 'login-password-wrap';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
    input.dataset.passwordToggle = 'ready';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'login-password-toggle';
    toggle.textContent = 'Show';
    toggle.setAttribute('aria-label', 'Show password');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      toggle.textContent = reveal ? 'Hide' : 'Show';
      toggle.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      toggle.setAttribute('aria-pressed', reveal ? 'true' : 'false');
      input.focus();
    });
    wrapper.appendChild(toggle);
  }

  function updateTabs() {
    document.querySelectorAll('.auth-tabs .tab[data-tab]').forEach((tab) => {
      tab.setAttribute('aria-selected', tab.classList.contains('active') ? 'true' : 'false');
    });
  }

  function scan() {
    ['loginForm', 'adminLoginForm'].forEach((id) => {
      const form = document.getElementById(id);
      addRecoveryLink(form);
      addPasswordToggle(form);
    });
    updateTabs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scan, { once: true });
  } else {
    scan();
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('.auth-tabs .tab[data-tab]')) {
      window.setTimeout(updateTabs, 0);
    }
  });

  if ('MutationObserver' in window) {
    const observer = new MutationObserver(scan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
