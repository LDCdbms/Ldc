/* LDC universal state manager. Works offline with local SVG illustrations. */
(function(){
  'use strict';
  if(window.LDC_PAGE_STATES) return;
  const VERSION='20261130-states-1';
  const IMG={loading:'loading.svg',offline:'offline.svg',empty:'empty.svg','no-results':'no-results.svg',error:'error.svg',success:'success.svg',forbidden:'forbidden.svg',maintenance:'maintenance.svg',upload:'upload.svg','not-found':'not-found.svg',session:'forbidden.svg',slow:'loading.svg'};
  const COPY={
    offline:['You are offline','Your internet connection is unavailable. Reconnect to continue using the live church portal.','Connection status'],
    loading:['Loading content','Please wait while the requested information is being loaded.','Please wait'],
    slow:['This is taking longer than usual','The page is still waiting for a response. Check your connection and try again.','Still loading'],
    error:['We could not load this content','Something interrupted the request. Please try again.','Request problem'],
    success:['Completed successfully','Your action has been completed.','Success'],
    empty:['Nothing to display yet','There is no information available in this section yet.','No content'],
    'no-results':['No matching results','Try changing your search words or filters.','Search'],
    forbidden:['Access restricted','Your account does not have permission to open this section. Contact an administrator if you believe this is a mistake.','Permission'],
    session:['Please sign in again','Your session may have expired. Sign in again to continue securely.','Account session'],
    maintenance:['Service temporarily unavailable','This section is temporarily unavailable. Please try again later.','Maintenance'],
    'not-found':['Page or record not found','The requested page or record could not be found. Return to the dashboard and try again.','Not found'],
    upload:['Uploading your file','Keep this page open while your file is being sent.','Upload']
  };
  let overlay=null,toast=null,indicator=null,activeRequests=0,slowTimer=null,toastTimer=null,toastKind='',submitTimer=null,submissionActive=false,lastNotices={},loginObserver=null;
  const stateScript=document.currentScript;
  const assetBase=new URL('../assets/states/', stateScript&&stateScript.src?stateScript.src:new URL('Js/page-states.js',location.href)).href;
  function asset(type){return assetBase+(IMG[type]||IMG.error)+'?v='+VERSION;}
  function ensureUI(){
    if(!document.body)return false;
    if(!overlay){
      overlay=document.createElement('div');overlay.id='ldcStateOverlay';overlay.hidden=true;overlay.setAttribute('role','alertdialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-live','assertive');
      overlay.innerHTML='<section class="ldc-state-card"><img class="ldc-state-image" alt=""><p class="ldc-state-eyebrow"></p><h2 class="ldc-state-title"></h2><p class="ldc-state-message"></p><div class="ldc-state-actions"><button class="ldc-state-btn primary" type="button" data-ldc-state-action="retry">Try again</button><button class="ldc-state-btn" type="button" data-ldc-state-action="close">Dismiss</button></div></section>';
      document.body.appendChild(overlay);
    }
    if(!toast){toast=document.createElement('div');toast.id='ldcStateToast';toast.hidden=true;toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');toast.innerHTML='<img class="ldc-toast-image" alt=""><div class="ldc-toast-copy"><p class="ldc-toast-title"></p><p class="ldc-toast-message"></p></div><button class="ldc-toast-close" type="button" aria-label="Dismiss notification">×</button>';document.body.appendChild(toast);toast.querySelector('.ldc-toast-close').addEventListener('click',hideToast);}
    if(!indicator){indicator=document.createElement('div');indicator.id='ldcRequestIndicator';indicator.hidden=true;indicator.innerHTML='<img alt="" src="'+asset('loading')+'"><span>Loading live information…</span>';document.body.appendChild(indicator);}
    return true;
  }
  function ensureReady(fn){if(ensureUI())fn();else document.addEventListener('DOMContentLoaded',()=>{if(ensureUI())fn();},{once:true});}
  function clearToastTimer(){if(toastTimer){clearTimeout(toastTimer);toastTimer=null;}}
  function hideToast(){clearToastTimer();if(toast)toast.hidden=true;toastKind='';}
  function notify(type,title,message,options={}){
    const cfg=COPY[type]||COPY.error;
    ensureReady(()=>{
      toast.querySelector('img').src=asset(type);toast.querySelector('img').alt=cfg[2];
      toast.querySelector('.ldc-toast-title').textContent=title||cfg[0];toast.querySelector('.ldc-toast-message').textContent=message||cfg[1];toast.hidden=false;toastKind=type;
      clearToastTimer();if(options.duration!==0)toastTimer=setTimeout(hideToast,options.duration||6200);
    });
  }
  function show(type,title,message,options={}){
    const cfg=COPY[type]||COPY.error;
    if(options.blocking===false){notify(type,title,message,options);return;}
    ensureReady(()=>{
      overlay.querySelector('.ldc-state-image').src=asset(type);overlay.querySelector('.ldc-state-image').alt=cfg[2];
      overlay.querySelector('.ldc-state-eyebrow').textContent=options.eyebrow||cfg[2];overlay.querySelector('.ldc-state-title').textContent=title||cfg[0];overlay.querySelector('.ldc-state-message').textContent=message||cfg[1];
      const retry=overlay.querySelector('[data-ldc-state-action="retry"]');retry.hidden=options.retry===false;retry.textContent=options.retryLabel||'Try again';
      const close=overlay.querySelector('[data-ldc-state-action="close"]');close.hidden=options.dismiss===false;
      overlay.hidden=false;overlay.dataset.state=type;
    });
  }
  function hide(){if(overlay)overlay.hidden=true;}
  function retry(){hide();location.reload();}
  function stateFromEvent(e){const d=e.detail||{};if(d.type==='hide'){hide();return;}if(d.type==='toast'){notify(d.state||'error',d.title,d.message,d.options||{});return;}show(d.type||'error',d.title,d.message,d.options||{});}
  window.addEventListener('ldc:page-state',stateFromEvent);
  document.addEventListener('click',e=>{const a=e.target.closest('[data-ldc-state-action]');if(!a)return;const action=a.dataset.ldcStateAction;if(action==='retry')retry();else if(action==='close')hide();});

  // Browser/network status.
  window.addEventListener('offline',()=>show('offline',null,null,{retryLabel:'Check connection'}));
  window.addEventListener('online',()=>{hide();notify('success','Connection restored','Your device is back online. The portal can now reconnect.',{duration:4200});});
  if(navigator.onLine===false)document.addEventListener('DOMContentLoaded',()=>show('offline'));

  function showIndicator(){ensureReady(()=>{if(indicator)indicator.hidden=false;});}
  function hideIndicator(){if(indicator)indicator.hidden=true;}
  function requestStart(){activeRequests++;if(activeRequests===1){setTimeout(()=>{if(activeRequests>0)showIndicator();},650);slowTimer=setTimeout(()=>{if(activeRequests>0&&!document.hidden)show('slow',null,null,{blocking:true,retryLabel:'Reload page'});},14000);}}
  function requestEnd(){activeRequests=Math.max(0,activeRequests-1);if(activeRequests===0){hideIndicator();if(slowTimer){clearTimeout(slowTimer);slowTimer=null;}if(submissionActive){submissionActive=false;if(submitTimer){clearTimeout(submitTimer);submitTimer=null;}if(toastKind==='loading')hideToast();}}}
  function noticeOnce(key,type,title,msg){const now=Date.now();if(lastNotices[key]&&now-lastNotices[key]<9000)return;lastNotices[key]=now;notify(type,title,msg);}
  function inspectResponse(res){if(res.ok)return;const u=String(res.url||'');if(res.status===401){noticeOnce('401','session','Sign-in may be required','Your session may have expired. Please sign in again if the action does not continue.');}
    else if(res.status===403){noticeOnce('403','forbidden','Permission required','Your account may not have access to this action. Contact the church administrator if access is needed.');}
    else if(res.status===404){noticeOnce('404','not-found','Requested item not found','The server could not find the requested item. Refresh the page or return to the dashboard.');}
    else if(res.status===429){noticeOnce('429','error','Too many requests','The service is busy. Wait a moment and try again.');}
    else if(res.status>=500){noticeOnce('5xx','error','Service temporarily unavailable','The server returned an error while loading content. Please retry in a moment.');}
  }
  if(typeof window.fetch==='function'){
    const nativeFetch=window.fetch.bind(window);
    window.fetch=function(){requestStart();return nativeFetch.apply(this,arguments).then(res=>{inspectResponse(res);return res;}).catch(err=>{if(navigator.onLine===false)show('offline');else noticeOnce('network','error','Network request failed','The website could not reach the service. Check your connection and retry.');throw err;}).finally(requestEnd);};
  }
  if(window.XMLHttpRequest&&XMLHttpRequest.prototype){
    const oldOpen=XMLHttpRequest.prototype.open,oldSend=XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open=function(method,url){this.__ldcUrl=url;return oldOpen.apply(this,arguments);};
    XMLHttpRequest.prototype.send=function(){const xhr=this;requestStart();let ended=false;const end=()=>{if(ended)return;ended=true;requestEnd();};
      xhr.addEventListener('load',()=>{if(xhr.status===401)noticeOnce('xhr401','session','Sign-in may be required','Please sign in again if your session has expired.');else if(xhr.status===403)noticeOnce('xhr403','forbidden','Permission required','Your account may not have permission for this action.');else if(xhr.status>=500)noticeOnce('xhr5xx','error','Service temporarily unavailable','The server could not complete this request.');end();},{once:true});
      xhr.addEventListener('error',()=>{if(navigator.onLine===false)show('offline');else noticeOnce('xhrnetwork','error','Connection problem','The website could not complete a network request. Try again.');end();},{once:true});xhr.addEventListener('timeout',()=>{noticeOnce('xhrtimeout','error','Request timed out','The service did not respond in time. Please retry.');end();},{once:true});xhr.addEventListener('abort',end,{once:true});
      return oldSend.apply(this,arguments);
    };
  }

  // Form feedback, including login and HR applications. Existing validation and handlers remain in control.
  document.addEventListener('submit',e=>{
    const form=e.target;if(!(form instanceof HTMLFormElement)||form.hasAttribute('data-ldc-skip-state'))return;
    if(typeof form.checkValidity==='function'&&!form.checkValidity())return;
    submissionActive=true;notify('loading','Submitting information','Please keep this page open while your information is submitted.',{duration:0});
    if(submitTimer)clearTimeout(submitTimer);
    submitTimer=setTimeout(()=>{if(submissionActive){submissionActive=false;if(toastKind==='loading')notify('slow','Submission is taking longer','The request has not confirmed completion yet. Check the page for a result before submitting again.',{duration:9000});}},16000);
  },true);

  // Attach a small illustration to explicit and recognizable empty-result placeholders.
  function enhanceEmptyStates(){
    const selectors='[data-empty-state],.empty-state,.empty-results,.no-results,.empty-message';
    document.querySelectorAll(selectors).forEach(el=>addEmptyImage(el,'empty'));
    const re=/^no\s+(workers?|records?|data|announcements?|results?|branches?|members?|messages?|events?|requests?|applications?|items?|notifications?|files?|departments?|administrators?|attendance|submissions?)\b/i;
    document.querySelectorAll('td,p,div,section,li').forEach(el=>{
      if(el.querySelector('.ldc-empty-state-image')||el.closest('.ldc-empty-state-enhanced')||el.children.length>5)return;
      const text=(el.innerText||el.textContent||'').trim();
      if(text.length>0&&text.length<180&&re.test(text))addEmptyImage(el,/result|match/i.test(text)?'no-results':'empty');
    });
  }
  function addEmptyImage(el,type){if(!el||el.querySelector(':scope > .ldc-empty-state-image'))return;const img=document.createElement('img');img.className='ldc-empty-state-image';img.src=asset(type);img.alt=type==='no-results'?'No search results':'No content available';el.classList.add('ldc-empty-state-enhanced');el.insertBefore(img,el.firstChild);}
  function observeContent(){enhanceEmptyStates();const target=document.body;if(!target||!window.MutationObserver)return;let pending=false;const mo=new MutationObserver(()=>{if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;enhanceEmptyStates();updateLoginLogoMotion();});});mo.observe(target,{subtree:true,childList:true,characterData:true});}

  // Move the worker/admin login logo gently from side to side only while a login view is visible.
  function updateLoginLogoMotion(){
    const workerAuth=document.querySelector('#authView:not(.hidden)')&&!document.querySelector('#dashboardView:not(.hidden)');
    const adminAuth=!!document.querySelector('.admin-login-wrap .admin-login-card, #adminRoot[data-page="login"] .admin-login-card')&&!document.querySelector('.admin-layout');
    const enabled=!!(workerAuth||adminAuth);
    const selectors=['#authView .login-brand-emblem img','#authView .brand img','.admin-login-wrap .login-logo img','#adminRoot .login-logo img'];
    document.querySelectorAll(selectors.join(',')).forEach(img=>img.classList.toggle('ldc-login-logo-motion',enabled));
  }

  // Runtime JS errors and rejected promises get a visible but non-blocking error state.
  window.addEventListener('error',e=>{if(e.target&&e.target!==window)return;noticeOnce('js-error','error','A page feature encountered a problem','Refresh the page. If the issue continues, contact the church administrator.');});
  window.addEventListener('unhandledrejection',()=>noticeOnce('promise-error','error','A request could not be completed','Please retry the action. If the problem continues, reload the page.'));

  document.addEventListener('DOMContentLoaded',()=>{
    document.documentElement.classList.remove('ldc-page-preload');
    if(ensureUI()){
      observeContent();updateLoginLogoMotion();
      if(navigator.onLine===false)show('offline');
    }
  });
  window.addEventListener('load',()=>document.documentElement.classList.remove('ldc-page-preload'));
  document.documentElement.classList.add('ldc-page-preload');

  window.LDC_PAGE_STATES=Object.freeze({
    show:(type,title,message,options)=>show(type,title,message,options),
    notify:(type,title,message,options)=>notify(type,title,message,options),
    hide,
    empty:(element,message)=>{const el=typeof element==='string'?document.querySelector(element):element;if(!el)return;addEmptyImage(el,'empty');if(message){const p=el.querySelector('[data-empty-message]');if(p)p.textContent=message;}},
    noResults:(element,message)=>{const el=typeof element==='string'?document.querySelector(element):element;if(!el)return;addEmptyImage(el,'no-results');if(message)el.setAttribute('aria-label',message);},
    setLoading:(active,message)=>{if(active)notify('loading','Loading content',message||COPY.loading[1],{duration:0});else hideToast();},
    track:async(promise,label)=>{notify('loading',label||'Working…','Please wait while this action is completed.',{duration:0});try{const result=await promise;notify('success','Completed successfully','The action has completed.',{duration:4500});return result;}catch(err){notify('error','Action could not be completed',err&&err.message?err.message:'Please try again.');throw err;}},
    version:VERSION
  });
})();
