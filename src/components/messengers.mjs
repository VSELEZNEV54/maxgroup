// Блок «Связаться в мессенджере»: три кнопки, залитые фирменным цветом мессенджера, с белым знаком
// (WhatsApp — зеленый, Telegram — голубой, MAX — сине-фиолетовый). Открывает переписку без отправки заявки.
// Стоит в карточке автомобиля и под кнопкой каждой формы заявки (forms.mjs, quiz.mjs).
import { html, esc } from '../lib/core.mjs';
import { icon } from '../lib/icons.mjs';
import { site } from '../data/site.mjs';

/** @param {{ title?: string, cls?: string, whatsappText?: string }} o — whatsappText уже закодирован encodeURIComponent */
export function messengerLinks(o = {}) {
  const s = site.socials;
  const telegram = s.telegramManager || s.telegram;
  const items = [
    s.whatsapp?.url && { key: 'whatsapp', name: 'WhatsApp', url: s.whatsapp.url + (o.whatsappText ? `?text=${o.whatsappText}` : '') },
    telegram?.url && { key: 'telegram', name: 'Telegram', url: telegram.url },
    s.max?.url && { key: 'max', name: 'MAX', url: s.max.url },
  ].filter(Boolean);
  if (!items.length) return '';
  const title = o.title || 'Связаться в мессенджере';
  return html`
    <div class="messengers${o.cls ? ' ' + o.cls : ''}">
      <p class="messengers__title">${esc(title)}</p>
      <div class="messengers__list">
        ${items.map(({ key, name, url }) => html`
          <a class="btn btn--msg" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Написать в ${esc(name)}">${icon(key, `social-icon--${key}`)}<span>${esc(name)}</span></a>`)}
      </div>
    </div>`;
}
