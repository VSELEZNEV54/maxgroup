// Общие модальные окна (нативный <dialog>): заявка/расчет.
import { html, typo, esc, img, u, a, scriptJson } from '../lib/core.mjs';
import { icon } from '../lib/icons.mjs';
import { R } from '../routes.mjs';
import { leadForm } from '../components/forms.mjs';
import { socialButtons } from './footer.mjs';

export function modals(ctx, page) {
  const { site } = ctx;
  const { salesManager, socials } = site;
  const phone = site.contacts.phones[0];
  const messengers = [
    { id: 'whatsapp', link: socials.whatsapp, glyph: icon('whatsapp') },
    { id: 'telegram', link: socials.telegramManager || socials.telegram,
      glyph: html`<img src="${u('/assets/img/brand/telegram-plane.svg')}" width="48" height="48" alt="">` },
    { id: 'max', link: socials.max, glyph: icon('max') },
  ].filter(({ link }) => link?.url);
  const faces = [{ id: 'chat', glyph: icon('message') }, ...messengers, { id: 'phone', glyph: icon('phone') }];
  const socialLinks = socialButtons(site);
  const offers = ctx.build.django && page.type !== 'notFound' && {
    quizUrl: u(R.home + '?podbor=1#podbor'),
    contactUrl: u(R.contacts),
    carPhoto: a('img/quiz/kia-k5-480.webp'),
    phone,
    manager: { name: salesManager.name, photo: u('/' + salesManager.photo) },
    messengers: messengers.map(({ id, link, glyph }) => ({ id, name: link.name, url: link.url, glyph })),
  };
  return html`
    ${offers && html`<script type="application/json" id="visitor-offers-config">${scriptJson(offers)}</script>`}
    <button type="button" class="chat-launch" data-chat-toggle aria-haspopup="dialog" aria-controls="modal-chat" aria-expanded="false" aria-label="Связаться с нами">
      ${faces.map(({ id, glyph }, i) => html`
        <span class="chat-launch__face contact-channel--${id}" aria-hidden="true"${i === 0 ? ' data-current' : ''}>${glyph}</span>`)}
      <span class="chat-launch__face chat-launch__face--manager contact-channel--chat" aria-hidden="true"><span class="chat-launch__photo">${img({ src: salesManager.photo, cls: 'sales-portrait sales-portrait--headshot', alt: '', sizes: '104px', lazy: false })}</span></span>
      <span class="chat-badge chat-launch__badge" aria-hidden="true" data-chat-badge hidden>1</span>
      ${icon('close', 'chat-launch__close')}
    </button>
    <dialog class="chat" id="modal-chat" aria-labelledby="chat-menu-title">
      <div class="chat-menu" data-chat-menu>
        <header class="chat-menu__head">
          <h2 class="h4" id="chat-menu-title" tabindex="-1" autofocus>Напишите нам в удобный мессенджер</h2>
          <button class="chat__close" type="button" aria-label="Закрыть окно связи" data-modal-close>${icon('close')}</button>
        </header>
        <div class="chat-menu__list">
          ${messengers.map(({ id, link, glyph }) => html`
            <a class="chat-menu__row" href="${esc(link.url)}" target="_blank" rel="noopener">
              <span class="chat-menu__icon contact-channel--${id}">${id === 'max'
                ? html`<img src="${u('/assets/img/brand/max-app.webp')}" width="32" height="32" alt="">` : glyph}</span>
              <strong>${esc(link.name)}</strong>
            </a>`)}
          <button class="chat-menu__row chat-menu__row--chat" type="button" data-chat-enter>
            <span class="chat-menu__avatar">${img({ src: salesManager.photo, cls: 'sales-portrait sales-portrait--headshot', alt: '', sizes: '40px' })}</span>
            <span><strong>Чат на сайте</strong><small>${esc(salesManager.name)}</small></span>
          </button>
          <a class="chat-menu__row" href="tel:${esc(phone.tel)}">
            ${icon('phone', 'chat-menu__phone')}
            <span><strong>${esc(phone.label)}</strong><small>${esc(phone.department)}</small></span>
          </a>
        </div>
        ${socialLinks && html`
          <section class="chat-menu__socials" aria-labelledby="chat-socials-title">
            <h3 id="chat-socials-title">Мы в социальных сетях</h3>
            <div class="chat-menu__social-links">${socialLinks}</div>
          </section>`}
      </div>
      <div class="chat__room" data-chat-room hidden>
        <header class="chat__head">
          <button class="chat__close chat__back" type="button" aria-label="Вернуться к способам связи" data-chat-back>${icon('chevron')}</button>
          <span class="chat__avatar">${img({ src: salesManager.photo, cls: 'sales-portrait sales-portrait--headshot', alt: '', sizes: '92px' })}</span>
          <div><h2 id="chat-title" class="h4">${esc(salesManager.name)}</h2>
            <p class="chat__role">${esc(salesManager.role)}</p></div>
          <button class="chat__close" type="button" aria-label="Закрыть чат" data-modal-close>${icon('close')}</button>
        </header>
        <div class="chat__scroll">
          <div class="chat__log" role="log" aria-label="Переписка" data-chat-log>
            <p class="chat__message">Здравствуйте! На связи Валерий, чем могу помочь?</p>
          </div>
          <div data-chat-contact hidden>
            ${leadForm({ fromChat: true, subject: 'Заявка из чата Макс Групп', nameLabel: 'Имя', fields: ['name', 'phone'],
              hidden: { conversation: '' }, cta: 'Отправить Валерию' })}
          </div>
        </div>
        <form data-chat-question class="chat__compose">
          <label class="field"><span class="sr-only">Ваш вопрос</span><input class="field__control" name="question" placeholder="Напишите сообщение" maxlength="500" required autocomplete="off"></label>
          <button class="btn btn--primary" type="submit" aria-label="Отправить вопрос">${icon('send')}</button>
        </form>
      </div>
    </dialog>
    <dialog class="modal" id="modal-request" aria-labelledby="modal-request-title">
      <div class="modal__box">
        <button class="modal__close" type="button" aria-label="Закрыть" data-modal-close>${icon('close')}</button>
        <span class="label" data-modal-label>Заявка</span>
        <h2 class="modal__title u-mt-4" id="modal-request-title" data-modal-title>Рассчитаем стоимость под ключ</h2>
        <p class="modal__text" data-modal-text>${typo('Оставьте контакты, и менеджер уточнит пожелания, подберет варианты на аукционах и площадках и пришлет расчет до Владивостока и вашего города.')}</p>
        ${leadForm({ subject: 'Заявка с сайта', fields: ['name', 'phone', 'car'], cta: 'Получить расчет', hidden: { city: '' } })}
      </div>
    </dialog>

    <dialog class="modal modal--wide modal--gallery" id="modal-gallery" aria-label="Галерея">
      <button class="modal__close" type="button" aria-label="Закрыть" data-modal-close>${icon('close')}</button>
      <div class="lightbox" data-lightbox>
        <button class="lightbox__nav lightbox__nav--prev" type="button" aria-label="Предыдущее фото" data-lightbox-prev>${icon('arrow')}</button>
        <img class="lightbox__img" src="data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==" alt="" width="1" height="1" data-lightbox-img hidden>
        <button class="lightbox__nav lightbox__nav--next" type="button" aria-label="Следующее фото" data-lightbox-next>${icon('arrow')}</button>
        <p class="lightbox__status" data-lightbox-status role="status" hidden></p>
        <div class="lightbox__meta">
          <span data-lightbox-caption hidden></span>
          <span class="lightbox__count mono" data-lightbox-count></span>
        </div>
      </div>
    </dialog>`;
}
