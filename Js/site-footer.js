/* Shared, owner-configurable LDC website footer. */
(() => {
  'use strict';
  const STORE='latterday_workers_admin_v2';
  const FOOTER_SCRIPT_URL=document.currentScript?.src||'';
  const FOOTER_ASSET_VERSION='20261203-footer-cloud-2';
  const DEFAULT_LOGO_URL=FOOTER_SCRIPT_URL?new URL('../assets/church-logo.jpg',FOOTER_SCRIPT_URL).href:'assets/church-logo.jpg';
  let sharedSettings=null;
  let sharedSettingsLoadPromise=null;
  let liveChannel=null;

  // Footer CSS is loaded by this shared module so every route (including public
  // login/recovery pages and dashboards) gets the same presentation.
  function ensureStylesheet(){
    const existing=document.querySelector('link[data-ldc-footer-css],link[href*=' + JSON.stringify('site-footer.css') + ']');
    if(existing){existing.dataset.ldcFooterCss='1';return;}
    let href='../Css/site-footer.css';
    try{if(FOOTER_SCRIPT_URL)href=new URL('../Css/site-footer.css',FOOTER_SCRIPT_URL).href;}catch(_){}
    const link=document.createElement('link');
    link.rel='stylesheet';
    link.href=`${href}${href.includes('?')?'&':'?'}v=${FOOTER_ASSET_VERSION}`;
    link.dataset.ldcFooterCss='1';
    document.head.appendChild(link);
  }
  const defaults={churchName:'The Latter Day Church of Christ',footerSubtitle:'Workers & Ministry Database',contactEmail:'',contactPhone:'',mainChurchWebsite:'',facebookUrl:'',whatsappNumber:'',instagramUrl:'',youtubeUrl:'',developerName:'Kodemaster Coperation',developerUrl:''};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function currentSettings(passed,options={}){
    let stored={};
    try{stored=JSON.parse(localStorage.getItem(STORE)||'{}')?.footerSettings||{};}catch(e){}
    const merged={...defaults,...stored,...(passed||{})};
    // Shared Supabase settings take precedence over a browser's old local copy.
    if(!options.preview&&sharedSettings)Object.assign(merged,sharedSettings);
    return merged;
  }
  function safeHttp(value){const v=String(value||'').trim();if(!v)return '';try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)?u.href:'';}catch(e){return '';}}
  const icons={
    facebook:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.3-1.6 1.6-1.6h1.7V3.6c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.1H7.3V13h2.8v8z"/></svg>',
    whatsapp:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11.7 11.7 0 0 0 2.2 17.6L.7 23.1l5.7-1.5A11.7 11.7 0 0 0 20.5 3.5ZM12 21a9.7 9.7 0 0 1-4.9-1.3l-.4-.2-3.4.9.9-3.3-.2-.4A9.7 9.7 0 1 1 12 21Zm5.3-7.3c-.3-.2-1.7-.9-2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.2-.5-2.3-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.6-.1-.2-.7-1.6-.9-2.1-.2-.5-.5-.4-.7-.4h-.6c-.2 0-.6.1-.9.4-.3.3-1.1 1.1-1.1 2.6s1.1 3 1.3 3.2c.2.2 2.2 3.4 5.3 4.7.7.3 1.2.5 1.6.6.7.2 1.3.2 1.8.1.6-.1 1.7-.7 1.9-1.4.2-.7.2-1.3.1-1.4-.1-.1-.3-.2-.6-.4Z"/></svg>',
    instagram:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7Zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.5-3a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Z"/></svg>',
    youtube:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 23.5 12a31 31 0 0 0-.5-4.8ZM9.7 15.4V8.6l6 3.4z"/></svg>',
    gmail:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5H5.5A2.5 2.5 0 0 1 3 18.5v-13Zm2 .3v12.7c0 .3.2.5.5.5H8V8.1l4 3.1 4-3.1V19h2.5c.3 0 .5-.2.5-.5V5.8l-7 5.4-7-5.4Z"/></svg>'
  };
  function render(target,passed,base='',options={}){
    if(!target)return;
    ensureStylesheet();
    const s=currentSettings(passed,options),mail=String(s.contactEmail||'').trim(),phone=String(s.contactPhone||'').trim(),wa=String(s.whatsappNumber||'').replace(/[^0-9]/g,''),site=safeHttp(s.mainChurchWebsite),fb=safeHttp(s.facebookUrl),ig=safeHttp(s.instagramUrl),yt=safeHttp(s.youtubeUrl),dev=safeHttp(s.developerUrl);
    let logoSrc=DEFAULT_LOGO_URL;try{if(base)logoSrc=new URL('assets/church-logo.jpg',new URL(base,location.href)).href;}catch(e){}
    const social=(key,label,href,extra='')=>href?`<a class="ldc-social ldc-social-${key}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}">${icons[key]}<span>${label}</span></a>`:`<span class="ldc-social ldc-social-${key} is-unset" aria-disabled="true" title="Add ${label} in Admin → Website footer settings">${icons[key]}<span>${label}</span></span>`;
    const waLink=wa?`https://wa.me/${wa}`:'';
    target.innerHTML=`<footer class="ldc-site-footer">
      <div class="ldc-footer-main">
        <section class="ldc-footer-brand"><img class="ldc-footer-logo" src="${esc(logoSrc)}" alt="The Latter Day Church of Christ logo"><div><h2>${esc(s.churchName||defaults.churchName)}</h2><p>${esc(s.footerSubtitle||defaults.footerSubtitle)}</p></div></section>
        <section class="ldc-footer-contact"><h3>Contact us</h3>${mail?`<a href="mailto:${esc(mail)}">${esc(mail)}</a>`:'<span class="ldc-footer-unset">Contact email not configured</span>'}${phone?`<a href="tel:${esc(phone.replace(/[^+0-9]/g,''))}">${esc(phone)}</a>`:''}<div class="ldc-footer-visit">${site?`<a class="ldc-footer-main-link" href="${esc(site)}" target="_blank" rel="noopener noreferrer">Visit main church website ↗</a>`:'<span class="ldc-footer-unset">Main church website link not configured</span>'}</div></section>
        <section class="ldc-footer-socials"><h3>Connect with us</h3><div class="ldc-social-row">${social('facebook','Facebook',fb)}${social('whatsapp','WhatsApp',waLink)}${social('instagram','Instagram',ig)}${social('youtube','YouTube',yt)}${social('gmail','Gmail',mail?`mailto:${mail}`:'')}</div></section>
      </div>
      <div class="ldc-footer-bottom"><span>© ${new Date().getFullYear()} ${esc(s.churchName||defaults.churchName)}. All rights reserved.</span><span>Developed by ${dev?`<a href="${esc(dev)}" target="_blank" rel="noopener noreferrer">${esc(s.developerName||defaults.developerName)}</a>`:esc(s.developerName||defaults.developerName)}</span></div>
    </footer>`;
  }
  function mount(){ensureStylesheet();document.querySelectorAll('[data-ldc-footer],#ldcGlobalFooter').forEach(el=>render(el,null,el.dataset.base||''));}

  function applySharedSettings(value){
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    sharedSettings={...defaults,...value};
    window.LDC_SHARED_FOOTER_SETTINGS={...sharedSettings};
    mount();
    try{window.dispatchEvent(new CustomEvent('ldc:footer-settings-loaded',{detail:{...sharedSettings}}));}catch(_){}
    return {...sharedSettings};
  }

  async function loadSharedSettings(force=false){
    if(sharedSettingsLoadPromise&&!force)return sharedSettingsLoadPromise;
    const client=window.LDC_SUPABASE_CLIENT;
    if(!client?.from)return null;
    sharedSettingsLoadPromise=(async()=>{
      const {data,error}=await client.from('church_site_settings').select('settings').eq('setting_key','global').maybeSingle();
      if(error)throw error;
      if(data?.settings&&typeof data.settings==='object')applySharedSettings(data.settings);
      return data?.settings&&typeof data.settings==='object'&&sharedSettings?{...sharedSettings}:null;
    })();
    try{return await sharedSettingsLoadPromise;}
    catch(error){sharedSettingsLoadPromise=null;console.warn('LDC shared footer settings could not be loaded from Supabase. Check the church_site_settings migration and public SELECT policy.',error?.message||error);return null;}
  }

  function connectLiveUpdates(){
    const client=window.LDC_SUPABASE_CLIENT;
    if(liveChannel||!client?.channel)return;
    try{
      liveChannel=client.channel('ldc-public-footer-settings-live')
        .on('postgres_changes',{event:'*',schema:'public',table:'church_site_settings'},()=>{loadSharedSettings(true).catch(()=>{});})
        .subscribe();
    }catch(error){console.warn('LDC footer live updates are not available:',error?.message||error);}
  }

  window.LDCFooter={render,mount,loadSharedSettings,applySharedSettings,defaults:{...defaults}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
  // Some portal pages include this script before Supabase's client bundle. Try
  // immediately when possible and retry after all page scripts have loaded.
  if(window.LDC_SUPABASE_CLIENT){loadSharedSettings().then(()=>connectLiveUpdates()).catch(()=>{});}
  window.addEventListener('load',()=>{if(window.LDC_SUPABASE_CLIENT)loadSharedSettings().then(()=>connectLiveUpdates()).catch(()=>{});},{once:true});
})();
