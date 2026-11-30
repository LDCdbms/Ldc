/* Shared, owner-configurable LDC website footer. */
(() => {
  'use strict';
  const STORE='latterday_workers_admin_v2';
  const FOOTER_SCRIPT_URL=document.currentScript?.src||'';
  const DEFAULT_LOGO_URL=FOOTER_SCRIPT_URL?new URL('../assets/church-logo.jpg',FOOTER_SCRIPT_URL).href:'assets/church-logo.jpg';
  const defaults={churchName:'The Latter Day Church of Christ',footerSubtitle:'Workers & Ministry Database',contactEmail:'',contactPhone:'',mainChurchWebsite:'',facebookUrl:'',whatsappNumber:'',instagramUrl:'',developerName:'Kodemaster Coperation',developerUrl:''};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function currentSettings(passed){let stored={};try{stored=JSON.parse(localStorage.getItem(STORE)||'{}')?.footerSettings||{};}catch(e){}return {...defaults,...stored,...(passed||{})};}
  function safeHttp(value){const v=String(value||'').trim();if(!v)return '';try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)?u.href:'';}catch(e){return '';}}
  const icons={
    facebook:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.3-1.6 1.6-1.6h1.7V3.6c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.1H7.3V13h2.8v8z"/></svg>',
    whatsapp:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11.7 11.7 0 0 0 2.2 17.6L.7 23.1l5.7-1.5A11.7 11.7 0 0 0 20.5 3.5ZM12 21a9.7 9.7 0 0 1-4.9-1.3l-.4-.2-3.4.9.9-3.3-.2-.4A9.7 9.7 0 1 1 12 21Zm5.3-7.3c-.3-.2-1.7-.9-2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.2-.5-2.3-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.6-.1-.2-.7-1.6-.9-2.1-.2-.5-.5-.4-.7-.4h-.6c-.2 0-.6.1-.9.4-.3.3-1.1 1.1-1.1 2.6s1.1 3 1.3 3.2c.2.2 2.2 3.4 5.3 4.7.7.3 1.2.5 1.6.6.7.2 1.3.2 1.8.1.6-.1 1.7-.7 1.9-1.4.2-.7.2-1.3.1-1.4-.1-.1-.3-.2-.6-.4Z"/></svg>',
    instagram:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7Zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.5-3a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Z"/></svg>',
    gmail:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5H5.5A2.5 2.5 0 0 1 3 18.5v-13Zm2 .3v12.7c0 .3.2.5.5.5H8V8.1l4 3.1 4-3.1V19h2.5c.3 0 .5-.2.5-.5V5.8l-7 5.4-7-5.4Z"/></svg>'
  };
  function render(target,passed,base=''){
    if(!target)return;
    const s=currentSettings(passed),mail=String(s.contactEmail||'').trim(),phone=String(s.contactPhone||'').trim(),wa=String(s.whatsappNumber||'').replace(/[^0-9]/g,''),site=safeHttp(s.mainChurchWebsite),fb=safeHttp(s.facebookUrl),ig=safeHttp(s.instagramUrl),dev=safeHttp(s.developerUrl);
    let logoSrc=DEFAULT_LOGO_URL;try{if(base)logoSrc=new URL('assets/church-logo.jpg',new URL(base,location.href)).href;}catch(e){}
    const social=(key,label,href,extra='')=>href?`<a class="ldc-social ldc-social-${key}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}">${icons[key]}<span>${label}</span></a>`:`<span class="ldc-social ldc-social-${key} is-unset" aria-disabled="true" title="Add ${label} in Admin → Website footer settings">${icons[key]}<span>${label}</span></span>`;
    const waLink=wa?`https://wa.me/${wa}`:'';
    target.innerHTML=`<footer class="ldc-site-footer">
      <div class="ldc-footer-main">
        <section class="ldc-footer-brand"><img class="ldc-footer-logo" src="${esc(logoSrc)}" alt="The Latter Day Church of Christ logo"><div><h2>${esc(s.churchName||defaults.churchName)}</h2><p>${esc(s.footerSubtitle||defaults.footerSubtitle)}</p></div></section>
        <section class="ldc-footer-contact"><h3>Contact us</h3>${mail?`<a href="mailto:${esc(mail)}">${esc(mail)}</a>`:'<span class="ldc-footer-unset">Contact email not configured</span>'}${phone?`<a href="tel:${esc(phone.replace(/[^+0-9]/g,''))}">${esc(phone)}</a>`:''}<div class="ldc-footer-visit">${site?`<a class="ldc-footer-main-link" href="${esc(site)}" target="_blank" rel="noopener noreferrer">Visit main church website ↗</a>`:'<span class="ldc-footer-unset">Main church website link not configured</span>'}</div></section>
        <section class="ldc-footer-socials"><h3>Connect with us</h3><div class="ldc-social-row">${social('facebook','Facebook',fb)}${social('whatsapp','WhatsApp',waLink)}${social('instagram','Instagram',ig)}${social('gmail','Gmail',mail?`mailto:${mail}`:'')}</div></section>
      </div>
      <div class="ldc-footer-bottom"><span>© ${new Date().getFullYear()} ${esc(s.churchName||defaults.churchName)}. All rights reserved.</span><span>Developed by ${dev?`<a href="${esc(dev)}" target="_blank" rel="noopener noreferrer">${esc(s.developerName||defaults.developerName)}</a>`:esc(s.developerName||defaults.developerName)}</span></div>
    </footer>`;
  }
  function mount(){document.querySelectorAll('[data-ldc-footer],#ldcGlobalFooter').forEach(el=>render(el,null,el.dataset.base||''));}
  window.LDCFooter={render,mount,defaults:{...defaults}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
})();
