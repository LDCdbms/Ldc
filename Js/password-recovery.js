/* LDC password recovery flow — Supabase Auth v2.
 * A reset form is unlocked only by a verified recovery callback, never by an
 * unrelated pre-existing sign-in session. No password is stored in browser storage.
 */
(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const supabase = window.LDC_SUPABASE_CLIENT;
  const page = document.body?.dataset?.authPage;
  const SESSION_KEY = 'latterday_workers_auth_session_v1';

  function feedback(element, message, isError = false) {
    if (!element) return;
    element.textContent = message;
    element.className = `ldc-auth-feedback ${isError ? 'error' : 'success'}`;
    element.setAttribute('role', 'status');
    element.setAttribute('aria-live', 'polite');
  }

  function messageForError(error) {
    const raw = String(error?.message || error || '');
    const lower = raw.toLowerCase();
    if (/redirect.*(not allowed|allow.?list|whitelist)|not in.*redirect/i.test(raw)) {
      return 'The password-reset return address is not approved in Supabase. In Authentication → URL Configuration, add https://ldc.ldcdbms.workers.dev/password-reset.html?recovery=1 to Redirect URLs, then try again.';
    }
    if (/email address not authorized|email_address_not_authorized/i.test(raw)) {
      return 'Supabase is blocking this email recipient. Configure a custom SMTP provider in Supabase Authentication → SMTP Settings; the built-in test email service only sends to project team addresses.';
    }
    if (/over_email_send_rate_limit|email rate limit exceeded|rate limit/i.test(raw)) {
      return 'Supabase has reached its email sending limit. Wait before trying again, or configure a custom SMTP provider and adjust the Auth email rate limit.';
    }
    if (/smtp|mail.*(send|deliver)|email.*(send|deliver)/i.test(raw)) {
      return `Supabase could not send the recovery email: ${raw}`;
    }
    if (/invalid.*(otp|token)|expired|already.*used|flow state.*not found/i.test(raw)) {
      return 'This password-reset link is invalid, expired, or has already been used. Return to Forgot Password and request a fresh link.';
    }
    return raw || 'The password-recovery request could not be completed. Please try again.';
  }

  function urlParams() {
    const query = new URLSearchParams(window.location.search || '');
    const hash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    return { query, hash };
  }

  function callbackError() {
    const { query, hash } = urlParams();
    const code = query.get('error_code') || hash.get('error_code') || query.get('error') || hash.get('error');
    const description = query.get('error_description') || hash.get('error_description');
    if (!code && !description) return '';
    return messageForError(description || code);
  }

  if (!supabase?.auth) {
    const text = 'Password recovery is not connected. Confirm that Supabase project URL and publishable/anon key are configured in Js/supabase-config.js, and that the Supabase client scripts load before this page script.';
    if (page === 'request') feedback($('#recoveryFeedback'), text, true);
    if (page === 'reset') feedback($('#resetLinkState'), text, true);
    return;
  }

  if (page === 'request') {
    const form = $('#recoveryRequestForm');
    const output = $('#recoveryFeedback');
    const emailInput = form?.querySelector('input[name="email"]');
    if (!form || !emailInput) return;

    const presetEmail = new URLSearchParams(window.location.search).get('email');
    if (presetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(presetEmail)) {
      emailInput.value = presetEmail.trim().toLowerCase();
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = String(emailInput.value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        feedback(output, 'Enter the valid email address registered to your LDC account.', true);
        emailInput.focus();
        return;
      }

      const button = form.querySelector('button[type="submit"]');
      if (button) {
        button.disabled = true;
        button.textContent = 'Sending…';
      }
      feedback(output, 'Submitting your secure recovery request…');

      try {
        const redirect = new URL('./password-reset.html', window.location.href);
        redirect.searchParams.set('recovery', '1');
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: redirect.toString()
        });
        if (error) throw error;

        // Supabase intentionally returns success for unknown addresses to prevent
        // account enumeration. Keep the email visible so the user can retry safely.
        feedback(output, 'Request submitted. If this email belongs to an LDC account, Supabase will send a password-reset link. Check Inbox, Spam and Promotions. If nothing arrives, the Supabase SMTP and redirect settings must be checked.');
      } catch (error) {
        feedback(output, messageForError(error), true);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = 'Send password-reset link';
        }
      }
    });
    return;
  }

  if (page === 'reset') {
    const form = $('#passwordResetForm');
    const state = $('#resetLinkState');
    const output = $('#passwordResetFeedback');
    if (!form || !state || !output) return;

    let recoveryReady = false;
    let disposed = false;
    let pollTimer = null;
    const { query, hash } = urlParams();
    // The recovery=1 marker is included in our redirectTo URL and survives the
    // SDK's URL cleanup. It also avoids a race if supabase-js processes the link
    // before this page script subscribes to PASSWORD_RECOVERY.
    const recoveryCallbackExpected = query.get('recovery') === '1';

    const err = callbackError();
    if (err) {
      feedback(state, err, true);
      return;
    }

    function showForm() {
      if (recoveryReady || disposed) return;
      recoveryReady = true;
      if (pollTimer) clearTimeout(pollTimer);
      state.hidden = true;
      form.hidden = false;
      form.querySelector('input[name="password"]')?.focus({ preventScroll: true });
    }

    function showExpired() {
      if (recoveryReady || disposed) return;
      feedback(state, 'We could not verify a password-reset link for this page. Open the most recent LDC recovery email on this device. If the link has expired or was already used, return to Forgot Password and request another one.', true);
    }

    // Supabase emits PASSWORD_RECOVERY after successfully processing the email link.
    // Do not accept a generic SIGNED_IN event or any old browser session as proof.
    const authSubscription = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) showForm();
    })?.data?.subscription;

    async function verifyCallback(attempt = 0) {
      if (recoveryReady || disposed) return;
      if (!recoveryCallbackExpected) {
        showExpired();
        return;
      }
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (data?.session) {
          showForm();
          return;
        }
      } catch (error) {
        if (attempt >= 20) {
          feedback(state, messageForError(error), true);
          return;
        }
      }
      if (attempt >= 20) {
        showExpired();
        return;
      }
      pollTimer = window.setTimeout(() => verifyCallback(attempt + 1), 350);
    }

    // Wait for supabase-js URL processing on slower mobile browsers. A callback
    // can require an asynchronous PKCE exchange before getSession() returns.
    verifyCallback();

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!recoveryReady) {
        feedback(output, 'Verify the recovery link from your LDC email before choosing a new password.', true);
        return;
      }
      const values = new FormData(form);
      const password = String(values.get('password') || '');
      const confirm = String(values.get('confirm') || '');
      if (password.length < 8) {
        feedback(output, 'Use at least 8 characters for your new password.', true);
        return;
      }
      if (password !== confirm) {
        feedback(output, 'The new passwords do not match. Please enter them again.', true);
        return;
      }

      const button = form.querySelector('button[type="submit"]');
      if (button) {
        button.disabled = true;
        button.textContent = 'Saving…';
      }
      feedback(output, 'Updating your password…');
      try {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;

        // Password update has succeeded. Clear this browser session on a best-effort
        // basis; a sign-out failure must not falsely report that the password failed.
        try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) { /* update already succeeded */ }
        try { localStorage.removeItem(SESSION_KEY); } catch (_) { /* optional legacy cache */ }
        form.reset();
        form.hidden = true;
        state.hidden = false;
        feedback(state, 'Your LDC password has been changed successfully. Return to the sign-in page and use your new password.');
        recoveryReady = false;
      } catch (error) {
        feedback(output, messageForError(error), true);
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = 'Save new password';
        }
      }
    });

    window.addEventListener('pagehide', () => {
      disposed = true;
      if (pollTimer) clearTimeout(pollTimer);
      try { authSubscription?.unsubscribe(); } catch (_) { /* no-op */ }
    }, { once: true });
  }
})();
