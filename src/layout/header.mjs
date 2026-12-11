// Шапка с мега-меню, мобильная шторка и плавающая нижняя «пилюля».
import { html, esc, u, cx, img } from '../lib/core.mjs';
import { icon } from '../lib/icons.mjs';
import { btn } from '../components/ui.mjs';
import { R } from '../routes.mjs';
import { socialButtons } from './footer.mjs';
import { logo } from './logo.mjs';

const isCurrent = (page, url) => (page.url === url || (url !== '/' && page.url.startsWith(url)) ? ' aria-current="page"' : '');

function currentSection(page, item) {
  if (page.url === item.url) return ' aria-current="page"';
  const links = new Set(item.groups.flatMap((group) => group.items.map((link) => link.url)));
  return page.breadcrumbs?.some((crumb) => links.has(crumb.url)) ? ' aria-current="location"' : '';
}

// Telegram: личного адреса менеджера в данных заказчика нет — ссылка ведет на канал, и подписана она как канал.
// Появится site.socials.telegramManager — подпись и ссылка сменятся сами.
const telegram = (site) => {
  const manager = site.socials.telegramManager;
  const link = manager || site.socials.telegram;
  return link ? { url: link.url, label: manager ? 'Написать в Telegram' : 'Telegram-канал' } : null;
};

function countryLabel(c) {
  return html`<span class="country-label">${img({ src: 'assets/' + c.flag, alt: '', cls: 'country-label__flag', lazy: false })}${esc(c.navTitle)}</span>`;
}

function brandLink(b) {
  return html`<a href="${esc(u(b.url))}">${esc(b.name)}${b.count ? `<small>${b.count}</small>` : ''}</a>`;
}

function catalogTopLink(country, page) {
  const url = R.topModels(country.slug);
  return html`<a class="catalog-top-link" href="${u(url)}"${page?.url === url ? ' aria-current="page"' : ''}>
    <span>Топ-30 авто ${esc(country.from)}<small>По числу заказов</small></span>${icon('arrow')}
  </a>`;
}

function megaCatalog(ctx, page) {
  const { nav } = ctx;
  return html`
        <div class="mega" id="mega-catalog" inert>
          <div class="container mega__inner">
            ${nav.countries.map(
              (c) => html`
            <div class="mega__col mega__col--country">
              <div class="mega__title">
                <a href="${u(c.url)}">${countryLabel(c)}</a>
                <span class="label label--plain">${c.count}</span>
              </div>
              ${catalogTopLink(c, page)}
              <ul class="mega__list mega__list--makes" aria-label="Марки ${esc(c.from)}">
                ${ctx.brandsOf(c.slug).map((b) => `<li>${brandLink(b)}</li>`)}
              </ul>
              ${btn(`Все авто ${c.from}`, c.url, { size: 'sm', block: true })}
            </div>`
            )}
            <div class="mega__col">
              <div class="mega__title"><a href="${u(nav.selectionsUrl)}">Подборки</a></div>
              <ul class="mega__list mega__list--1">
                ${nav.selections.map((s) => `<li><a href="${u(s.url)}">${esc(s.name)}<small>${s.count}</small></a></li>`)}
              </ul>
              <a class="more mega__all" href="${u(nav.catalogUrl)}">Весь каталог</a>
            </div>
          </div>
        </div>`;
}

function megaList(id, groups, promo) {
  const promoCard = promo ? html`
    <div class="mega__col">
      <div class="mega__promo">
        <div>
          <span class="label">${esc(promo.label)}</span>
          <p class="h4 u-mt-4" style="color:#fff">${esc(promo.title)}</p>
          <p>${esc(promo.text)}</p>
        </div>
        <a class="btn btn--light btn--sm" href="${u(promo.url)}"${promo.modal ? ` data-modal="${promo.modal}"` : ''}>${esc(promo.cta)}</a>
      </div>
    </div>` : '';
  return html`
        <div class="mega mega--simple" id="${id}" inert>
          <div class="container mega__inner">
            ${groups.map(
              (g) => html`
            <div class="mega__col">
              ${g.title ? `<div class="mega__title"><span class="label">${esc(g.title)}</span></div>` : ''}
              <ul class="mega__list mega__list--1">
                ${g.items.map((it) => `<li><a href="${u(it.url)}">${esc(it.name)}</a></li>`)}
              </ul>
            </div>`
            )}
            ${promoCard}
          </div>
        </div>`;
}

