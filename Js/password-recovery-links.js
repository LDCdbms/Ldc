/* Optional injection helper for the existing root sign-in page.
 * Add <script src="Js/password-recovery-links.js"></script> before </body> in index.html.
 */
(() => {
  'use strict';
  function addLink(formId) {
    const form = document.getElementById(formId);
    if (!form || form.querySelector('.password-recovery-inline')) return;
    const password = form.querySelector('input[type="password"]');
    if (!password) return;
    const line = document.createElement('p');
    line.className = 'password-recovery-inline';
    line.style.cssText = 'margin:.35rem 0 .9rem;text-align:right;font-size:.92rem';
    const link = document.createElement('a');
    link.href = new URL('password-recovery.html', document.baseURI).toString();
    link.textContent = 'Forgot your password?';
    link.style.cssText = 'color:#4b2a76;font-weight:700;text-decoration:none';
    line.appendChild(link);
    const label = password.closest('label');
    (label || password).insertAdjacentElement('afterend', line);
  }
  const run = () => { addLink('loginForm'); addLink('adminLoginForm'); addLink('workerLoginForm'); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
})();
