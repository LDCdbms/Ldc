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
  const locationModuleReady = (() => {
    if (window.LDC_LOCATION_MONITORING) return Promise.resolve(window.LDC_LOCATION_MONITORING);
    const source = document.currentScript?.src || '';
    if (!source) return Promise.resolve(null);
    const url = new URL('ldc-location-monitoring.js', source);
    url.searchParams.set('v','20261203-location-monitoring-1');
    return new Promise(resolve => {
      const script = document.createElement('script');
      script.src = url.href; script.async = true;
      script.onload = () => resolve(window.LDC_LOCATION_MONITORING || null);
      script.onerror = () => { console.warn('LDC location monitoring module could not be loaded.'); resolve(null); };
      document.head.appendChild(script);
    });
  })();

  function prepareLocationCapture(consented) {
    if (!consented || !navigator.geolocation) return Promise.resolve(null);
    // Called synchronously from the login submit gesture so the browser can display
    // its native location permission prompt without an unrelated background request.
    return new Promise(resolve => {
      try {
        navigator.geolocation.getCurrentPosition(position => resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy_m: position.coords.accuracy
        }), () => resolve(null), { enableHighAccuracy: false, timeout: 9000, maximumAge: 30000 });
      } catch (_) { resolve(null); }
    });
  }
  const ALLOWED_TIMEOUTS = new Set([15, 30, 60]);
  let sessionGuard = null;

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
    const assignedRoleNames = Array.isArray(membership?.admin_role_names) ? membership.admin_role_names : [];
    const assignedPermissions = Array.isArray(membership?.admin_permissions) ? membership.admin_permissions : (Array.isArray(membership?.admin_roles?.permissions) ? membership.admin_roles.permissions : (existing?.permissions || []));
    user.adminRole = isOwner ? 'Admin Owner 1' : (membership ? (assignedRoleNames.join(' + ') || membership.admin_role_name || membership.admin_roles?.role_name || 'Administrator') : '');
    user.permissions = isOwner ? ['*'] : [...new Set(assignedPermissions)];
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

  async function signIn({ email, loginId, password, portal, store, locationConsent = false, locationCapture = null }) {
    const identifier = String(loginId ?? email ?? '').trim();
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
    if (!identifier) throw new Error(portal === 'admin' ? 'Enter your administrator username or email.' : 'Enter the email address registered to your church account.');
    if (!isEmail && portal !== 'admin') throw new Error('Worker sign-in requires your registered email address.');
    if (!password) throw new Error('Enter your password.');
    if (!['admin', 'worker'].includes(portal)) throw new Error('Choose a valid sign-in portal.');
    const supabase = client();
    let data = null, error = null;
    if (isEmail) {
      const result = await supabase.auth.signInWithPassword({ email: identifier.toLowerCase(), password });
      data = result.data; error = result.error;
    } else {
      // Server-side resolution avoids exposing administrator email addresses to unauthenticated visitors.
      const result = await supabase.functions.invoke('admin-username-login', { body: { username: identifier, password } });
      if (result.error || !result.data?.session?.access_token || !result.data?.session?.refresh_token) {
        throw new Error(result.data?.error || 'Username/email or password is incorrect, or the administrator account is inactive.');
      }
      const sessionResult = await supabase.auth.setSession({ access_token: result.data.session.access_token, refresh_token: result.data.session.refresh_token });
      if (sessionResult.error || !sessionResult.data?.user) throw new Error('The administrator session could not be established. Please try again.');
      data = { user: sessionResult.data.user };
    }
    if (error || !data?.user) {
      const message = String(error?.message || 'Sign-in could not be completed.');
      if (portal === 'worker' && /invalid login credentials/i.test(message)) {
        throw new Error('These credentials are not active in the live worker login system yet, or the password has changed. Ask LDC G.O. to open Admin Portal → Workers → Repair login, set a new temporary password, and share it with you. Then sign in with your registered email and that temporary password.');
      }
      throw new Error(message);
    }
    const authUser = data.user;
    const normalizedEmail = String(authUser.email || '').trim().toLowerCase();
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
        membership = { ...adminRow, admin_roles: null, admin_role_assignments: [], admin_role_names: [], admin_permissions: [] };
        // Load every assigned role, not only the legacy primary role. The primary
        // admin_role_id remains supported for older administrator records.
        const roleIdSet = new Set();
        if (adminRow.admin_role_id) roleIdSet.add(adminRow.admin_role_id);
        const { data: assignmentRows, error: assignmentError } = await supabase
          .from('admin_role_assignments').select('role_id').eq('admin_user_id', authUser.id);
        if (assignmentError) throw new Error(`Could not load administrator role assignments: ${assignmentError.message}`);
        (assignmentRows || []).forEach(row => { if (row?.role_id) roleIdSet.add(row.role_id); });
        if (roleIdSet.size) {
          const { data: roleRows, error: roleError } = await supabase.from('admin_roles')
            .select('id,role_name,permissions').in('id', [...roleIdSet]);
          if (roleError) throw new Error(`Could not load administrator roles: ${roleError.message}`);
          const roles = roleRows || [];
          const primaryRole = roles.find(item => item.id === adminRow.admin_role_id) || roles[0] || null;
          membership.admin_roles = primaryRole;
          membership.admin_role_assignments = roles;
          membership.admin_role_names = roles.map(item => item.role_name).filter(Boolean);
          membership.admin_role_name = membership.admin_role_names.join(' + ');
          membership.admin_permissions = [...new Set(roles.flatMap(item => Array.isArray(item.permissions) ? item.permissions : []))];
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
        signedInAt: new Date().toISOString(),
        lastActivityAt: Date.now()
      }));
      // GPS is only used after the staff member ticks the explicit consent box.
      // A missing migration or denied browser permission never blocks sign-in.
      try {
        const consentResult = await supabase.rpc('set_ldc_staff_location_consent', { p_consented: !!locationConsent });
        if (consentResult.error) throw consentResult.error;
        if (locationConsent && locationCapture) {
          const position = await Promise.race([Promise.resolve(locationCapture), new Promise(resolve => setTimeout(() => resolve(null), 9500))]);
          if (position) {
            const captured = await supabase.rpc('record_ldc_staff_location', {
              p_latitude: position.latitude, p_longitude: position.longitude,
              p_accuracy_m: position.accuracy_m ?? null, p_source: 'login'
            });
            if (captured.error) throw captured.error;
          }
        }
      } catch (locationError) {
        console.warn('LDC staff location consent/capture was not saved. Login remains available:', locationError?.message || locationError);
      }
      const monitor = await locationModuleReady;
      if (monitor && locationConsent) monitor.start().catch(error => console.warn('LDC location watcher could not start:', error));
      return { user, authUser, membership };
    } catch (err) {
      await supabase.auth.signOut().catch(() => {});
      throw err;
    }
  }

  async function getSessionTimeoutMinutes() {
    try {
      const { data, error } = await client().rpc('ldc_get_session_timeout_minutes');
      if (error) throw error;
      const minutes = Number(data);
      return ALLOWED_TIMEOUTS.has(minutes) ? minutes : 30;
    } catch (error) {
      // Keep existing sign-in available while the SQL migration is being deployed.
      // The owner settings page reports this same missing configuration explicitly.
      console.warn('LDC session timeout policy could not be loaded; using the 30-minute fallback.', error?.message || error);
      return 30;
    }
  }

  function readStoredSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }
    catch (_) { return null; }
  }

  function sameSession(a, b) {
    return !!a && !!b && a.supabaseUserId === b.supabaseUserId && a.portal === b.portal;
  }

  function redirectForPortal(portal) {
    return portal === 'admin' ? 'login.html' : '../index.html';
  }

  async function expireIdleSession(showMessage = true) {
    const guard = sessionGuard;
    if (!guard || guard.expiring) return;
    guard.expiring = true;
    const destination = redirectForPortal(guard.portal);
    if (showMessage) {
      try { window.alert(`Your session has expired after ${guard.timeoutMinutes} minutes of inactivity. Please sign in again.`); }
      catch (_) { /* Redirect remains the important action if alerts are blocked. */ }
    }
    try { await signOut(); }
    finally { window.location.replace(destination); }
  }

  function scheduleIdleCheck() {
    if (!sessionGuard || sessionGuard.expiring) return;
    if (sessionGuard.timer) window.clearTimeout(sessionGuard.timer);
    const saved = readStoredSession();
    if (!sameSession(saved, sessionGuard)) return;
    const last = Math.max(Number(saved.lastActivityAt) || 0, Number(sessionGuard.lastActivityAt) || 0) || Date.now();
    const remaining = sessionGuard.timeoutMinutes * 60 * 1000 - (Date.now() - last);
    if (remaining <= 0) {
      void expireIdleSession(true);
      return;
    }
    // Re-check even in throttled background tabs; focus/visibility events perform
    // an immediate check when the user returns to the site.
    sessionGuard.timer = window.setTimeout(() => {
      const current = readStoredSession();
      if (!sameSession(current, sessionGuard)) return;
      const lastActivity = Math.max(Number(current.lastActivityAt) || 0, Number(sessionGuard.lastActivityAt) || 0) || Date.now();
      if (Date.now() - lastActivity >= sessionGuard.timeoutMinutes * 60 * 1000) {
        void expireIdleSession(true);
      } else scheduleIdleCheck();
    }, Math.min(remaining + 100, 30000));
  }

  function recordSessionActivity() {
    const guard = sessionGuard;
    if (!guard || guard.expiring) return;
    const saved = readStoredSession();
    if (!sameSession(saved, guard)) return;
    const now = Date.now();
    const last = Math.max(Number(saved.lastActivityAt) || 0, Number(guard.lastActivityAt) || 0) || now;
    if (now - last >= guard.timeoutMinutes * 60 * 1000) {
      void expireIdleSession(true);
      return;
    }
    guard.lastActivityAt = now;
    // Throttle writes so pointer movement does not continuously write to storage.
    if (now - Number(guard.lastWriteAt || 0) >= 5000) {
      saved.lastActivityAt = now;
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(saved)); }
      catch (error) { console.warn('Could not update the session activity timestamp.', error); }
      guard.lastWriteAt = now;
    }
    scheduleIdleCheck();
  }

  async function refreshSessionTimeoutPolicy() {
    if (!sessionGuard || sessionGuard.expiring) return sessionGuard?.timeoutMinutes || 30;
    const minutes = await getSessionTimeoutMinutes();
    if (!sessionGuard) return minutes;
    sessionGuard.timeoutMinutes = minutes;
    scheduleIdleCheck();
    return minutes;
  }

  async function startSessionTimeout(saved) {
    if (!saved?.supabaseUserId || !saved?.portal) return false;
    if (sessionGuard && sameSession(sessionGuard, saved) && !sessionGuard.expiring) {
      scheduleIdleCheck();
      return true;
    }
    if (sessionGuard?.timer) window.clearTimeout(sessionGuard.timer);
    const minutes = await getSessionTimeoutMinutes();
    const latest = readStoredSession();
    if (!sameSession(latest, saved)) return false;
    // Existing sessions created before this feature are initialized on their next
    // verified page load instead of being unexpectedly expired during deployment.
    if (!Number(latest.lastActivityAt)) {
      latest.lastActivityAt = Date.now();
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(latest)); } catch (_) {}
    }
    sessionGuard = {
      supabaseUserId: saved.supabaseUserId,
      portal: saved.portal,
      timeoutMinutes: minutes,
      lastWriteAt: 0,
      lastActivityAt: Number(latest.lastActivityAt) || Date.now(),
      timer: null,
      expiring: false
    };
    const elapsed = Date.now() - Number(latest.lastActivityAt);
    if (elapsed >= minutes * 60 * 1000) {
      await expireIdleSession(true);
      return false;
    }
    const activityEvents = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel', 'click'];
    activityEvents.forEach(name => window.addEventListener(name, recordSessionActivity, { passive: true, capture: true }));
    window.addEventListener('focus', recordSessionActivity);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') recordSessionActivity();
    });
    window.addEventListener('storage', event => {
      if (event.key !== SESSION_KEY) return;
      const current = readStoredSession();
      if (!sameSession(current, sessionGuard)) {
        if (!current) window.location.replace(redirectForPortal(saved.portal));
        return;
      }
      if (current) sessionGuard.lastActivityAt = Math.max(Number(sessionGuard.lastActivityAt) || 0, Number(current.lastActivityAt) || 0);
      scheduleIdleCheck();
    });
    scheduleIdleCheck();
    // Refresh the shared policy periodically so already-open tabs pick up a change
    // made by LDC G.O. without requiring users to navigate or sign in again.
    window.setInterval(() => { void refreshSessionTimeoutPolicy(); }, 60000);
    return true;
  }

  async function verifySession(saved) {
    if (!saved?.supabaseUserId || !saved?.portal) return false;
    const supabase = window.LDC_SUPABASE_CLIENT;
    if (!supabase) return false;
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user || data.user.id !== saved.supabaseUserId) return false;
    let valid = false;
    if (saved.portal === 'admin') {
      const result = await supabase.from('admin_members').select('is_active').eq('user_id', data.user.id).maybeSingle();
      valid = !result.error && !!result.data?.is_active;
    } else if (saved.portal === 'worker') {
      const result = await supabase.from('workers').select('approval_status').eq('id', data.user.id).maybeSingle();
      valid = !result.error && !!result.data && !blocked.has(String(result.data.approval_status || '').toLowerCase());
    }
    if (valid) {
      const monitor = await locationModuleReady;
      if (monitor) monitor.start().catch(err => console.warn('LDC location watcher could not start:', err));
    }
    return valid;
  }

  async function signOut() {
    try { const monitor=await locationModuleReady; monitor?.stop?.(); } catch (_) {}
    try { if (window.LDC_SUPABASE_CLIENT) await window.LDC_SUPABASE_CLIENT.auth.signOut(); }
    finally {
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    }
  }

  function updateModeLabel() {
    // Public login/home pages must not display internal migration/configuration labels.
    // Keep this function for backwards compatibility with existing callers.
    const label = document.getElementById('connectionModePill');
    if (label) label.remove();
  }

  window.LDC_LIVE_AUTH = { signIn, verifySession, signOut, updateModeLabel, getSessionTimeoutMinutes, refreshSessionTimeoutPolicy, isConfigured: () => !!window.LDC_SUPABASE_CLIENT };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', updateModeLabel, { once: true });
  else updateModeLabel();
})();