export function header(ctx, page) {
  const { site, nav } = ctx;
  const phone = site.contacts.phones[0];
  const catalogCurrent = ['catalog', 'country', 'brand', 'model', 'car', 'selection'].includes(page.type) ? ' aria-current="page"' : '';
  return html`
    <header class="${cx('header', page.headerOver && 'header--over')}" data-header>
      <div class="container header__inner">
        ${logo(site, '', page.type === 'home')}
        <nav class="nav" aria-label="Основная навигация">
          <div class="nav__item" data-mega>
            <a class="nav__link btn btn--primary btn--sm" href="${u(nav.catalogUrl)}" aria-haspopup="true" aria-expanded="false" aria-controls="mega-catalog"${catalogCurrent}>${icon('grid')} Каталог</a>
            ${megaCatalog(ctx, page)}
          </div>
          ${nav.top.map((item) => item.panel ? html`
          <div class="nav__item nav__item--section" data-mega>
            <a class="nav__link" href="${u(item.url)}" aria-haspopup="true" aria-expanded="false" aria-controls="${item.panel}"${currentSection(page, item)}>${esc(item.name)} ${icon('chevron')}</a>
            ${megaList(item.panel, item.groups, item.promo)}
          </div>` : `<div class="nav__item"><a class="nav__link" href="${u(item.url)}"${isCurrent(page, item.url)}>${esc(item.name)}</a></div>`)}
        </nav>
        <div class="header__side">
          <div class="header__phone">
            <a href="tel:${phone.tel}" aria-label="Позвонить ${esc(phone.label)}">${icon('phone')}<span>${esc(phone.label)}</span></a>
            <span>${esc(site.contacts.hoursShort)}</span>
          </div>
          <a class="btn btn--primary btn--sm header__cta" href="${u(R.calculator)}" data-modal="request" data-modal-subject="Расчет стоимости авто">Рассчитать стоимость</a>
          <button class="burger" type="button" aria-label="Открыть меню" aria-expanded="false" aria-controls="drawer" data-burger><span></span><span></span></button>
        </div>
      </div>
    </header>`;
}

export function drawer(ctx, page) {
  const { site, nav } = ctx;
  const phone = site.contacts.phones[0];
  const socials = socialButtons(site, [
    site.socials.telegramManager?.url ? 'telegramManager' : 'telegram',
    'whatsapp', 'max', 'instagram', 'youtube', 'vk',
  ]);
  const plus = icon('plus');
  return html`
    <div class="drawer" id="drawer" aria-hidden="true" data-drawer inert>
      <ul class="drawer__nav" aria-label="Меню сайта">
        ${nav.countries.map(
          (c) => {
            const brands = ctx.brandsOf(c.slug);
            return html`
        <li class="drawer__catalog-section">
          <details>
            <summary>${countryLabel(c)} ${plus}</summary>
            ${catalogTopLink(c, page)}
            ${btn(`Все авто ${c.from} (${c.count})`, c.url, { block: true })}
            <div class="drawer__sub">
              ${brands.slice(0, 12).map(brandLink)}
              ${brands.length > 12 && html`<details class="drawer__makes"><summary>Еще марки ${plus}</summary><div class="drawer__sub">${brands.slice(12).map(brandLink)}</div></details>`}
            </div>
          </details>
        </li>`;
          }
        )}
        <li class="drawer__catalog-section">
          <details>
            <summary>Подборки ${plus}</summary>
            <div class="drawer__sub">
              <a class="is-strong" href="${u(nav.catalogUrl)}">Весь каталог</a>
              ${nav.selections.map((s) => `<a href="${u(s.url)}">${esc(s.name)}</a>`)}
            </div>
          </details>
        </li>
        ${nav.top.map((item) => item.panel ? html`<li>
          <details>
            <summary>${esc(item.name)} ${plus}</summary>
            <div class="drawer__sub">
              ${item.groups.flatMap((g) => g.items).map((s) => `<a href="${u(s.url)}">${esc(s.name)}</a>`)}
            </div>
          </details>
        </li>` : `<li><a href="${u(item.url)}">${esc(item.name)}</a></li>`)}
      </ul>
      <div class="drawer__foot">
        <a class="btn btn--primary btn--block" href="${u('/kalkulyator/')}" data-modal="request" data-modal-subject="Расчет стоимости авто">Рассчитать стоимость</a>
        ${socials && html`
          <nav class="drawer__socials" aria-labelledby="drawer-socials-title">
            <p id="drawer-socials-title">Мы в социальных сетях</p>
            <div class="drawer__social-links">${socials}</div>
          </nav>`}
      </div>
      <div class="drawer__contacts">
        <a href="tel:${phone.tel}">${esc(phone.label)}</a>
        <span>${esc(site.contacts.hours)}</span>
        <span>${esc(site.contacts.addressFull)}</span>
      </div>
    </div>`;
}

