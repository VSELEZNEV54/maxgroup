import qrcode from 'qrcode-generator';
import type { VisitorOffersSettings } from '../lib/content';

function CloseButton({ label }: { label: string }) {
  return <button className="modal__close visit-offer__close" type="button" aria-label={label} data-modal-close="">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  </button>;
}

function ContactQr({ url }: { url: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const size = qr.getModuleCount();
  const quietZone = 4;
  const side = size + 2 * quietZone;
  let modules = '';
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (qr.isDark(row, col)) modules += `M${col + quietZone},${row + quietZone}h1v1h-1z`;
    }
  }
  return <a className="visit-contacts__qr" href={url} target="_blank" rel="noopener">
    <svg viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" aria-hidden="true">
      <rect width={side} height={side} fill="white" />
      <path d={modules} fill="currentColor" />
    </svg>
    <strong>Telegram с телефона</strong>
    <span>Наведите камеру на QR-код</span>
  </a>;
}

export function VisitorOffers({ settings }: { settings: VisitorOffersSettings }) {
  const { quizUrl, contactUrl, carPhoto, manager, messengers, phone } = settings;
  const telegram = messengers.find((channel) => channel.id === 'telegram');
  return <>
    <dialog className="modal visit-offer visit-selection" id="modal-visit-selection" aria-labelledby="visit-selection-title">
      <div className="visit-selection__grid">
        <div className="visit-selection__copy">
          <h2 id="visit-selection-title" className="h3" tabIndex={-1}>Подберем авто за минуту</h2>
          <p>Ответьте на несколько вопросов. Пришлем подходящие варианты с расчетом до вашего города.</p>
          <a className="btn btn--primary" href={quizUrl} data-visit-quiz="">Начать подбор</a>
        </div>
        <img className="visit-selection__photo" src={carPhoto} alt="" loading="lazy" decoding="async" />
        <CloseButton label="Закрыть предложение подбора" />
      </div>
    </dialog>

    <dialog className="modal visit-offer visit-contacts" id="modal-visit-contacts" aria-labelledby="visit-contacts-title">
      <div className="modal__box">
        <CloseButton label="Закрыть окно контактов" />
        <h2 id="visit-contacts-title" className="modal__title" tabIndex={-1}>Есть вопросы? Мы на связи</h2>
        <div className="visit-contacts__grid">
          {telegram && <ContactQr url={telegram.url} />}
          <ul className="visit-contacts__channels" aria-label="Способы связи">
            {messengers.map(({ id, name, url, glyph }) => <li key={id}>
              <a className={`visit-channel contact-channel--${id}`} href={url} target="_blank" rel="noopener">
                {/* SVG и Telegram-иконка приходят из набора иконок выпуска. */}
                <span className="visit-channel__icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: glyph }} />
                {name}
              </a>
            </li>)}
            <li>
              <button className="visit-channel contact-channel--chat" type="button" data-visit-chat="">
                <span className="chat-menu__avatar">
                  <img className="sales-portrait sales-portrait--headshot" src={manager.photo}
                    width={40} height={40} alt="" loading="lazy" decoding="async" />
                </span>
                Чат на сайте
              </button>
            </li>
          </ul>
        </div>
        <div className="visit-contacts__footer">
          <div>
            <p>{phone.department}</p>
            <a className="visit-contacts__phone" href={`tel:${phone.tel}`}>{phone.label}</a>
          </div>
          <a className="btn btn--primary" href={contactUrl} data-modal="request"
            data-lead-tag="consultation" data-lead-form-id="visitor.contacts"
            data-modal-subject="Консультация из окна контактов"
            data-modal-title="Запишем вас на консультацию"
            data-modal-text="Оставьте контакты. Менеджер свяжется с вами и ответит на вопросы об автомобиле, покупке или доставке."
            data-modal-label="Консультация">Получить консультацию</a>
        </div>
      </div>
    </dialog>
  </>;
}
