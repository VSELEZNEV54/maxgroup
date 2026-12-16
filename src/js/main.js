/* Макс Групп — общий фронтенд-скрипт (без зависимостей) */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  var body = doc.body;
  var $ = function (sel, ctx) { return (ctx || doc).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); };
  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var SITE = window.__SITE__ || {};

  /* ---------------------------------------------------------------------- шапка */

  var header = $('[data-header]');
  var drawer = $('[data-drawer]');
  var dock = $('[data-dock]');
  var ticking = false;

  // Нижний «остров» и панель покупки на карточке авто (.buybar, телефон) видны всегда:
  // не прячутся у форм, квиза, расчета, кнопок заказа и подвала.
  // На главной (data-dock-scroll) остров не закрывает кнопки первого экрана и появляется после прокрутки на полэкрана.
  var dockOnScroll = !!dock && dock.hasAttribute('data-dock-scroll');
  function showDock(visible) {
    dock.classList.toggle('is-visible', visible);
    dock.inert = !visible;
    if (!visible) setSocials(false);
  }
  if (dock && !dockOnScroll) showDock(true);

  // «Соцсети» в нижнем «острове»: список всплывает вверх, закрывается кликом мимо, Escape и когда остров уходит
  var socialsBtn = $('[data-dock-socials]');
  var socialsList = socialsBtn && doc.getElementById(socialsBtn.getAttribute('aria-controls'));
  function setSocials(open) {
    if (!socialsList) return;
    socialsBtn.setAttribute('aria-expanded', String(open));
    socialsList.hidden = !open;
  }
  if (socialsList) {
    socialsBtn.addEventListener('click', function () { setSocials(socialsList.hidden); });
    doc.addEventListener('click', function (e) {
      if (!socialsList.hidden && !e.target.closest('.dock__socials')) setSocials(false);
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !socialsList.hidden) { setSocials(false); socialsBtn.focus(); }
    });
  }

  function onScroll() {
    var y = window.scrollY;
    if (header) header.classList.toggle('is-stuck', y > 24);
    if (dockOnScroll) showDock(y > window.innerHeight * 0.55);
    ticking = false;
  }

  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  onScroll();

  /* мега-меню: наведение с задержкой + клик + клавиатура */
  var megaItems = $$('[data-mega]');
  var megaTimer = null;

  function closeMega(except) {
    clearTimeout(megaTimer);
    megaItems.forEach(function (it) {
      if (it === except) return;
      var link = $('.nav__link', it);
      var panel = $('.mega', it);
      if (link && panel?.contains(doc.activeElement)) link.focus({ preventScroll: true });
      if (panel) panel.inert = true;
      it.classList.remove('is-open');
      if (link) link.setAttribute('aria-expanded', 'false');
    });
  }

  function openMega(item) {
    closeMega(item);
    item.classList.add('is-open');
    var link = $('.nav__link', item);
    var panel = $('.mega', item);
    if (panel) panel.inert = false;
    if (link) link.setAttribute('aria-expanded', 'true');
  }

  megaItems.forEach(function (item) {
    var link = $('.nav__link', item);
    item.addEventListener('mouseenter', function () {
      clearTimeout(megaTimer);
      megaTimer = setTimeout(function () { openMega(item); }, 90);
    });
    item.addEventListener('mouseleave', function () {
      clearTimeout(megaTimer);
      megaTimer = setTimeout(function () { closeMega(); }, 180);
    });
    if (link) {
      link.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown' || e.key === ' ') {
          e.preventDefault();
          openMega(item);
          var first = $('.mega a', item);
          if (first) first.focus();
        }
      });
      // тач-устройства: первый тап открывает меню, второй — переходит по ссылке
      link.addEventListener('touchend', function (e) {
        if (!item.classList.contains('is-open')) { e.preventDefault(); openMega(item); }
      });
    }
    item.addEventListener('focusout', function (e) {
      if (!item.contains(e.relatedTarget)) closeMega();
    });
  });

  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    closeMega();
    if (drawer && drawer.classList.contains('is-open')) toggleDrawer(false, true);
  });

  doc.addEventListener('click', function (e) {
    if (!e.target.closest('[data-mega]')) closeMega();
  });

  /* мобильная шторка */
  var drawerOpener = null;
  var behindDrawer = $$('main, .footer');

  function toggleDrawer(open, returnFocus) {
    if (!drawer || !header) return;
    var isOpen = drawer.classList.contains('is-open');
    var willOpen = typeof open === 'boolean' ? open : !isOpen;
    if (willOpen === isOpen) return;
    if (willOpen) doc.getElementById('modal-chat')?.close();
    if (!willOpen && (returnFocus || drawer.contains(doc.activeElement)) && drawerOpener?.isConnected) {
      drawerOpener.focus({ preventScroll: true });
    }
    drawer.classList.toggle('is-open', willOpen);
    drawer.inert = !willOpen;
    drawer.setAttribute('aria-hidden', String(!willOpen));
    header.classList.toggle('is-open', willOpen);
    body.classList.toggle('is-locked', willOpen);
    // пока меню открыто, содержимое под ним скрыто от скринридера (от клавиатуры — ловушка фокуса ниже)
    behindDrawer.forEach(function (el) {
      if (willOpen) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    });
    $$('[data-burger]').forEach(function (b) {
      b.setAttribute('aria-expanded', String(willOpen));
      if (b.classList.contains('burger')) b.setAttribute('aria-label', willOpen ? 'Закрыть меню' : 'Открыть меню');
    });
    if (willOpen) {
      drawer.scrollTop = 0;
      $$('details[open]', drawer).forEach(function (d) { d.open = false; });
      // открыли кнопкой из нижней «пилюли» — она стоит в разметке после меню, поэтому фокус переносим в меню
      if (drawerOpener && !header.contains(drawerOpener)) {
        var first = $('summary, a', drawer);
        if (first) first.focus({ preventScroll: true });
      }
    } else drawerOpener = null;
  }

  $$('[data-burger]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!drawer || !drawer.classList.contains('is-open')) drawerOpener = b;
      toggleDrawer();
    });
  });

  if (drawer) {
    drawer.addEventListener('click', function (e) {
      if (e.target.closest('a')) toggleDrawer(false);
    });

    // Открытое меню: Tab ходит по кругу «шапка → меню → пилюля» и не уходит в контент под шторкой
    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || !drawer.classList.contains('is-open')) return;
      var sel = 'a[href], button:not([disabled]), summary, input, select, textarea';
      var zones = [header, drawer];
      if (dock && !dock.inert) zones.push(dock);
      var items = [];
      zones.forEach(function (z) {
        $$(sel, z).forEach(function (el) {
          if (el.tabIndex < 0 || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') return;
          // ссылки внутри свернутого раздела недоступны; сам заголовок раздела (summary) — доступен
          var closed = el.closest('details:not([open])');
          if (closed && !(el.tagName === 'SUMMARY' && el.parentNode === closed)) return;
          items.push(el);
        });
      });
      if (!items.length) return;
      var i = items.indexOf(doc.activeElement);
      var next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1);
      e.preventDefault();
      items[next].focus();
    });
  }

  window.addEventListener('resize', function () {
    if (drawer?.classList.contains('is-open') && !$('[data-burger]', header)?.getClientRects().length) toggleDrawer(false);
  });

  /* футер: на телефоне колонки ссылок раскрываются по нажатию (кнопки видны только на ≤720px) */
  $$('[data-footer-toggle]').forEach(function (btn) {
    var col = btn.closest('[data-footer-col]');
    if (!col) return;
    btn.addEventListener('click', function () {
      var open = col.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', String(open));
    });
  });

  /* ---------------------------------------------------------------------- заголовки по словам */

  if (!motion.matches) {
    $$('[data-split]').forEach(function (el) {
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
      var n = 0;
      (function walk(node) {
        Array.prototype.slice.call(node.childNodes).forEach(function (child) {
          if (child.nodeType === 3) {
            var parts = child.textContent.split(/([ \t\n\r]+)/); // неразрывный пробел не делит слова
            var frag = doc.createDocumentFragment();
            parts.forEach(function (part) {
              if (!part) return;
              if (/^[ \t\n\r]+$/.test(part)) { frag.appendChild(doc.createTextNode(part)); return; }
              var span = doc.createElement('span');
              span.className = 'w';
              span.setAttribute('aria-hidden', 'true');
              span.style.setProperty('--w', n++);
              span.textContent = part;
              frag.appendChild(span);
            });
            node.replaceChild(frag, child);
          } else if (child.nodeType === 1 && child.tagName !== 'BR') {
            walk(child);
          }
        });
      })(el);
    });
  }

  /* ---------------------------------------------------------------------- появление при скролле */

  var revealEls = $$('[data-reveal], [data-split]');
  if (revealEls.length) {
    if (motion.matches || !('IntersectionObserver' in window)) {
      revealEls.forEach(function (el) { el.classList.add('is-in'); });
    } else {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
      revealEls.forEach(function (el) { io.observe(el); });
      doc.addEventListener('focusin', function (e) {
        for (var el = e.target.closest('[data-reveal], [data-split]'); el; el = el.parentElement?.closest('[data-reveal], [data-split]')) {
          el.classList.add('is-in');
          io.unobserve(el);
        }
      });
      // перед печатью и сохранением в PDF показываем все, что еще не «проявилось»
      window.addEventListener('beforeprint', function () {
        revealEls.forEach(function (el) { el.classList.add('is-in'); });
      });
      // страховка: если наблюдатель не сработал (печать, скрытая вкладка) — показать все
      window.addEventListener('load', function () {
        setTimeout(function () {
          revealEls.forEach(function (el) {
            var r = el.getBoundingClientRect();
            if (r.top < window.innerHeight && r.bottom > 0) el.classList.add('is-in');
          });
        }, 1200);
      });
    }
  }

  /* ---------------------------------------------------------------------- загрузка первого экрана */

  var allowHeroVideo = !motion.matches && !navigator.connection?.saveData;
  var loader = $('[data-site-loader]');
  var firstPoster = loader && $('main .hero__media img, main .page-head__bg img');
  if (firstPoster && !firstPoster.complete) {
    var loadingVideo = allowHeroVideo && $('video[data-src]', firstPoster.closest('.hero__media, .page-head__bg'));
    var loaderEvents = new AbortController();
    var loaderOptions = { once: true, signal: loaderEvents.signal };
    var showLoader = setTimeout(function () {
      if (!firstPoster.complete) loader.classList.add('is-visible');
    }, 180);
    var loaderDeadline = setTimeout(closeLoader, 900);
    function closeLoader() {
      clearTimeout(showLoader);
      clearTimeout(loaderDeadline);
      loaderEvents.abort();
      loader.classList.remove('is-visible');
    }
    firstPoster.addEventListener('load', function () {
      if (!loadingVideo || !loader.classList.contains('is-visible')) closeLoader();
    }, loaderOptions);
    firstPoster.addEventListener('error', closeLoader, loaderOptions);
    if (loadingVideo) {
      loadingVideo.addEventListener('loadeddata', closeLoader, loaderOptions);
      loadingVideo.addEventListener('error', closeLoader, loaderOptions);
    }
    doc.addEventListener('pointerdown', closeLoader, loaderOptions);
    doc.addEventListener('focusin', closeLoader, loaderOptions);
    window.addEventListener('pagehide', closeLoader, loaderOptions);
  }

  $$('[data-hero-video]').forEach(function (wrap) {
    var video = $('video', wrap);
    if (!video?.dataset.src) return;
    var portraitSource = $('picture source[media]', wrap);
    var mobileView = window.matchMedia(portraitSource ? portraitSource.media : '(max-width: 759px)');
    var control = $('[data-hero-video-toggle]', wrap.parentElement);
    var playIcon = control && $('[data-hero-play]', control);
    var pauseIcon = control && $('[data-hero-pause]', control);
    var playback = 'auto';
    var ready = false;
    var visible = !('IntersectionObserver' in window);
    function updateControl() {
      if (!control) return;
      playIcon.hidden = !video.paused;
      pauseIcon.hidden = video.paused;
      control.setAttribute('aria-label', video.paused ? 'Воспроизвести фоновое видео' : 'Поставить фоновое видео на паузу');
    }

    function syncVideo() {
      var autoplay = playback === 'auto' && ready && !motion.matches && !navigator.connection?.saveData;
      if (!visible || doc.hidden || $('dialog[open]') || (!autoplay && playback !== 'playing')) video.pause();
      else {
        var source = (mobileView.matches && video.dataset.srcMobile) || video.dataset.src;
        var sourceChanged = video.getAttribute('src') !== source;
        if (sourceChanged) video.src = source;
        if (sourceChanged || video.paused) video.play().catch(updateControl);
      }
      updateControl();
    }

    if (control) {
      control.hidden = false;
      control.addEventListener('click', function () {
        playback = video.paused ? 'playing' : 'paused';
        syncVideo();
      });
    }
    video.addEventListener('playing', function () { wrap.classList.add('is-playing'); updateControl(); });
    video.addEventListener('pause', updateControl);
    if (video.dataset.srcMobile) mobileView.addEventListener('change', function () {
      wrap.classList.remove('is-playing');
      syncVideo();
    });
    motion.addEventListener('change', function () {
      if (motion.matches) playback = 'paused';
      syncVideo();
    });
    doc.addEventListener('visibilitychange', syncVideo);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function ([entry]) {
        visible = entry.isIntersecting;
        syncVideo();
      }, { threshold: 0.15 }).observe(wrap);
    }
    doc.addEventListener('close', syncVideo, true);
    function afterFirstPaint() {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          var readyToPlay = function () {
            ready = true;
            syncVideo();
          };
          if (window.requestIdleCallback) window.requestIdleCallback(readyToPlay);
          else window.setTimeout(readyToPlay, 0);
        });
      });
    }
    var poster = $('img', wrap);
    if (poster && poster.decode) poster.decode().then(afterFirstPaint, afterFirstPaint);
    else if (document.readyState === 'complete') afterFirstPaint();
    else window.addEventListener('load', afterFirstPaint, { once: true });
  });

  /* ---------------------------------------------------------------------- табы */

  var tabUid = 0;
  $$('[data-tabs]').forEach(function (group) {
    var btns = $$('[data-tab]', group);
    var scope = group.closest('[data-tabs-scope]') || group.parentNode;
    var panels = $$('[data-tab-panel]', scope);
    // связи «вкладка ↔ панель» для скринридеров (id выдаем здесь, если их нет в разметке)
    btns.forEach(function (b, i) {
      var panel = panels.filter(function (p) { return p.dataset.tabPanel === b.dataset.tab; })[0];
      if (!panel) return;
      if (!b.id) b.id = 'tab-' + (++tabUid);
      if (!panel.id) panel.id = b.id + '-panel';
      b.setAttribute('aria-controls', panel.id);
      if (!panel.getAttribute('role')) panel.setAttribute('role', 'tabpanel');
      if (!panel.getAttribute('aria-labelledby')) panel.setAttribute('aria-labelledby', b.id);
    });
    function select(name, focus) {
      btns.forEach(function (b) {
        var on = b.dataset.tab === name;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      });
      panels.forEach(function (p) { p.hidden = p.dataset.tabPanel !== name; });
    }
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () { select(b.dataset.tab); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var next = btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
        select(next.dataset.tab, true);
      });
    });
  });

  /* ---------------------------------------------------------------------- горизонтальные ленты */

  $$('[data-rail]').forEach(function (rail) {
    var track = $('[data-rail-track]', rail);
    var scope = rail.closest('section') || rail;
    var prev = $('[data-rail-prev]', scope);
    var next = $('[data-rail-next]', scope);
    if (!track) return;
    function step() {
      var first = track.firstElementChild;
      if (!first) return track.clientWidth * 0.8;
      var gap = parseFloat(getComputedStyle(track).columnGap) || 16;
      return first.getBoundingClientRect().width + gap;
    }
    function update() {
      if (prev) prev.disabled = track.scrollLeft < 8;
      if (next) next.disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 8;
    }
    if (prev) prev.addEventListener('click', function () { track.scrollBy({ left: -step(), behavior: motion.matches ? 'instant' : 'smooth' }); });
    if (next) next.addEventListener('click', function () { track.scrollBy({ left: step(), behavior: motion.matches ? 'instant' : 'smooth' }); });
    track.addEventListener('scroll', function () { requestAnimationFrame(update); }, { passive: true });
    window.addEventListener('resize', update);
    update();
  });

  /* ---------------------------------------------------------------------- бегущая строка марок */

  // В HTML одна группа ссылок. Копий столько, чтобы дорожка всегда была шире экрана на одну группу:
  // сдвиг ровно на группу замыкает круг без шва. Копии скрыты от чтения с экрана и клавиатуры,
  // но логотипы в них нажимаются мышью и пальцем: без inert, иначе клик по копии уходит в пустоту.
  // Скорость постоянная в пикселях, поэтому на телефоне и на широком экране строка идёт одинаково.
  var MARQUEE_SPEED = 36; // px в секунду
  $$('[data-marquee]').forEach(function (marquee) {
    var track = $('.marquee__track', marquee);
    var group = track && $('.marquee__group', track);
    if (!group) return;
    function fill() {
      var width = group.getBoundingClientRect().width;
      if (!width) return;
      var copies = Math.max(2, Math.ceil(marquee.clientWidth / width) + 1);
      while (track.children.length < copies) {
        var clone = group.cloneNode(true);
        clone.setAttribute('aria-hidden', 'true');
        $$('a', clone).forEach(function (link) { link.tabIndex = -1; });
        track.appendChild(clone);
      }
      marquee.style.setProperty('--marquee-shift', (-100 / track.children.length).toFixed(4) + '%');
      marquee.style.setProperty('--marquee-dur', (width / MARQUEE_SPEED).toFixed(1) + 's');
      marquee.classList.add('is-running');
    }
    fill();
    if ('ResizeObserver' in window) new ResizeObserver(fill).observe(marquee);
    else window.addEventListener('resize', fill);
    // за пределами экрана строка стоит
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        marquee.classList.toggle('is-offscreen', !entries[0].isIntersecting);
      }).observe(marquee);
    }
  });

  /* ---------------------------------------------------------------------- SEO-текст и отзывы: развернуть */

  $$('[data-seo-text]').forEach(function (box) {
    var btn = $('[data-seo-toggle]', box);
    var inner = $('.seo-text__inner', box);
    if (!btn || !inner) return;
    if (inner.scrollHeight <= inner.clientHeight + 40) { box.classList.add('is-open'); btn.hidden = true; return; }
    function setExpanded(open) {
      box.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', String(open));
      $('span', btn).textContent = open ? 'Свернуть' : 'Читать полностью';
    }
    inner.addEventListener('focusin', function (e) {
      if (e.target.getBoundingClientRect().bottom > inner.getBoundingClientRect().bottom) setExpanded(true);
    });
    btn.addEventListener('click', function () {
      var open = !box.classList.contains('is-open');
      setExpanded(open);
      if (!open && btn.getBoundingClientRect().top < (header?.offsetHeight || 0)) {
        btn.scrollIntoView({ behavior: 'instant', block: 'center' });
      }
    });
  });

  $$('[data-review]').forEach(function (card) {
    var text = $('.review__text', card);
    var btn = $('[data-review-more]', card);
    if (!text || !btn) return;
    if (text.scrollHeight <= text.clientHeight + 4) { btn.hidden = true; return; }
    btn.addEventListener('click', function () {
      var clamped = text.classList.toggle('is-clamped');
      btn.textContent = clamped ? 'Читать полностью' : 'Свернуть';
      btn.setAttribute('aria-expanded', String(!clamped));
    });
  });

  /* таблицы, которые листаются по горизонтали, доступны с клавиатуры */
  var tableWraps = $$('.table-wrap');
  function markTables() {
    tableWraps.forEach(function (w) {
      var scrollable = w.scrollWidth > w.clientWidth + 1;
      if (scrollable === (w.getAttribute('tabindex') === '0')) return;
      if (scrollable) {
        w.setAttribute('tabindex', '0');
        w.setAttribute('role', 'region');
        if (!w.getAttribute('aria-label')) w.setAttribute('aria-label', 'Таблица: листается по горизонтали');
      } else {
        w.removeAttribute('tabindex');
        w.removeAttribute('role');
      }
    });
  }
  if (tableWraps.length) {
    markTables();
    window.addEventListener('load', markTables);
    window.addEventListener('resize', markTables);
    document.addEventListener('toggle', function (event) {
      if (event.target.open && event.target.querySelector('.table-wrap')) markTables();
    }, true);
  }

  /* аккордеоны одной группы: открыт только один */
  $$('[data-acc-group]').forEach(function (group) {
    var items = $$('details', group);
    items.forEach(function (d) {
      d.addEventListener('toggle', function () {
        if (!d.open) return;
        items.forEach(function (o) { if (o !== d) o.open = false; });
      });
    });
  });
  if ($('[data-acc-group] > details[id]')) {
    function openLinkedTable() {
      var target = doc.getElementById(location.hash.slice(1));
      if (target && target.matches('[data-acc-group] > details')) target.open = true;
    }
    openLinkedTable();
    window.addEventListener('hashchange', openLinkedTable);
  }

  /* ---------------------------------------------------------------------- модальные окна */

  function openModal(id, trigger) {
    var dlg = doc.getElementById('modal-' + id);
    if (!dlg || typeof dlg.showModal !== 'function') return false;
    var chat = doc.getElementById('modal-chat');
    if (chat && chat.open) chat.close();
    if (trigger) {
      var ds = trigger.dataset;
      var subj = $('input[name="subject"]', dlg);
      if (subj) subj.value = ds.modalSubject || subj.defaultValue;
      var origin = {form_tag: ds.leadTag, form_id: ds.leadFormId, cta: trigger.textContent.trim().slice(0, 200)};
      Object.keys(origin).forEach(function (key) {
        var input = $('input[name="' + key + '"]', dlg);
        if (input) input.value = origin[key] || input.defaultValue;
      });
      var t = $('[data-modal-title]', dlg);
      var x = $('[data-modal-text]', dlg);
      var l = $('[data-modal-label]', dlg);
      if (t) { if (!t.dataset.def) t.dataset.def = t.textContent; t.textContent = ds.modalTitle || t.dataset.def; }
      if (x) { if (!x.dataset.def) x.dataset.def = x.textContent; x.textContent = ds.modalText || x.dataset.def; }
      if (l) { if (!l.dataset.def) l.dataset.def = l.textContent; l.textContent = ds.modalLabel || l.dataset.def; }
      // кнопка отправки называет тот же результат, что и кнопка, открывшая окно
      var send = $('form button[type="submit"]', dlg);
      if (send) { if (!send.dataset.def) send.dataset.def = send.textContent; send.textContent = ds.modalCta || send.dataset.def; }
      // город доставки со страницы города уходит в заявку отдельным полем
      var cityInput = $('input[type="hidden"][name="city"]', dlg);
      if (cityInput) cityInput.value = ds.modalCity || '';
      // поле «Какой автомобиль»: подставляем авто с кнопки, но не стираем то, что посетитель ввел сам
      var car = $('input[name="car"]', dlg);
      if (car) {
        if (ds.modalCar) car.value = ds.modalCar;
        else if (car.dataset.auto && car.dataset.auto === car.value) car.value = '';
        car.dataset.auto = ds.modalCar || '';
      }
      // сводка калькулятора уходит в заявку, только если ее открыли из калькулятора (на его странице — всегда)
      var calc = $('input[name="calc"]', dlg);
      if (calc && !trigger.closest('[data-calc], [data-calc-mini]') && !$('[data-calc]')) calc.value = '';
      var form = $('form', dlg);
      if (form) form.classList.remove('is-sent');
    }
    toggleDrawer(false);
    dlg.showModal();
    return true;
  }

  // подложка: закрываем, только если и нажали, и отпустили на ней (протяжка выделения из поля за край окна не закрывает)
  var downOnBackdrop = false;
  doc.addEventListener('pointerdown', function (e) {
    downOnBackdrop = e.target.tagName === 'DIALOG';
  });

  doc.addEventListener('click', function (e) {
    var trigger = e.target.closest('[data-modal]');
    if (trigger) {
      if (openModal(trigger.dataset.modal, trigger)) e.preventDefault();
      return;
    }
    var close = e.target.closest('[data-modal-close]');
    if (close) { var d = close.closest('dialog'); if (d) d.close(); return; }
    // клик по подложке
    if (e.target.tagName === 'DIALOG' && e.target.open && downOnBackdrop) {
      var r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
    }
  });

  /* ---------------------------------------------------------------------- формы заявок */

  /* Маска телефона: +7 (XXX) XXX-XX-XX.
     Скобка закрывается, только когда введена следующая цифра, — иначе Backspace «упирался» в нее и код оператора
     нельзя было стереть. Каретка после правки в середине остается на своей цифре, а не прыгает в конец. */

  // Цифры номера с кодом страны. shift — на сколько цифр номер сдвинулся относительно введенного:
  // +1 — код страны подставлен, −1 — убран лишний (нужно, чтобы вернуть каретку на свою цифру).
  function phoneParts(value, bulk) {
    var d = String(value).replace(/\D/g, '');
    var shift = 0;
    if (!d) return { d: '', shift: 0 };
    if (d[0] === '8') d = '7' + d.slice(1);
    else if (d[0] !== '7') { d = '7' + d; shift = 1; }
    // «+7» уже стоит в поле, а номер набран или вставлен по привычке с 8 или 7. Кодов 89х и 79х не существует,
    // значит это мобильный в записи «8 9хх…»; при вставке — любой номер длиннее 11 цифр.
    if (/^7[78]9/.test(d) || (bulk && d.length > 11 && /^7[78]/.test(d))) { d = '7' + d.slice(2); shift -= 1; }
    return { d: d.slice(0, 11), shift: shift };
  }

  function phoneDigits(value) {
    return phoneParts(value, false).d;
  }

  function formatDigits(d) {
    if (!d) return '';
    var r = d.slice(1);
    var out = '+7 (' + r.slice(0, 3);
    if (r.length > 3) out += ') ' + r.slice(3, 6);
    if (r.length > 6) out += '-' + r.slice(6, 8);
    if (r.length > 8) out += '-' + r.slice(8, 10);
    return out;
  }

  // позиция сразу после n-й цифры; левее «+7 (» каретку не ставим
  function caretAfterDigit(str, n) {
    if (n <= 1) return Math.min(4, str.length);
    var c = 0;
    for (var i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) >= 48 && str.charCodeAt(i) <= 57 && ++c === n) return i + 1;
    }
    return str.length;
  }

  $$('[data-phone]').forEach(function (input) {
    var prev = input.value;

    function clearError() {
      var f = input.closest('.field');
      if (f) f.classList.remove('is-invalid');
      input.removeAttribute('aria-invalid');
    }

    input.addEventListener('input', function (e) {
      if (e.isComposing) return;
      var raw = input.value;
      var type = e.inputType || '';
      var isDelete = type ? type.indexOf('delete') === 0 : raw.length < prev.length;
      var bulk = !isDelete && raw.length - prev.length > 1; // вставка или автозаполнение
      var pos = typeof input.selectionStart === 'number' ? input.selectionStart : raw.length;
      var atEnd = pos >= raw.length;
      var prevD = phoneDigits(prev);
      var parts = phoneParts(raw, bulk);
      var d = parts.d;
      // сколько цифр номера стоит слева от каретки (с поправкой на подставленный или убранный код страны)
      var left = raw.slice(0, pos).replace(/\D/g, '').length;
      if (parts.shift > 0 || left > 1) left += parts.shift;

      var next;
      if (isDelete && d.length <= 1) {
        // стерты все цифры номера: сначала остается «+7 (», следующее удаление очищает поле
        next = prevD.length > 1 ? '+7 (' : '';
        atEnd = true;
      } else {
        if (isDelete && d === prevD && raw.length < prev.length && (!type || type === 'deleteContentBackward' || type === 'deleteContentForward')) {
          // удален разделитель (скобка, пробел, дефис) — убираем соседнюю цифру, чтобы удаление не «застревало»
          if (type === 'deleteContentForward') {
            if (left >= 1 && left < d.length) d = d.slice(0, left) + d.slice(left + 1);
          } else if (left > 1) {
            d = d.slice(0, left - 1) + d.slice(left);
            left -= 1;
          }
        }
        next = formatDigits(d);
        if (!next && /^\s*\+\s*$/.test(raw)) next = '+';
      }

      input.value = next;
      var caret = atEnd ? next.length : caretAfterDigit(next, left);
      try { input.setSelectionRange(caret, caret); } catch (err) { /* поле не поддерживает выделение */ }
      prev = next;
      clearError();
    });

    input.addEventListener('focus', function () {
      if (!input.value) { input.value = '+7 ('; prev = input.value; }
    });
    input.addEventListener('blur', function () {
      if (input.value.replace(/\D/g, '').length <= 1) input.value = '';
      prev = input.value;
    });
    input.addEventListener('change', function () { prev = input.value; });
  });

  function buildMessage(form) {
    var data = new FormData(form);
    var lines = [];
    var subject = data.get('subject');
    if (subject) lines.push(subject);
    var map = { name: 'Имя', phone: 'Телефон', car: 'Автомобиль', budget: 'Бюджет', city: 'Город', comment: 'Комментарий', contact: 'Связь', calc: 'Расчет', conversation: 'Переписка' };
    Object.keys(map).forEach(function (k) {
      var v = data.get(k);
      if (v) lines.push(map[k] + ': ' + v);
    });
    return lines.join('\n');
  }

  $$('[data-lead-form]').forEach(function (form) {
    var previewEndpoint = document.body.dataset.previewLeads;
    var previewSubmission;
    if (previewEndpoint) {
      form.action = form.hasAttribute('data-chat-lead') ? previewEndpoint.replace(/leads\/$/, 'chat/lead/') : previewEndpoint;
      form.setAttribute('data-server-lead', '');
      var demoNote = form.querySelector('.form__success .form__note');
      if (demoNote) demoNote.remove();
      var notice = document.createElement('p');
      notice.setAttribute('data-submit-error', '');
      notice.setAttribute('role', 'alert');
      notice.className = 'form__note';
      notice.textContent = 'Не удалось сохранить заявку. Попробуйте отправить еще раз.';
      notice.hidden = true;
      form.appendChild(notice);
    }
    // ошибка согласия снимается, как только галочку поставили
    var agreeBox = $('input[name="agree"]', form);
    if (agreeBox) {
      agreeBox.addEventListener('change', function () {
        if (!agreeBox.checked) return;
        agreeBox.closest('.check').classList.remove('is-invalid');
        agreeBox.removeAttribute('aria-invalid');
      });
    }
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (form.classList.contains('is-sent')) return;
      var ok = true;
      var phone = $('[data-phone]', form);
      if (phone) {
        var digits = phone.value.replace(/\D/g, '');
        var valid = digits.length === 11;
        phone.closest('.field').classList.toggle('is-invalid', !valid);
        if (valid) phone.removeAttribute('aria-invalid');
        else { phone.setAttribute('aria-invalid', 'true'); ok = false; phone.focus(); }
      }
      var agree = $('input[name="agree"]', form);
      if (agree) {
        agree.closest('.check').classList.toggle('is-invalid', !agree.checked);
        if (agree.checked) agree.removeAttribute('aria-invalid');
        else {
          agree.setAttribute('aria-invalid', 'true');
          if (ok) agree.focus();
          ok = false;
        }
      }
      if (!ok) return;
      var btn = $('button[type="submit"]', form);
      if (btn && btn.disabled) return;
      if (btn) btn.classList.add('is-loading');
      if (form.hasAttribute('data-server-lead')) {
        if (btn) btn.disabled = true;
        var error = form.querySelector('[data-submit-error]');
        error.hidden = true;
        try {
          var payload = new FormData(form);
          if (previewEndpoint) {
            var context = await fetch(previewEndpoint + 'context/', { cache: 'no-store' });
            if (!context.ok) throw new Error(String(context.status));
            var token = await context.json();
            previewSubmission = previewSubmission || token.submission_id;
            payload.set('csrfmiddlewaretoken', token.csrf);
            payload.set('submission_id', previewSubmission);
            payload.set('page', location.pathname);
          }
          var response = await fetch(form.action, {
            method: 'POST', body: payload, headers: { Accept: 'application/json' }
          });
          var result = response.ok ? await response.json() : null;
          if (!result || !result.accepted) throw new Error(String(response.status));
          previewSubmission = null;
          if (form.elements.submission_id) form.elements.submission_id.value = result.next_submission_id;
          if (btn) btn.disabled = false;
        } catch (failure) {
          error.hidden = false;
          if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
          return;
        }
      }
      var msg = encodeURIComponent(buildMessage(form));
      var wa = $('[data-wa-link]', form);
      var tg = $('[data-tg-link]', form);
      if (wa && SITE.wa) wa.href = SITE.wa + (SITE.wa.indexOf('?') > -1 ? '&' : '?') + 'text=' + msg;
      // Telegram показываем, только если есть личный адрес менеджера (в канал написать нельзя)
      if (tg) { if (SITE.tg) { tg.href = SITE.tg; tg.hidden = false; } else tg.hidden = true; }
      var name = (new FormData(form).get('name') || '').toString().trim();
      var title = $('[data-success-title]', form);
      if (title && name) title.textContent = name + ', спасибо! Менеджер свяжется с вами в течение 15 минут.';
      setTimeout(function () {
        if (btn) btn.classList.remove('is-loading');
        form.classList.add('is-sent');
        form.dispatchEvent(new CustomEvent('lead:sent', { bubbles: true }));
      }, form.hasAttribute('data-server-lead') ? 0 : 450);
    });
  });

  /* ---------------------------------------------------------------------- лайтбокс галереи */

  var lb = doc.getElementById('modal-gallery');
  if (lb) {
    var lbImg = $('[data-lightbox-img]', lb);
    var lbCount = $('[data-lightbox-count]', lb);
    var lbCaption = $('[data-lightbox-caption]', lb);
    var lbStatus = $('[data-lightbox-status]', lb);
    var lbItems = [];
    var lbIndex = 0;
    var lbPending = null;
    var showLb = function (i) {
      lbIndex = (i + lbItems.length) % lbItems.length;
      var it = lbItems[lbIndex];
      var image = new Image();
      lbPending = image;
      lbStatus.textContent = lbImg.hidden ? 'Загружаем изображение…' : '';
      lbStatus.hidden = !lbImg.hidden;
      image.className = lbImg.className;
      image.setAttribute('data-lightbox-img', '');
      image.alt = it.dataset.alt || '';
      image.onload = function () {
        if (lbPending !== image || !lb.open) return;
        lbImg.replaceWith(image);
        lbImg = image;
        lbCount.textContent = (lbIndex + 1) + ' / ' + lbItems.length;
        lbCaption.textContent = it.dataset.galleryCaption || '';
        lbCaption.hidden = !lbCaption.textContent;
        lbStatus.hidden = true;
      };
      image.onerror = function () {
        if (lbPending !== image || !lb.open) return;
        lbStatus.textContent = 'Изображение не загрузилось';
        lbStatus.hidden = false;
      };
      image.src = it.href;
    };
    doc.addEventListener('click', function (e) {
      var item = e.target.closest('[data-gallery-item]');
      if (!item || typeof lb.showModal !== 'function') return;
      var scope = doc.getElementById(item.dataset.galleryRef || '') || item.closest('[data-gallery]') || doc;
      lbItems = $$('[data-gallery-item]', scope).filter(function (a, i, arr) {
        return arr.findIndex(function (b) { return b.href === a.href; }) === i;
      });
      var idx = lbItems.findIndex(function (a) { return a.href === item.href; });
      if (idx < 0) return;
      e.preventDefault();
      lb.classList.toggle('is-single', lbItems.length < 2); // одно фото — без стрелок и счетчика
      lbImg.hidden = true;
      lbCaption.hidden = true;
      lbCount.textContent = '';
      doc.getElementById('modal-chat')?.close();
      lb.showModal();
      showLb(idx);
    });
    // клик по темному полю вокруг фото закрывает просмотр
    lb.addEventListener('click', function (e) {
      if (e.target === lb || e.target.classList.contains('lightbox')) lb.close();
    });
    $('[data-lightbox-prev]', lb).addEventListener('click', function () { showLb(lbIndex - 1); });
    $('[data-lightbox-next]', lb).addEventListener('click', function () { showLb(lbIndex + 1); });
    lb.addEventListener('keydown', function (e) {
      if (lbItems.length < 2) return;
      if (e.key === 'ArrowLeft') showLb(lbIndex - 1);
      if (e.key === 'ArrowRight') showLb(lbIndex + 1);
    });
    var touchX = null;
    lb.addEventListener('touchstart', function (e) { touchX = e.touches[0].clientX; }, { passive: true });
    lb.addEventListener('touchend', function (e) {
      if (touchX === null) return;
      var dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 48 && lbItems.length > 1) showLb(lbIndex + (dx < 0 ? 1 : -1));
      touchX = null;
    });
  }

  /* ---------------------------------------------------------------------- cookie */

  var cookie = doc.getElementById('cookie');
  if (cookie) {
    var choice;
    try { choice = localStorage.getItem('mg-cookie'); } catch (err) { /* приватный режим */ }
    var cookieTimer;
    var onFirstScroll = function () { if (window.scrollY > 80) showCookie(); };
    var stopCookieTimer = function () {
      window.removeEventListener('scroll', onFirstScroll);
      clearTimeout(cookieTimer);
    };
    var showCookie = function () {
      stopCookieTimer();
      cookie.hidden = false;
      cookie.classList.add('is-visible');
    };
    var hideCookie = function () {
      stopCookieTimer();
      cookie.hidden = true;
      cookie.classList.remove('is-visible');
    };
    cookie.addEventListener('click', function (event) {
      var button = event.target.closest('[data-cookie-choice]');
      if (!button) return;
      try { localStorage.setItem('mg-cookie', button.dataset.cookieChoice); } catch (err) { /* нет доступа */ }
      hideCookie();
    });
    window.addEventListener('storage', function (event) {
      if (event.key === 'mg-cookie' && (event.newValue === 'necessary' || event.newValue === 'all')) hideCookie();
    });
    // «Настройки cookie» в подвале и в политике снова открывают баннер, чтобы поменять выбор
    doc.addEventListener('click', function (event) {
      if (!event.target.closest('[data-cookie-settings]')) return;
      event.preventDefault();
      showCookie();
      var focus = cookie.querySelector('[data-cookie-accept]');
      if (focus) focus.focus();
    });
    if (choice !== 'necessary' && choice !== 'all') {
      cookieTimer = setTimeout(showCookie, 12000);
      window.addEventListener('scroll', onFirstScroll, { passive: true });
    }
  }

  /* ---------------------------------------------------------------------- ползунки: заливка трека */

  $$('input[type="range"].range').forEach(function (r) {
    var paint = function () {
      var min = +r.min || 0;
      var max = +r.max || 100;
      r.style.setProperty('--fill', ((r.value - min) / (max - min)) * 100 + '%');
    };
    r.addEventListener('input', paint);
    paint();
  });

  /* ---------------------------------------------------------------------- тост (общий помощник) */

  var toastEl = $('.toast');
  var toastTimer = null;
  var toastHideTimer = null;
  window.mgToast = function (text) {
    if (!toastEl) return;
    toastEl.hidden = false;
    toastEl.textContent = text;
    requestAnimationFrame(function () { toastEl.classList.add('is-visible'); });
    clearTimeout(toastTimer);
    clearTimeout(toastHideTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-visible');
      toastHideTimer = setTimeout(function () { toastEl.hidden = true; }, 320);
    }, 2800);
  };

  /* копирование по клику */
  doc.addEventListener('click', function (e) {
    var el = e.target.closest('[data-copy]');
    if (!el || !navigator.clipboard) return;
    navigator.clipboard.writeText(el.dataset.copy).then(function () { window.mgToast(el.dataset.copyDone || 'Скопировано'); });
  });

  root.classList.add('is-ready');
})();
