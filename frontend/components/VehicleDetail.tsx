import { Fragment } from 'react';
import type { Vehicle } from '../lib/content';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const money = (rub: number) => `${number.format(rub)} ₽`;
const ruTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow' });
const paths = {
  camera: 'M4 7h3l2-3h6l2 3h3v13H4z M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  chevron: 'm6 9 6 6 6-6',
  document: 'M6 3h8l4 4v14H6z M14 3v5h5 M9 13h6m-6 4h6',
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function Gallery({ car }: { car: Vehicle }) {
  const photos = [...new Set([car.cover?.url, ...car.photos].filter((url): url is string => !!url))];
  const thumbs = photos.slice(1, 6);
  const mainPhoto = photos[0] || car.fallbackPhoto;
  const mainAlt = photos.length ? car.cover?.alt || car.title : `Фото модели ${car.title}`;
  return <div className="gallery" data-gallery="">
    {mainPhoto ? <a className="gallery__main" href={mainPhoto} data-gallery-item="" data-alt={mainAlt}>
      <img src={mainPhoto} alt={mainAlt} decoding="async" fetchPriority="high"
        data-offer-photo={car.fallbackPhoto && photos.length ? '' : undefined}
        data-model-photo={car.fallbackPhoto ?? undefined} data-model-name={car.title} />
      {!photos.length && <span className="model-photo-caption">Фото модели</span>}
      {car.fallbackPhoto && !!photos.length && <span className="model-photo-caption" hidden>Фото модели</span>}
      <span className="gallery__zoom"><Icon name="camera" />{photos.length > 1 ? `${photos.length} фото` : 'Увеличить'}</span>
    </a> : <div className="gallery__missing">Фото уточняется</div>}
    {!!thumbs.length && <div className="gallery__thumbs">
      {thumbs.map((url, i) => <a key={url} className="gallery__thumb" href={url} data-gallery-item="" data-alt={`${car.title}, фото ${i + 2}`}>
        <img src={url} alt={`${car.title}, фото ${i + 2}`} loading="lazy" decoding="async" />
        {i === thumbs.length - 1 && photos.length > 6 && <span>+{photos.length - 6}</span>}
      </a>)}
    </div>}
    {photos.slice(6).map((url, i) => <a key={url} href={url} data-gallery-item="" data-alt={`${car.title}, фото ${i + 7}`} hidden />)}
    {car.auctionSheet && <a className="gallery__document" href={car.auctionSheet} data-gallery-item=""
      data-alt={`Аукционный лист: ${car.title}`} data-gallery-caption="Аукционный лист"><Icon name="document" /> Аукционный лист</a>}
  </div>;
}

function PriceEstimate({ car }: { car: Vehicle }) {
  const checked = car.checkedAt ? new Date(car.checkedAt) : null;
  return <div className="buybox__price">
    <div className="buybox__price-value">{car.amount === null ? car.price : <>
      {car.partial && <small>от </small>}{money(car.amount)}
    </>}</div>
    {car.priceLabel && <p className="buybox__price-note">{car.priceLabel}</p>}
    {!car.archived && <div className="buybox__estimate" data-active-price-offer="">
      <Icon name="document" />
      <div><p><strong>{car.partial ? 'Часть статей уточняется' : 'Цена без скрытых платежей'}</strong></p><p>{car.partial || !car.breakdown.length
        ? 'Уточним недостающие данные и пришлем полную смету до покупки.'
        : 'Смету согласуем до покупки. Доставку в ваш город считаем отдельно.'}</p></div>
    </div>}
    {!!car.breakdown.length && <details className="breakdown-box" open>
      <summary>Из чего складывается цена <Icon name="chevron" /></summary>
      <dl className="breakdown">
        {car.breakdown.map(line => <div key={line.key}>
          <dt>{line.name}{line.note && <small>{line.note}</small>}</dt>
          <dd>{line.rub === null ? 'Уточняется' : line.rub === 0 && line.key === 'japan_local' ? 'Включено' : money(line.rub)}</dd>
        </div>)}
        {car.amount !== null && <div className="is-total">
          <dt>{car.partial ? 'Рассчитанная часть' : 'Итого во Владивостоке'}</dt><dd>{money(car.amount)}</dd>
        </div>}
      </dl>
    </details>}
    {car.priceNote && <p className="breakdown__note">{car.priceNote}</p>}
    {checked && Number.isFinite(checked.valueOf()) && <p className="breakdown__note">
      Данные объявления от <time dateTime={car.checkedAt ?? undefined}>{ruTime.format(checked)} мск</time>.
    </p>}
  </div>;
}

export function VehicleDetail({ car }: { car: Vehicle }) {
  const numberLabel = car.offerId ? `Объявление № ${car.offerId}` : '';
  const carLabel = [[car.title, car.year].filter(Boolean).join(', '), numberLabel].filter(Boolean).join(' · ');
  const facts = [car.year, car.mileage !== null && `${number.format(car.mileage)} км`, car.engine].filter(Boolean);
  return <>
    <section className="section section--sm vehicle-detail"><div className="container carpage">
      <Gallery car={car} />
      <aside className="buybox"><div className="buybox__card">
        <h1 className="buybox__title">{car.title}{!!facts.length && <small>{facts.join(' · ')}</small>}</h1>
        {!!car.badges.length && <div className="buybox__tags">{car.badges.map(badge =>
          <span key={badge.label} className={`badge badge--${badge.style}`}>{badge.label}</span>)}</div>}
        <PriceEstimate car={car} />
        <div className="buybox__actions"><button type="button" className="btn btn--primary btn--block"
          data-modal="request" data-lead-tag={car.archived ? 'similar' : 'vehicle'} data-lead-form-id="vehicle.details"
          data-modal-title={car.archived
            ? `Получите от 10 актуальных вариантов ${car.title}${car.year ? ` ${car.year} года` : ''}`
            : 'Получите точный расчёт стоимости'}
          data-modal-subject={(car.archived ? 'Хочу такой же: ' : 'Заявка на ') + carLabel} data-modal-car={carLabel}
          data-modal-text="Проверим наличие и подготовим расчёт до вашего города.">
          {car.archived ? 'Хочу такой же' : 'Получить точный расчёт'}
        </button></div>
      </div>
      {car.manager && <div className="manager">
        <div className="manager__photo" aria-hidden="true">{car.manager.portrait &&
          <img className="sales-portrait" src={car.manager.portrait} alt="" width="56" height="56" loading="lazy" />}</div>
        <div><div className="manager__name">{car.manager.name}</div><div className="manager__role">{car.manager.role}</div></div>
        <a className="manager__phone" href={car.manager.phoneUrl}><small className="manager__role">{car.manager.department}</small>
          <br />{car.manager.phone}</a>
      </div>}
      </aside>
    </div></section>
    <section className="section section--white"><div className="container">
      <h2>Характеристики автомобиля</h2>
      {!!car.specs.length && <dl className="spec spec--cols">{car.specs.map(spec =>
        <div key={spec.label}><dt>{spec.label}</dt><dd>{spec.value}</dd></div>)}</dl>}
      {car.description && <div className="prose">{car.description.split(/\n\s*\n/).map((text, i) =>
        <p key={i}>{text.split('\n').map((line, j) => <Fragment key={j}>{j > 0 && <br />}{line}</Fragment>)}</p>)}</div>}
      <p className="u-mt-6"><a className="link" href={car.modelUrl}>Все предложения по модели</a></p>
    </div></section>
  </>;
}
