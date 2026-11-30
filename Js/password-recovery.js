(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const config = window.LDC_SUPABASE_CONFIG || {};
  const isConfigured = !!window.LDC_SUPABASE_CLIENT;
  const feedback = (el, message, isError = false) => {
    if (!el) return;
    el.textContent = message;
    el.className = `ldc-auth-feedback ${isError ? 'error' : 'success'}`;
  };
  if (!isConfigured || !window.supabase?.createClient) {
    const requestFeedback = $('#recoveryFeedback');
    const resetState = $('#resetLinkState');
    const message = 'Password recovery is not connected yet. Add your Supabase project URL and anon/publishable key in Js/supabase-config.js, then configure the Supabase Auth email template and redirect URL.';
    if (requestFeedback) feedback(requestFeedback, message, true);
    if (resetState) feedback(resetState, message, true);
    return;
  }

  const supabase = window.LDC_SUPABASE_CLIENT;
  const page = document.body.dataset.authPage;

  if (page === 'request') {
    const form = $('#recoveryRequestForm');
    const output = $('#recoveryFeedback');
    const emailInput = form?.querySelector('input[name="email"]');
    const presetEmail = new URLSearchParams(window.location.search).get('email');
    if (emailInput && presetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(presetEmail)) emailInput.value = presetEmail.toLowerCase();
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = String(new FormData(form).get('email') || '').trim().toLowerCase();
      if (!email) return feedback(output, 'Enter the email address on your account.', true);
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'Sending…';
      try {
        const redirectTo = new URL('password-reset.html', window.location.href).toString();
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        form.reset();
        feedback(output, 'If an account is registered with that email, a secure password-reset link has been sent. Check your inbox and spam folder.');
      } catch (error) {
        feedback(output, error?.message || 'We could not send the reset email. Please try again or contact church administration.', true);
      } finally {
        button.disabled = false;
        button.textContent = 'Send password-reset link';
      }
    });
    return;
  }

  if (page === 'reset') {
    const form = $('#passwordResetForm');
    const state = $('#resetLinkState');
    const output = $('#passwordResetFeedback');
    let recoveryReady = false;
    const showForm = () => {
      recoveryReady = true;
      if (state) state.hidden = true;
      if (form) form.hidden = false;
    };
    const authListener = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === 'PASSWORD_RECOVERY' || session) && session) showForm();
    });
    Promise.resolve(supabase.auth.getSession()).then(({ data, error }) => {
      if (!error && data?.session) showForm();
      else setTimeout(() => {
        if (!recoveryReady) feedback(state, 'This password-reset link is invalid or has expired. Request a new link from the Forgot Password page.', true);
      }, 1200);
    }).catch(() => feedback(state, 'This password-reset link could not be verified. Request a new link.', true));

    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!recoveryReady) return feedback(output, 'Verify your recovery link before choosing a new password.', true);
      const values = new FormData(form);
      const password = String(values.get('password') || '');
      const confirm = String(values.get('confirm') || '');
      if (password.length < 8) return feedback(output, 'Use at least 8 characters for your new password.', true);
      if (password !== confirm) return feedback(output, 'The two passwords do not match.', true);
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'Saving…';
      try {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        await supabase.auth.signOut();
        try { localStorage.removeItem('latterday_workers_auth_session_v1'); } catch (_) {}
        form.reset();
        form.hidden = true;
        state.hidden = false;
        feedback(state, 'Your password has been changed successfully. Return to the sign-in page and use your new password.');
      } catch (error) {
        feedback(output, error?.message || 'The password could not be changed. Request a fresh recovery link and try again.', true);
      } finally {
        button.disabled = false;
        button.textContent = 'Save new password';
      }
    });
  }
})();
