/* Public Supabase configuration for browser-side Auth recovery only.
 * Never put a service_role key in this file. The anon/publishable key is intended
 * for browser use when Row Level Security is correctly configured.
 */
window.LDC_SUPABASE_CONFIG = window.LDC_SUPABASE_CONFIG || {
  url: 'https://YOUR-SUPABASE-PROJECT-REF.supabase.co',
  anonKey: 'YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY'
};
