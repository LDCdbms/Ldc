/* Shared optional Supabase browser client. Never expose the service_role key here. */
(() => {
  'use strict';
  const cfg = window.LDC_SUPABASE_CONFIG || {};
  const validUrl = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(String(cfg.url || ''));
  const validKey = typeof cfg.anonKey === 'string' && cfg.anonKey.length > 20 && !/YOUR_|PLACEHOLDER/i.test(cfg.anonKey);
  if (validUrl && validKey && window.supabase?.createClient) {
    window.LDC_SUPABASE_CLIENT = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }
})();
