/* LDC consent-based staff location monitoring.
 * Captures location only after explicit consent and browser GPS permission.
 * watchPosition runs while a signed-in portal page is visible and stops when hidden/unloaded.
 */
(() => {
  'use strict';
  if (window.LDC_LOCATION_MONITORING) return;
  const state={client:null,userId:null,watchId:null,running:false,consented:false,latest:null,ownerPanelBusy:false,ownerRefreshTimer:null,observer:null,channels:[]};
  const STORE_KEY='latterday_workers_admin_v2';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const metres=value=>value==null?'—':Number(value)>=1000?`${(Number(value)/1000).toFixed(2)} km`:`${Math.round(Number(value))} m`;
  const dateLabel=value=>value?new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'—';
  function injectStyles(){
    if(document.getElementById('ldc-location-monitoring-css'))return;
    const style=document.createElement('style');style.id='ldc-location-monitoring-css';style.textContent=`
      .ldc-location-consent{display:flex;align-items:flex-start;gap:10px;padding:12px 13px;border:1px solid #dbe3ef;border-radius:12px;background:#f8fafc;color:#334155;font-size:12px;line-height:1.5}
      .ldc-location-consent input{width:18px;height:18px;flex:0 0 auto;margin-top:1px;accent-color:#4d2a82}
      .ldc-location-consent b{display:block;font-size:12px;color:#172033}.ldc-location-consent small{display:block;color:#64748b;margin-top:3px;font-size:11px}
      .ldc-location-status-chip{position:fixed;right:12px;bottom:12px;z-index:12000;background:#102a43;color:#fff;padding:8px 11px;border-radius:999px;box-shadow:0 8px 28px rgba(15,23,42,.22);font:600 11px/1.35 system-ui;display:flex;align-items:center;gap:8px;max-width:calc(100vw - 24px)}
      .ldc-location-status-chip button{border:0;border-radius:99px;padding:4px 8px;background:#fff;color:#102a43;font:700 10px system-ui;cursor:pointer}
      .ldc-location-dashboard{display:grid;gap:14px}.ldc-location-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
      .ldc-location-stat{padding:13px;border:1px solid #dbe3ef;border-radius:12px;background:#f8fafc}.ldc-location-stat b{display:block;font-size:21px;color:#172033}.ldc-location-stat small{color:#64748b}
      .ldc-location-table-wrap{overflow:auto;max-width:100%}.ldc-location-table{width:100%;border-collapse:collapse;min-width:680px;font-size:12px}.ldc-location-table th,.ldc-location-table td{padding:10px 9px;border-bottom:1px solid #e8edf4;text-align:left;vertical-align:top}.ldc-location-table th{font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#64748b;background:#f8fafc}.ldc-location-flag{color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;border-radius:99px;padding:3px 7px;font-size:10px;font-weight:700}.ldc-location-review{border:1px solid #cbd5e1;border-radius:8px;padding:6px 9px;background:#fff;color:#172033;font-weight:700;font-size:11px;cursor:pointer}.ldc-location-map-link{color:#2456a6;font-weight:700;text-decoration:none}.ldc-location-note{padding:11px;border-radius:10px;background:#eff6ff;color:#1e3a8a;font-size:11px;line-height:1.5}
      @media(max-width:650px){.ldc-location-stats{grid-template-columns:1fr}.ldc-location-status-chip{left:10px;right:auto;bottom:10px;font-size:10px}}
    `;document.head.appendChild(style);
  }
  async function currentUser(client){const {data,error}=await client.auth.getUser();if(error)throw error;return data?.user||null;}
  function stopWatch(){if(state.watchId!=null&&navigator.geolocation){try{navigator.geolocation.clearWatch(state.watchId);}catch(_){}}state.watchId=null;state.running=false;}
  function stop(){state.consented=false;stopWatch();document.getElementById('ldcLocationStatusChip')?.remove();}
  function distanceMetres(a,b){const rad=v=>v*Math.PI/180,R=6371000,lat1=rad(a.latitude),lat2=rad(b.latitude),dLat=lat2-lat1,dLon=rad(b.longitude-a.longitude);const x=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(Math.min(1,Math.max(0,x))));}
  async function savePosition(position,source='active_portal'){
    if(!state.client||!state.userId||!state.consented||!position?.coords)return;
    const next={latitude:Number(position.coords.latitude),longitude:Number(position.coords.longitude),accuracy_m:Number(position.coords.accuracy||0)};
    if(!Number.isFinite(next.latitude)||!Number.isFinite(next.longitude))return;
    if(state.latest&&distanceMetres(state.latest,next)<300)return;
    state.latest=next;
    const {data,error}=await state.client.rpc('record_ldc_staff_location',{p_latitude:next.latitude,p_longitude:next.longitude,p_accuracy_m:next.accuracy_m,p_source:source});
    if(error){console.warn('LDC location update was not saved:',error.message||error);return;}
    if(data?.is_location_change)refreshOwnerPanel();
  }
  function mountStatusChip(){
    if(!document.body||document.getElementById('ldcLocationStatusChip'))return;
    const chip=document.createElement('div');chip.id='ldcLocationStatusChip';chip.className='ldc-location-status-chip';
    chip.innerHTML='<span aria-hidden="true">●</span><span>Location sharing is on while this page is visible</span><button type="button" data-ldc-stop-location>Stop sharing</button>';
    document.body.appendChild(chip);
    chip.querySelector('[data-ldc-stop-location]').addEventListener('click',async()=>{
      stopWatch();
      try{const {error}=await state.client.rpc('set_ldc_staff_location_consent',{p_consented:false});if(error)throw error;state.consented=false;chip.remove();}
      catch(error){state.consented=true;startWatch();console.warn('Location sharing could not be turned off in Supabase:',error);alert('Location sharing could not be updated. Please retry or sign out.');}
    });
  }
  function startWatch(){
    if(state.running||!state.consented||!state.client||!state.userId||!navigator.geolocation||document.visibilityState==='hidden')return;
    state.running=true;
    state.watchId=navigator.geolocation.watchPosition(position=>savePosition(position,'active_portal'),error=>{
      state.running=false;state.watchId=null;console.info('LDC GPS updates paused:',error?.message||error);
    },{enableHighAccuracy:false,maximumAge:30000,timeout:20000});
  }
  async function start(){
    const client=window.LDC_SUPABASE_CLIENT;if(!client)return;
    try{
      const user=await currentUser(client);if(!user)return;
      state.client=client;state.userId=user.id;
      const {data,error}=await client.from('ldc_staff_location_consents').select('consented').eq('user_id',user.id).maybeSingle();
      if(error)throw error;
      state.consented=!!data?.consented;
      if(state.consented){injectStyles();mountStatusChip();startWatch();}
      else{stopWatch();document.getElementById('ldcLocationStatusChip')?.remove();}
    }catch(error){
      // A missing migration must not lock users out of the portal.
      console.info('LDC location sharing is not enabled for this account:',error?.message||error);
    }
  }
  async function reviewFlag(eventId){
    const client=state.client||window.LDC_SUPABASE_CLIENT;if(!client)throw new Error('Supabase connection is unavailable.');
    const user=await currentUser(client);if(!user)throw new Error('Sign in again.');
    const {data:owner,error:ownerError}=await client.from('admin_members').select('is_owner,is_active').eq('user_id',user.id).maybeSingle();
    if(ownerError||!owner?.is_owner||!owner?.is_active)throw new Error('Only LDC G.O can review location-change flags.');
    const {error}=await client.from('ldc_staff_location_events').update({review_status:'reviewed',reviewed_by:user.id,reviewed_at:new Date().toISOString()}).eq('id',eventId);
    if(error)throw error;
    await renderOwnerPanel(document.getElementById('ldcLocationMonitoringPanel'),true);
  }
  function readLocalNames(){try{const db=JSON.parse(localStorage.getItem(STORE_KEY)||'null');return new Map((db?.users||[]).map(u=>[String(u.id),u]));}catch(_){return new Map();}}
  async function renderOwnerPanel(target,force=false){
    if(!target||!document.contains(target)||state.ownerPanelBusy)return;
    if(target.dataset.ldcLoaded==='true'&&!force)return;
    state.ownerPanelBusy=true;target.dataset.ldcLoaded='true';
    target.innerHTML='<p class="muted">Loading consented staff location records…</p>';
    const client=window.LDC_SUPABASE_CLIENT;
    try{
      const user=await currentUser(client);if(!user)throw new Error('Sign in again to view location monitoring.');
      const {data:owner,error:ownerError}=await client.from('admin_members').select('is_owner,is_active').eq('user_id',user.id).maybeSingle();
      if(ownerError||!owner?.is_owner||!owner?.is_active)throw new Error('Only LDC G.O can view precise staff GPS locations.');
      const [eventsResult,consentResult,workersResult,adminsResult,branchesResult]=await Promise.all([
        client.from('ldc_staff_location_events').select('id,user_id,portal_role,captured_at,latitude,longitude,accuracy_m,distance_from_previous_m,distance_from_login_m,is_location_change,review_status').order('captured_at',{ascending:false}).limit(500),
        client.from('ldc_staff_location_consents').select('user_id,consented,consented_at').eq('consented',true),
        client.from('workers').select('id,full_name,username,worker_code,branch_id,approval_status').limit(2000),
        client.from('admin_members').select('user_id,is_owner,is_active'),
        client.from('church_branches').select('id,branch_name')
      ]);
      for(const result of [eventsResult,consentResult,workersResult,adminsResult,branchesResult])if(result.error)throw result.error;
      const events=eventsResult.data||[],consents=consentResult.data||[],workers=workersResult.data||[],admins=adminsResult.data||[],branches=branchesResult.data||[];
      const names=readLocalNames(),workerMap=new Map(workers.map(w=>[String(w.id),w])),adminMap=new Map(admins.map(a=>[String(a.user_id),a])),branchMap=new Map(branches.map(b=>[String(b.id),b.branch_name]));
      const displayName=id=>{const w=workerMap.get(String(id)),local=names.get(String(id));return w?.full_name||w?.username||local?.fullName||local?.username||`Staff ${String(id).slice(0,8)}`;};
      const latest=[];const seen=new Set();for(const e of events){if(seen.has(String(e.user_id)))continue;seen.add(String(e.user_id));latest.push(e);}
      const flagged=events.filter(e=>e.is_location_change);
      const openFlags=flagged.filter(e=>e.review_status==='open');
      const latestRows=latest.slice(0,80).map(e=>{
        const w=workerMap.get(String(e.user_id)),isAdmin=adminMap.has(String(e.user_id)),branch=branchMap.get(String(w?.branch_id||''))||'—';
        const mapUrl=`https://www.openstreetmap.org/?mlat=${encodeURIComponent(e.latitude)}&mlon=${encodeURIComponent(e.longitude)}#map=16/${encodeURIComponent(e.latitude)}/${encodeURIComponent(e.longitude)}`;
        return `<tr><td><b>${esc(displayName(e.user_id))}</b><small>${isAdmin?'Administrator':'Worker'} · ${esc(w?.worker_code||'')}</small></td><td>${esc(branch)}</td><td>${dateLabel(e.captured_at)}</td><td>${metres(e.accuracy_m)}</td><td><a class="ldc-location-map-link" href="${mapUrl}" target="_blank" rel="noopener">Open map ↗</a></td><td>${e.is_location_change?'<span class="ldc-location-flag">Location changed</span>':'Normal'}</td></tr>`;
      }).join('');
      const flagRows=flagged.slice(0,100).map(e=>{
        const w=workerMap.get(String(e.user_id)),isAdmin=adminMap.has(String(e.user_id));
        const mapUrl=`https://www.openstreetmap.org/?mlat=${encodeURIComponent(e.latitude)}&mlon=${encodeURIComponent(e.longitude)}#map=16/${encodeURIComponent(e.latitude)}/${encodeURIComponent(e.longitude)}`;
        return `<tr><td><b>${esc(displayName(e.user_id))}</b><small>${isAdmin?'Administrator':'Worker'}</small></td><td>${metres(e.distance_from_login_m??e.distance_from_previous_m)}</td><td>${dateLabel(e.captured_at)}</td><td><a class="ldc-location-map-link" href="${mapUrl}" target="_blank" rel="noopener">Open map ↗</a></td><td>${e.review_status==='open'?'<span class="ldc-location-flag">Needs review</span>':'Reviewed'}</td><td>${e.review_status==='open'?`<button type="button" class="ldc-location-review" data-ldc-review-location="${esc(e.id)}">Mark reviewed</button>`:'—'}</td></tr>`;
      }).join('');
      target.innerHTML=`<div class="ldc-location-dashboard">
        <div class="ldc-location-note"><b>Privacy and accuracy:</b> Precise GPS is collected only after the staff member opts in and grants browser permission. Location updates run only while their signed-in portal page is visible. Movement of 5 km or more from the location captured at sign-in is flagged, including gradual travel during a session. GPS estimates can drift and should be checked with the person before action.</div>
        <div class="ldc-location-stats"><div class="ldc-location-stat"><b>${consents.length}</b><small>Staff with location-sharing consent</small></div><div class="ldc-location-stat"><b>${latest.length}</b><small>Staff with a saved location</small></div><div class="ldc-location-stat"><b>${openFlags.length}</b><small>Open location-change flags</small></div></div>
        <div><div class="panel-header"><h3>Location-change flags</h3><button type="button" class="btn tiny" data-ldc-refresh-locations>Refresh</button></div><div class="ldc-location-table-wrap"><table class="ldc-location-table"><thead><tr><th>Staff member</th><th>Distance from sign-in</th><th>Captured</th><th>Map</th><th>Status</th><th>Action</th></tr></thead><tbody>${flagRows||'<tr><td colspan="6">No location changes have been flagged yet.</td></tr>'}</tbody></table></div></div>
        <div><h3>Latest consented staff locations</h3><div class="ldc-location-table-wrap"><table class="ldc-location-table"><thead><tr><th>Staff member</th><th>Branch</th><th>Last captured</th><th>Accuracy</th><th>Map</th><th>Change status</th></tr></thead><tbody>${latestRows||'<tr><td colspan="6">No consented location records are available yet.</td></tr>'}</tbody></table></div></div>
        <small class="muted">Records shown are the most recent 500 location events. This is an opt-in, browser-based monitoring feature, not continuous background tracking. Staff may withdraw consent at any time.</small>
      </div>`;
    }catch(error){target.innerHTML=`<div class="notice-card"><b>Staff location records are unavailable.</b><span>${esc(error.message||error)} Apply the included Supabase migration and refresh this page.</span><button type="button" class="btn tiny" data-ldc-refresh-locations>Retry</button></div>`;}
    finally{state.ownerPanelBusy=false;}
  }
  function scanOwnerPanel(){const target=document.getElementById('ldcLocationMonitoringPanel');if(target&&target.dataset.ldcLoaded!=='true')renderOwnerPanel(target);}
  function refreshOwnerPanel(){const target=document.getElementById('ldcLocationMonitoringPanel');if(target)renderOwnerPanel(target,true);}
  function bindOwnerPanelActions(){
    document.addEventListener('click',event=>{
      const review=event.target.closest('[data-ldc-review-location]');
      if(review){reviewFlag(review.dataset.ldcReviewLocation).catch(error=>alert(error.message||'Could not review this location flag.'));return;}
      if(event.target.closest('[data-ldc-refresh-locations]'))refreshOwnerPanel();
    });
  }
  function observeOwnerPanel(){
    if(state.observer||!document.body)return;
    state.observer=new MutationObserver(scanOwnerPanel);state.observer.observe(document.body,{childList:true,subtree:true});scanOwnerPanel();
    bindOwnerPanelActions();
    if(!state.ownerRefreshTimer)state.ownerRefreshTimer=setInterval(()=>{if(document.visibilityState==='visible')refreshOwnerPanel();},60000);
  }
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')stopWatch();else if(state.client&&state.userId&&state.consented)startWatch();});
  window.addEventListener('pagehide',stopWatch);
  injectStyles();observeOwnerPanel();
  window.LDC_LOCATION_MONITORING={start,stop,prepareLoginCapture:()=>null,renderOwnerPanel,refreshOwnerPanel};
})();