export function dock(ctx, page = {}) {
  const { site } = ctx;
  const tg = telegram(site);
  const phone = site.contacts.phones[0];
  const manager = site.salesManager;
  const socials = ['telegram', 'instagram', 'youtube', 'vk'].filter((k) => site.socials[k]?.url).map((k) => ({ k, ...site.socials[k] }));
  // На компьютере это «остров»: расчет, WhatsApp, Telegram, MAX, чат с менеджером, телефон,
  // соцсети (список всплывает вверх) и меню. На телефоне в панели только «Рассчитать стоимость»: круг связи .chat-launch
  // (layout/modals.mjs) встает в ее правый край, и вместе они читаются одним блоком.
  // На главной панель не закрывает кнопки первого экрана: js/main.js показывает ее после прокрутки.
  return html`
    <div class="dock" data-dock${page.type === 'home' ? ' data-dock-scroll' : ''} inert>
      <a class="dock__cta" href="${u('/kalkulyator/')}" data-modal="request" data-modal-subject="Расчет стоимости авто"><span>Рассчитать стоимость</span></a>
      <div class="dock__island u-hide-mobile">
        ${site.socials.whatsapp ? `<a class="dock__btn" href="${esc(site.socials.whatsapp.url)}" target="_blank" rel="noopener" aria-label="Написать в WhatsApp">${icon('whatsapp', 'social-icon--whatsapp')}</a>` : ''}
        ${tg ? `<a class="dock__btn" href="${esc(tg.url)}" target="_blank" rel="noopener" aria-label="${tg.label}">${icon('telegram', 'social-icon--telegram')}</a>` : ''}
        ${site.socials.max ? `<a class="dock__btn" href="${esc(site.socials.max.url)}" target="_blank" rel="noopener" aria-label="Написать в MAX">${icon('max', 'social-icon--max')}</a>` : ''}
        <span class="dock__sep" aria-hidden="true"></span>
        <button class="dock__chat" type="button" aria-haspopup="dialog" aria-controls="modal-chat" aria-expanded="false" data-chat-open><span class="dock__face"><span class="dock__avatar">${img({ src: manager.photo, cls: 'sales-portrait sales-portrait--headshot', alt: '', sizes: '68px', lazy: false })}</span><span class="chat-badge" aria-hidden="true" data-chat-badge hidden>1</span></span><span class="dock__label">Чат с менеджером</span></button>
        <a class="dock__phone" href="tel:${phone.tel}" aria-label="Позвонить: ${esc(phone.label)}">${icon('phone')}<span class="dock__label">${esc(phone.label)}</span></a>
        ${socials.length ? html`
        <div class="dock__socials">
          <button class="dock__outline" type="button" aria-expanded="false" aria-controls="dock-socials" data-dock-socials>Соцсети${icon('chevron', 'dock__caret')}</button>
          <ul class="dock__socials-list" id="dock-socials" hidden>
            ${socials.map((s) => html`<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${icon(s.k, `social-icon--${s.k}`)}${esc(s.name)}</a></li>`)}
          </ul>
        </div>` : ''}
        <button class="dock__btn dock__btn--menu" type="button" aria-label="Меню" aria-expanded="false" aria-controls="drawer" data-burger>${icon('menu')}</button>
      </div>
    </div>`;
}
