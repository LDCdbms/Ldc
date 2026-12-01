/* LDC live authentication bridge.
 * Authentication and account authorization are checked by Supabase Auth + RLS.
 * This bridge maps the signed-in identity into the current legacy UI model while
 * the remaining dashboard modules are migrated from localStorage to Postgres.
 * Never store passwords in the local application store.
 */
(() => {
  'use strict';
  const STORE_KEY = 'latterday_workers_admin_v2';
  const SESSION_KEY = 'latterday_workers_auth_session_v1';
  const blocked = new Set(['suspended', 'inactive', 'transferred', 'retired', 'sacked', 'resigned', 'terminated', 'deleted']);

  function client() {
    const value = window.LDC_SUPABASE_CLIENT;
    if (!value) throw new Error('Live sign-in is not configured. Add the Supabase project URL and anon/publishable key in Js/supabase-config.js, then reload the site.');
    return value;
  }
  function cleanStore(store) {
    if (!store || !Array.isArray(store.users)) throw new Error('The local interface store is unavailable. Reload the page and try again.');
    store.users.forEach(user => { if (Object.prototype.hasOwnProperty.call(user, 'password')) delete user.password; });
  }
  function findExisting(store, authUser, owner) {
    const email = String(authUser.email || '').toLowerCase();
    return store.users.find(user => user.id === authUser.id)
      || store.users.find(user => owner ? !!user.isOwner : String(user.email || '').toLowerCase() === email)
      || null;
  }
  function upsertLocalIdentity(store, authUser, portal, profile, membership, role) {
    cleanStore(store);
    const isOwner = portal === 'admin' && !!membership?.is_owner;
    const email = String(authUser.email || '').toLowerCase();
    const existing = findExisting(store, authUser, isOwner);
    const user = existing || {};

    user.id = authUser.id;
    user.email = email;
    user.username = isOwner ? 'LDC G.O WORLDWIDE' : (profile?.username || authUser.user_metadata?.username || email.split('@')[0] || 'member');
    user.fullName = isOwner ? 'LDC G.O WORLDWIDE' : (profile?.full_name || authUser.user_metadata?.full_name || existing?.fullName || user.username);
    user.displayName = isOwner ? 'LDC G.O WORLDWIDE' : user.fullName;
    user.phone = profile?.phone || authUser.phone || existing?.phone || '';
    user.workerId = profile?.worker_code || existing?.workerId || '';
    user.branchId = profile?.branch_id || existing?.branchId || existing?.assignedBranchId || existing?.assigned_branch_id || null;
    user.assignedBranchId = profile?.branch_id || existing?.assignedBranchId || existing?.assigned_branch_id || existing?.branchId || null;
    user.workerRoleId = profile?.worker_role_id || existing?.workerRoleId || null;
    user.role = role?.role_name || existing?.role || (isOwner ? 'Admin Owner' : 'Worker');
    user.department = profile?.department_name || existing?.department || '';
    user.status = profile?.approval_status || (portal === 'admin' ? 'active' : 'pending');
    user.isAdmin = portal === 'admin';
    user.isOwner = isOwner;
    user.adminRole = isOwner ? 'Admin Owner 1' : (membership ? (membership.admin_role_name || membership.admin_roles?.role_name || 'Administrator') : '');
    user.permissions = isOwner ? ['*'] : (Array.isArray(membership?.admin_roles?.permissions) ? membership.admin_roles.permissions : (existing?.permissions || []));
    user.permissionsSource = membership ? 'supabase' : (existing?.permissionsSource || 'supabase');
    // Keep the branch returned by the live Supabase worker profile; do not
    // overwrite it with a stale/empty browser-cache value.
    user.assignedBranchId = profile?.branch_id || existing?.assignedBranchId || existing?.assigned_branch_id || existing?.branchId || null;
    user.profilePhotoData = existing?.profilePhotoData || '';
    user.createdAt = existing?.createdAt || authUser.created_at || new Date().toISOString();
    if (portal === 'worker' && blocked.has(String(user.status).toLowerCase())) {
      throw new Error('This worker account is not active. Contact church administration.');
    }
    if (isOwner) {
      user.officeTitle = 'General Overseer';
        user.adminRole = 'LDC G.O WORLDWIDE';
      user.department = 'Administration';
      user.status = 'active';
      user.permissions = ['*'];
      // Ensure there is only one local representation of the Supabase owner.
      store.users = store.users.filter(item => item === existing || !item.isOwner);
    }
    if (!existing || !store.users.includes(user)) store.users.push(user);
    return user;
  }

  async function signIn({ email, password, portal, store }) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter the email address registered to your church account.');
    if (!password) throw new Error('Enter your password.');
    if (!['admin', 'worker'].includes(portal)) throw new Error('Choose a valid sign-in portal.');
    const supabase = client();
    const { data, error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
    if (error || !data?.user) {
      const message = String(error?.message || 'Sign-in could not be completed.');
      if (portal === 'worker' && /invalid login credentials/i.test(message)) {
        throw new Error('These credentials are not active in the live worker login system yet, or the password has changed. Ask LDC G.O. to open Admin Portal → Workers → Repair login, set a new temporary password, and share it with you. Then sign in with your registered email and that temporary password.');
      }
      throw new Error(message);
    }
    const authUser = data.user;
    try {
      let profile = null;
      let membership = null;
      let workerRole = null;
      if (portal === 'admin') {
        const { data: adminRow, error: adminError } = await supabase
          .from('admin_members')
          .select('user_id,is_owner,is_active,admin_role_id')
          .eq('user_id', authUser.id)
          .maybeSingle();
        if (adminError) throw new Error(`Could not verify administrator access: ${adminError.message}`);
        if (!adminRow || !adminRow.is_active) throw new Error('This email is not assigned to an active administrator account. Contact LDC G.O.');
        if (adminRow.is_owner && normalizedEmail !== String(window.LDC_SUPABASE_CONFIG?.ownerEmail || 'ldcdbms@gmail.com').toLowerCase()) {
          throw new Error('The primary owner email does not match the configured LDC G.O. email.');
        }
        membership = { ...adminRow, admin_roles: null };
        // Fetch the role separately using its primary key. Avoid embedding admin_roles
        // because multiple foreign keys may exist between these tables in PostgREST.
        if (adminRow.admin_role_id) {
          const { data: roleRow, error: roleError } = await supabase.from('admin_roles')
            .select('id,role_name,permissions').eq('id', adminRow.admin_role_id).maybeSingle();
          if (roleError) throw new Error(`Could not load administrator role: ${roleError.message}`);
          membership.admin_roles = roleRow || null;
          membership.admin_role_name = roleRow?.role_name || '';
        }
        const { data: workerRow, error: workerError } = await supabase.from('workers')
          .select('id,worker_code,username,full_name,email,phone,approval_status,branch_id,worker_role_id,department_id')
          .eq('id', authUser.id).maybeSingle();
        if (workerError) throw new Error(`Could not load administrator profile: ${workerError.message}`);
        profile = workerRow;
        if (profile?.worker_role_id) {
          const result = await supabase.from('worker_roles').select('role_name').eq('id', profile.worker_role_id).maybeSingle();
          if (!result.error) workerRole = result.data;
        }
        if (profile?.department_id) {
          const result = await supabase.from('departments').select('department_name').eq('id', profile.department_id).maybeSingle();
          if (!result.error && profile) profile.department_name = result.data?.department_name || '';
        }
        if (!membership.is_owner && !membership.admin_roles?.role_name) throw new Error('Your administrator role is missing. Ask LDC G.O to assign an administrator role.');
      } else {
        const { data: workerRow, error: workerError } = await supabase.from('workers')
          .select('id,worker_code,username,full_name,email,phone,approval_status,branch_id,worker_role_id,department_id')
          .eq('id', authUser.id).maybeSingle();
        if (workerError) throw new Error(`Could not verify worker account: ${workerError.message}`);
        if (!workerRow) throw new Error('No worker profile is linked to this email. Contact church administration.');
        profile = workerRow;
        if (profile.worker_role_id) {
          const result = await supabase.from('worker_roles').select('role_name').eq('id', profile.worker_role_id).maybeSingle();
          if (!result.error) workerRole = result.data;
        }
        if (profile.department_id) {
          const result = await supabase.from('departments').select('department_name').eq('id', profile.department_id).maybeSingle();
          if (!result.error && profile) profile.department_name = result.data?.department_name || '';
        }
        if (blocked.has(String(profile.approval_status || '').toLowerCase())) throw new Error('This worker account is not active. Contact church administration.');
      }

      const user = upsertLocalIdentity(store, authUser, portal, profile, membership, workerRole);
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (_) { /* caller reports storage failure if necessary */ }
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        userId: user.id,
        supabaseUserId: authUser.id,
        portal,
        email: normalizedEmail,
        signedInAt: new Date().toISOString()
      }));
      return { user, authUser, membership };
    } catch (err) {
      await supabase.auth.signOut().catch(() => {});
      throw err;
    }
  }

  async function verifySession(saved) {
    if (!saved?.supabaseUserId || !saved?.portal) return false;
    const supabase = window.LDC_SUPABASE_CLIENT;
    if (!supabase) return false;
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user || data.user.id !== saved.supabaseUserId) return false;
    if (saved.portal === 'admin') {
      const result = await supabase.from('admin_members').select('is_active').eq('user_id', data.user.id).maybeSingle();
      return !result.error && !!result.data?.is_active;
    }
    if (saved.portal === 'worker') {
      const result = await supabase.from('workers').select('approval_status').eq('id', data.user.id).maybeSingle();
      return !result.error && !!result.data && !blocked.has(String(result.data.approval_status || '').toLowerCase());
    }
    return false;
  }

  async function signOut() {
    try { if (window.LDC_SUPABASE_CLIENT) await window.LDC_SUPABASE_CLIENT.auth.signOut(); }
    finally {
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    }
  }

  function updateModeLabel() {
    const label = document.getElementById('connectionModePill');
    if (!label) return;
    const configured = !!window.LDC_SUPABASE_CLIENT;
    label.textContent = configured ? 'SUPABASE AUTH · DATA MIGRATION PENDING' : 'SUPABASE SETUP REQUIRED';
    label.title = configured
      ? 'Sign-in and password recovery use Supabase Auth. Remaining dashboard records are still being migrated from browser storage.'
      : 'Add your Supabase project URL and anon/publishable key to Js/supabase-config.js.';
  }

  window.LDC_LIVE_AUTH = { signIn, verifySession, signOut, updateModeLabel, isConfigured: () => !!window.LDC_SUPABASE_CLIENT };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', updateModeLabel, { once: true });
  else updateModeLabel();
})();
