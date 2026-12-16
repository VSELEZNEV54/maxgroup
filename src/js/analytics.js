(() => {
  'use strict';

  const id = Number(document.currentScript.dataset.metrikaId);
  if (!id) return;
  const consentKey = 'mg-cookie';
  let enabled = false;
  let loaded = false;

  function enable() {
    if (enabled) return;
    enabled = true;
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    if (!loaded) {
      window.ym.l = Date.now();
      const script = document.createElement('script');
      script.src = 'https://mc.yandex.ru/metrika/tag.js';
      script.async = true;
      document.head.append(script);
      loaded = true;
    }
    window.ym(id, 'init', { trackLinks: true, accurateTrackBounce: true, webvisor: false });
  }

  try {
    if (localStorage.getItem(consentKey) === 'all') enable();
  } catch {}

  document.addEventListener('click', event => {
    const choice = event.target.closest('[data-cookie-choice]')?.dataset.cookieChoice;
    if (choice === 'all') enable();
    // посетитель передумал в «Настройках cookie»: Метрика выключается сразу
    else if (choice && enabled) {
      enabled = false;
      window.ym(id, 'destruct');
    }
  });
  window.addEventListener('storage', event => {
    if (event.key !== consentKey) return;
    if (event.newValue === 'all') enable();
    else if (enabled) {
      enabled = false;
      window.ym(id, 'destruct');
    }
  });
  document.addEventListener('lead:sent', event => {
    if (enabled && event.target.hasAttribute('data-server-lead')) {
      window.ym(id, 'reachGoal', 'lead_accepted');
    }
  });
})();
