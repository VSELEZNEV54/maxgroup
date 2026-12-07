(() => {
  'use strict';

  const selection = document.getElementById('modal-visit-selection');
  const contacts = document.getElementById('modal-visit-contacts');
  if (!selection || !contacts || typeof selection.showModal !== 'function' || window.top !== window.self) return;

  const selectionDelay = 90_000;
  const contactsDelay = 6 * 60_000;
  const sessionKey = 'mg-visitor-offers';
  let timer;
  let state = readVisit();

  function readVisit() {
    try {
      const value = JSON.parse(sessionStorage.getItem(sessionKey)) ?? {};
      return {
        selectionAt: Number(value.selectionAt) || 0,
        contactsAt: Number(value.contactsAt) || 0,
        contactsShown: value.contactsShown === true,
      };
    } catch {
      return { selectionAt: 0, contactsAt: 0, contactsShown: false };
    }
  }

  function saveVisit() {
    try { sessionStorage.setItem(sessionKey, JSON.stringify(state)); } catch { /* браузер запретил хранилище */ }
  }

  function schedule() {
    window.clearTimeout(timer);
    const deadline = state.contactsAt || state.selectionAt;
    if (!deadline || state.contactsShown || document.hidden) return;
    timer = window.setTimeout(showDue, Math.max(0, deadline - Date.now()));
  }

  function canShow() {
    if (document.hidden || document.querySelector('dialog[open], .drawer.is-open, .nav__item.is-open')) return false;
    if (document.activeElement?.closest('form, [contenteditable="true"]')) return false;
    const quiz = document.querySelector('.quiz-section.is-started');
    if (quiz) {
      const { top, bottom } = quiz.getBoundingClientRect();
      if (top < window.innerHeight && bottom > 0) return false;
    }
    return !Array.from(document.querySelectorAll('video[controls]')).some(video => !video.paused && !video.ended);
  }

  function selectionHandled() {
    if (state.contactsAt) return;
    state.contactsAt = Date.now() + contactsDelay;
    window.removeEventListener('scroll', onScroll);
    saveVisit();
    schedule();
  }

  function openOffer(dialog) {
    dialog.showModal();
    dialog.querySelector('h2')?.focus({ preventScroll: true });
  }

  function showSelection() {
    openOffer(selection);
    selectionHandled();
  }

  function showDue() {
    if (document.hidden || state.contactsShown) return;
    if (!canShow()) {
      timer = window.setTimeout(showDue, 2500);
      return;
    }
    if (state.contactsAt) {
      openOffer(contacts);
      state.contactsShown = true;
      saveVisit();
    } else {
      showSelection();
    }
  }

  function onScroll() {
    if (state.selectionAt || state.contactsAt || window.scrollY <= 80) return;
    state.selectionAt = Date.now() + selectionDelay;
    window.removeEventListener('scroll', onScroll);
    saveVisit();
    schedule();
  }

  const quiz = document.getElementById('podbor');
  const quizStart = quiz?.querySelector('[data-quiz-start]');

  function startQuiz() {
    if (!quiz.classList.contains('is-started')) quizStart.click();
    quiz.scrollIntoView({ block: 'start' });
  }

  selection.querySelector('[data-visit-quiz]').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (quizStart) {
      event.preventDefault();
      selection.addEventListener('close', startQuiz, { once: true });
    }
    selection.close();
  });

  contacts.addEventListener('click', event => {
    if (event.target.closest('[data-modal="request"]')) contacts.close();
    if (event.target.closest('[data-visit-chat]')) {
      event.stopPropagation();
      contacts.close();
      document.querySelector('[data-chat-toggle]')?.click();
      document.querySelector('[data-chat-enter]')?.click();
    }
  });

  document.addEventListener('click', event => {
    if (event.target.closest('[data-quiz-start]')) selectionHandled();
  });

  document.addEventListener('pointerout', event => {
    if (!state.contactsAt && event.pointerType === 'mouse' && event.relatedTarget === null && event.clientY <= 4 && canShow()) {
      showSelection();
    }
  });

  if (!state.selectionAt && !state.contactsAt) window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    state = readVisit();
    schedule();
  });

  const url = new URL(window.location.href);
  if (quizStart && url.hash === '#podbor' && url.searchParams.get('podbor') === '1') {
    startQuiz();
    url.searchParams.delete('podbor');
    history.replaceState(history.state, '', url);
  }
  schedule();
})();
