/* LDC worker sign-in audio greeting. Uses the browser's local speech engine. */
(() => {
  'use strict';
  const button = document.getElementById('workerGreetingBtn');
  const status = document.getElementById('workerGreetingStatus');
  if (!button || !status) return;
  const greeting = 'Welcome to the Workers and Ministry Portal of The Latter Day Church of Christ. We are glad to have you serving with us. Please sign in using your registered email address and password. May God bless you and strengthen you in your service.';
  let activeUtterance = null;
  function setIdle(message) {
    button.classList.remove('is-speaking');
    button.querySelector('span').textContent = 'Listen to welcome greeting';
    status.textContent = message || 'Audio greeting is available on supported browsers.';
    activeUtterance = null;
  }
  button.addEventListener('click', () => {
    const engine = window.speechSynthesis;
    if (!engine || typeof window.SpeechSynthesisUtterance !== 'function') {
      status.textContent = 'Audio playback is not supported by this browser. You can still sign in normally.';
      return;
    }
    if (engine.speaking || engine.pending) {
      engine.cancel(); setIdle('Greeting stopped.'); return;
    }
    const utterance = new window.SpeechSynthesisUtterance(greeting);
    utterance.lang = 'en-NG'; utterance.rate = 0.94; utterance.pitch = 1; utterance.volume = 1;
    const voices = engine.getVoices ? engine.getVoices() : [];
    const preferred = voices.find(voice => /^en-NG$/i.test(voice.lang)) || voices.find(voice => /^en-GB$/i.test(voice.lang)) || voices.find(voice => /^en/i.test(voice.lang));
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => { button.classList.add('is-speaking'); button.querySelector('span').textContent = 'Stop welcome greeting'; status.textContent = 'Playing the welcome greeting…'; };
    utterance.onend = () => setIdle('Welcome greeting completed.');
    utterance.onerror = () => setIdle('Audio could not be played on this device. You can still sign in normally.');
    activeUtterance = utterance; engine.cancel(); engine.speak(utterance);
  });
  window.addEventListener('pagehide', () => { if (activeUtterance && window.speechSynthesis) window.speechSynthesis.cancel(); }, { once: true });
})();
