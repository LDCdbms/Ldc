/* LDC shared live activity stream — authenticated staff only. */
(() => {
  'use strict';
  if (window.LDCLiveActivity) return;
  const state = { client:null, userId:null, channel:null, host:null, rows:[], seenAt:null, status:'CONNECTING', portal:'staff', initialized:false, panelOpen:false };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const storageKey = () => `ldc-live-activity-seen:${state.userId || 'unknown'}`;
  const newestAt = () => state.rows.reduce((latest,row)=>!latest||String(row.created_at)>latest?String(row.created_at):latest,null);
  const unreadCount = () => state.rows.filter(row => !state.seenAt || String(row.created_at)>state.seenAt).length;
  const timeLabel = value => { const date=new Date(value); return Number.isNaN(date.getTime())?'Just now':date.toLocaleString([], {dateStyle:'medium',timeStyle:'short'}); };
  function injectStyles(){
    if(document.getElementById('ldc-live-activity-css'))return;
    const style=document.createElement('style');style.id='ldc-live-activity-css';style.textContent=`
      .ldc-live-activity-host{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;z-index:80}
      .ldc-live-activity-trigger{position:relative;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border:1px solid rgba(100,116,139,.28);border-radius:12px;background:rgba(255,255,255,.12);color:inherit;font-size:19px;cursor:pointer}
      .ldc-live-activity-trigger:focus-visible,.ldc-live-activity-panel button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}
      .ldc-live-activity-badge{position:absolute;right:-5px;top:-5px;min-width:18px;height:18px;padding:0 4px;border-radius:99px;background:#dc2626;color:#fff;font:700 10px/18px system-ui;text-align:center;border:2px solid #fff}
      .ldc-live-activity-panel{position:absolute;right:0;top:calc(100% + 10px);width:min(390px,calc(100vw - 22px));max-height:min(72vh,620px);overflow:hidden;background:#fff;color:#172033;border:1px solid #dbe3ef;border-radius:16px;box-shadow:0 18px 48px rgba(15,23,42,.23);z-index:9999;text-align:left}
      .ldc-live-activity-panel[hidden]{display:none}
      .ldc-live-activity-head{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:13px 15px;border-bottom:1px solid #e5eaf2;background:#f8fafc}
      .ldc-live-activity-head strong{font-size:14px}.ldc-live-activity-status{font-size:11px;color:#64748b;margin-top:3px}
      .ldc-live-activity-actions{display:flex;align-items:center;gap:8px}.ldc-live-activity-actions button{border:0;background:transparent;color:#1d4ed8;font-size:11px;font-weight:700;cursor:pointer;padding:4px}
      .ldc-live-activity-list{overflow:auto;max-height:calc(min(72vh,620px) - 112px);padding:6px 10px}
      .ldc-live-activity-item{padding:11px 8px;border-bottom:1px solid #edf1f6;display:grid;grid-template-columns:28px 1fr;gap:9px}
      .ldc-live-activity-item:last-child{border-bottom:0}.ldc-live-activity-icon{width:28px;height:28px;border-radius:9px;background:#eaf2ff;color:#1d4ed8;display:grid;place-items:center;font-size:14px}
      .ldc-live-activity-item strong{display:block;font-size:12px;line-height:1.35}.ldc-live-activity-item p{margin:3px 0 4px;color:#475569;font-size:12px;line-height:1.4}.ldc-live-activity-item small{color:#94a3b8;font-size:10px}
      .ldc-live-activity-empty{padding:24px 12px;text-align:center;color:#64748b;font-size:12px}
      .ldc-live-activity-foot{padding:10px 13px;border-top:1px solid #e5eaf2;background:#f8fafc;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:#64748b}
      .ldc-live-activity-alert{position:fixed;right:16px;top:76px;z-index:10000;max-width:min(370px,calc(100vw - 30px));background:#102a43;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:13px;padding:12px 15px;box-shadow:0 12px 34px rgba(0,0,0,.24);font:12px/1.45 system-ui;animation:ldcActivityIn .18s ease-out}
      .ldc-live-activity-alert strong{display:block;margin-bottom:3px;font-size:13px}
      @keyframes ldcActivityIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
      @media(max-width:650px){.ldc-live-activity-trigger{width:36px;height:36px}.ldc-live-activity-panel{position:fixed;top:68px;right:10px}.ldc-live-activity-alert{top:70px;right:10px}}
    `;document.head.appendChild(style);
  }
  function render(){
    if(!state.host||!document.contains(state.host))return;
    const count=unreadCount();
    state.host.innerHTML=`<button class="ldc-live-activity-trigger" type="button" aria-label="Church live updates" aria-expanded="false" title="Live church updates">🔔${count?`<span class="ldc-live-activity-badge">${count>99?'99+':count}</span>`:''}</button>
      <section class="ldc-live-activity-panel" ${state.panelOpen?'':'hidden'} aria-label="Live church activities">
        <div class="ldc-live-activity-head"><div><strong>Church live updates</strong><div class="ldc-live-activity-status">${state.status==='SUBSCRIBED'?'● Live connection':state.status==='CHANNEL_ERROR'?'Connection interrupted':'Connecting to live updates…'}</div></div><div class="ldc-live-activity-actions"><button type="button" data-ldc-enable-alerts>Enable browser alerts</button><button type="button" data-ldc-mark-seen>Mark seen</button></div></div>
        <div class="ldc-live-activity-list">${state.rows.length?state.rows.slice(0,60).map(row=>`<article class="ldc-live-activity-item"><span class="ldc-live-activity-icon">${row.event_key?.includes('attendance')?'✓':row.event_key?.includes('member')?'♙':row.event_key?.includes('branch')?'⌖':'•'}</span><div><strong>${esc(row.title)}</strong><p>${esc(row.message)}${row.branch_name?` · ${esc(row.branch_name)}`:''}</p><small>${esc(row.actor_name||'Church team')} · ${esc(timeLabel(row.created_at))}</small></div></article>`).join(''):'<div class="ldc-live-activity-empty">No recent activity has been recorded yet.</div>'}</div>
        <div class="ldc-live-activity-foot"><span>Updates for signed-in workers and administrators</span><span>${state.status==='SUBSCRIBED'?'LIVE':'OFFLINE'}</span></div>
      </section>`;
    const trigger=state.host.querySelector('.ldc-live-activity-trigger'),panel=state.host.querySelector('.ldc-live-activity-panel');
    trigger.addEventListener('click',()=>{panel.hidden=!panel.hidden;state.panelOpen=!panel.hidden;trigger.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden)markSeen();});
    state.host.querySelector('[data-ldc-mark-seen]')?.addEventListener('click',markSeen);
    state.host.querySelector('[data-ldc-enable-alerts]')?.addEventListener('click',async()=>{
      if(!('Notification' in window)){alert('This browser does not support desktop or browser notifications. Live updates will still appear inside the portal.');return;}
      try{const permission=await Notification.requestPermission();state.host.querySelector('.ldc-live-activity-status').textContent=permission==='granted'?'Phone/browser alerts enabled while this site is open.': 'Alerts were not enabled. In-portal live updates remain active.';}catch(_){alert('Notification permission could not be requested in this browser.');}
    });
  }
  function markSeen(){const latest=newestAt()||new Date().toISOString();state.seenAt=latest;try{localStorage.setItem(storageKey(),latest);}catch(_){}render();}
  function showToast(row){
    const alertBox=document.createElement('div');alertBox.className='ldc-live-activity-alert';alertBox.innerHTML=`<strong>${esc(row.title||'Church update')}</strong>${esc(row.message||'A new church activity was recorded.')}${row.branch_name?` · ${esc(row.branch_name)}`:''}`;document.body.appendChild(alertBox);setTimeout(()=>alertBox.remove(),6000);
    try{if(navigator.vibrate)navigator.vibrate([70,40,70]);}catch(_){}
    if('Notification' in window&&Notification.permission==='granted'&&document.visibilityState!=='visible'){try{new Notification(row.title||'Church update',{body:row.message||'A new church activity was recorded.'});}catch(_){}}
  }
  function receive(row){
    if(!row||!row.id||state.rows.some(x=>String(x.id)===String(row.id)))return;
    state.rows.unshift(row);state.rows=state.rows.slice(0,100);render();showToast(row);
    document.dispatchEvent(new CustomEvent('ldc-activity-update',{detail:row}));
  }
  async function load(isPoll=false){
    const {data,error}=await state.client.from('church_activity_stream').select('id,event_key,title,message,resource_type,record_id,actor_user_id,actor_name,branch_id,branch_name,created_at').order('created_at',{ascending:false}).limit(100);
    if(error)throw error;
    const incoming=data||[];
    if(isPoll&&state.initialized){const oldIds=new Set(state.rows.map(r=>String(r.id)));incoming.filter(r=>!oldIds.has(String(r.id))).reverse().forEach(receive);}
    state.rows=incoming;
    let persisted=null;try{persisted=localStorage.getItem(storageKey());}catch(_){}
    state.seenAt=persisted||state.seenAt||newestAt()||new Date().toISOString();
    render();
  }
  function mount({client,host,portal='staff'}={}){
    if(!client||!host)return;
    injectStyles();state.host=host;state.portal=portal;state.client=client;
    const doMount=async()=>{
      try{const {data,error}=await client.auth.getUser();if(error)throw error;if(!data?.user)throw new Error('Signed-in user not found.');const userId=data.user.id;
        if(state.userId&&state.userId!==userId&&state.channel){try{await client.removeChannel(state.channel);}catch(_){}state.channel=null;}
        state.userId=userId;render();
        if(!state.initialized||!state.rows.length){await load();state.initialized=true;}
        if(!state.channel){state.channel=client.channel('ldc-live-activity-'+userId).on('postgres_changes',{event:'INSERT',schema:'public',table:'church_activity_stream'},payload=>receive(payload.new)).subscribe(status=>{state.status=status;render();});}
        if(!state.pollTimer){state.pollTimer=window.setInterval(()=>{if(document.visibilityState==='visible'&&state.client)load(true).catch(error=>console.warn('LDC activity fallback refresh:',error?.message||error));},60000);}
        if(!state.focusHandler){state.focusHandler=()=>{if(document.visibilityState==='visible'&&state.client)load(true).catch(()=>{});};document.addEventListener('visibilitychange',state.focusHandler);window.addEventListener('focus',state.focusHandler);}
      }catch(error){state.status='CHANNEL_ERROR';render();console.warn('LDC live activity stream:',error?.message||error);}
    };
    doMount();
    if(!state.outsideHandler){document.addEventListener('click',event=>{if(!state.host?.contains(event.target)){const panel=state.host?.querySelector('.ldc-live-activity-panel'),trigger=state.host?.querySelector('.ldc-live-activity-trigger');if(panel){panel.hidden=true;state.panelOpen=false;trigger?.setAttribute('aria-expanded','false');}}});state.outsideHandler=true;}
  }
  window.LDCLiveActivity={mount};
})();
