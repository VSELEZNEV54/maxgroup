(() => {
  'use strict';
  const dialog = document.getElementById('modal-chat');
  if (!dialog) return;
  const find = (selector) => dialog.querySelector(selector);
  const compose = find('[data-chat-question]');
  const question = compose.elements.question;
  const lead = find('[data-chat-lead]');
  const log = find('[data-chat-log]');
  const scrollArea = find('.chat__scroll');
  log.tabIndex = -1;
  const toggle = document.querySelector('[data-chat-toggle]');
  // На компьютере круга нет: переписку сразу открывает «Чат с менеджером» в нижнем «острове».
  const openers = [...document.querySelectorAll('[data-chat-open]')];
  let opener = toggle;
  const faces = [...toggle.querySelectorAll('.chat-launch__face:not(.chat-launch__face--manager)')];
  const managerFace = toggle.querySelector('.chat-launch__face--manager');
  const badges = [...document.querySelectorAll('[data-chat-badge]')];
  let unread = false;
  let seen = false;
  const menu = find('[data-chat-menu]');
  const room = find('[data-chat-room]');
  const enter = find('[data-chat-enter]');
  const back = find('[data-chat-back]');
  const contact = find('[data-chat-contact]');
  const viewport = window.visualViewport;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const compactLayout = window.matchMedia('(max-width: 720px)');
  let faceIndex = 0;
  let rotation;
  function syncRotation() {
    window.clearInterval(rotation);
    // Пока сообщение Валерия не открыто, на круге его лицо, а значки не сменяются.
    managerFace?.toggleAttribute('data-current', unread);
    faces[faceIndex]?.toggleAttribute('data-current', !unread);
    if (unread || dialog.open || document.hidden || reducedMotion.matches || faces.length < 2) return;
    rotation = window.setInterval(() => {
      faces[faceIndex].removeAttribute('data-current');
      faceIndex = (faceIndex + 1) % faces.length;
      faces[faceIndex].setAttribute('data-current', '');
    }, 4000);
  }
  reducedMotion.addEventListener('change', syncRotation);
  document.addEventListener('visibilitychange', syncRotation);
  syncRotation();

  function fitKeyboard() {
    if (!dialog.open || room.hidden || !viewport) return;
    if (viewport.scale === 1) {
      dialog.style.setProperty('--chat-viewport-height', viewport.height + 'px');
      dialog.style.setProperty('--chat-viewport-top', viewport.offsetTop + 'px');
    } else {
      dialog.style.removeProperty('--chat-viewport-height');
      dialog.style.removeProperty('--chat-viewport-top');
    }
  }
  viewport?.addEventListener('resize', fitKeyboard);
  viewport?.addEventListener('scroll', fitKeyboard);

  // Полноэкранная переписка на телефоне удерживает фокус в нативном диалоге.
  function syncDialogMode() {
    if (!dialog.open) return;
    const fullScreen = compactLayout.matches && !room.hidden;
    if (dialog.matches(':modal') === fullScreen) return;
    const active = document.activeElement;
    dialog.close();
    if (fullScreen) dialog.showModal();
    else dialog.show();
    if (dialog.contains(active) && !active.closest('[hidden]')) active.focus({ preventScroll: true });
  }
  compactLayout.addEventListener('change', () => {
    syncDialogMode();
    fitKeyboard();
  });

  function showMenu() {
    menu.hidden = false;
    room.hidden = true;
    dialog.setAttribute('aria-labelledby', 'chat-menu-title');
    toggle.setAttribute('aria-label', 'Закрыть окно связи');
  }

  const pauseVideos = () => document.querySelectorAll('video:not([aria-hidden="true"])').forEach((v) => v.pause());
  toggle.addEventListener('click', () => {
    if (dialog.open) { dialog.close(); return; }
    pauseVideos();
    opener = toggle;
    const toRoom = unread;
    showMenu();
    dialog.show();
    toggle.setAttribute('aria-expanded', 'true');
    // Нажали на круг с «1» — сразу переписка с Валерием, а не список способов связи.
    if (toRoom) enterRoom();
    syncRotation();
  });
  openers.forEach((button) => button.addEventListener('click', () => {
    if (dialog.open) { dialog.close(); return; }
    pauseVideos();
    opener = button;
    dialog.show();
    button.setAttribute('aria-expanded', 'true');
    enterRoom();
  }));
  function enterRoom() {
    if (unread) {
      const greeting = log.firstElementChild;
      greeting?.classList.add('is-arriving');
      greeting?.addEventListener('animationend', () => greeting.classList.remove('is-arriving'), { once: true });
      setUnread(false);
    }
    seen = true;
    saveMessageState('read');
    menu.hidden = true;
    room.hidden = false;
    dialog.setAttribute('aria-labelledby', 'chat-title');
    toggle.setAttribute('aria-label', 'Закрыть чат');
    syncDialogMode();
    fitKeyboard();
    let target = log;
    if (!compose.hidden) target = question;
    else if (!contact.hidden && !lead.classList.contains('is-sent')) target = lead.elements.name;
    target.focus({ preventScroll: true });
  }
  enter.addEventListener('click', enterRoom);
  back.addEventListener('click', () => {
    showMenu();
    syncDialogMode();
    enter.focus({ preventScroll: true });
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Связаться с нами');
    openers.forEach((button) => button.setAttribute('aria-expanded', 'false'));
    syncRotation();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-modal-close]')) {
      dialog.close();
      opener.focus({ preventScroll: true });
    }
  });
  document.addEventListener('click', (event) => {
    if (dialog.open && !dialog.contains(event.target) && !toggle.contains(event.target) && !event.target.closest('[data-chat-open]')) dialog.close();
  });
  document.addEventListener('keydown', (event) => {
    if (dialog.open && event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
      opener.focus({ preventScroll: true });
    }
  });

  // «Сообщение от Валерия»: посетитель пролистал страницу — на аватаре красный кружок «1», по нажатию открывается переписка.
  // Одно на визит: пока его не открыли, кружок переходит на следующие страницы (sessionStorage).
  const messageKey = 'mg-chat-message';
  function loadMessageState() {
    try { return sessionStorage.getItem(messageKey); } catch { return null; }
  }
  function saveMessageState(value) {
    try { sessionStorage.setItem(messageKey, value); } catch { /* браузер запретил хранилище */ }
  }
  function setUnread(on) {
    unread = on;
    badges.forEach((badge) => { badge.hidden = !on; });
    openers.forEach((button) => {
      button.classList.toggle('has-unread', on);
      if (on) button.setAttribute('aria-label', 'Чат с менеджером: новое сообщение от Валерия');
      else button.removeAttribute('aria-label');
    });
    if (!dialog.open) toggle.setAttribute('aria-label', on ? 'Новое сообщение от Валерия' : 'Связаться с нами');
    syncRotation();
  }
  const messageState = loadMessageState();
  if (messageState === 'new') setUnread(true);
  else if (messageState !== 'read') {
    const arrive = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0 || window.scrollY < Math.min(window.innerHeight * 1.2, scrollable * 0.6)) return;
      window.removeEventListener('scroll', arrive);
      window.setTimeout(() => {
        if (seen) return;
        saveMessageState('new');
        setUnread(true);
      }, 1200);
    };
    window.addEventListener('scroll', arrive, { passive: true });
  }

  function revealInChat(element) {
    if (!dialog.open || room.hidden) return;
    const overflow = element.getBoundingClientRect().bottom - scrollArea.getBoundingClientRect().bottom;
    if (overflow > 0) scrollArea.scrollTop += overflow;
  }
  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  compose.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = question.value.trim();
    if (!text || compose.hidden) return;
    compose.hidden = true;
    const customer = document.createElement('p');
    customer.className = 'chat__message chat__message--user';
    customer.textContent = text;
    const typing = document.createElement('p');
    typing.className = 'chat__message chat__typing';
    typing.innerHTML = '<span class="sr-only">Валерий печатает…</span><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i>';
    log.append(customer, typing);
    log.focus({ preventScroll: true });
    revealInChat(typing);

    await wait(1500);
    const acknowledgment = 'Мы приняли ваш вопрос. Оставьте имя и телефон — мы свяжемся с вами и подберём подходящее решение.';
    const reply = document.createElement('p');
    reply.className = 'chat__message chat__message--reply';
    reply.textContent = acknowledgment;
    typing.replaceWith(reply);
    lead.elements.conversation.value = 'Клиент: ' + text + '\nМакс Групп: ' + acknowledgment;
    revealInChat(reply);

    await wait(750);
    contact.hidden = false;
    if (dialog.open && !room.hidden) {
      // Оставляем ответ над формой, прокручивая только переписку.
      scrollArea.scrollTop = reply.getBoundingClientRect().top - log.getBoundingClientRect().top;
    }
  });
  lead.addEventListener('lead:sent', () => {
    lead.querySelector('[data-success-title]').textContent = lead.hasAttribute('data-server-lead')
      ? 'Спасибо! Валерий свяжется с вами по указанному телефону.'
      : 'Вопрос готов. Отправьте его Валерию в WhatsApp.';
  });
  document.addEventListener('play', (event) => {
    if (dialog.open && event.target.matches('video:not([aria-hidden="true"])')) dialog.close();
  }, true);
})();
