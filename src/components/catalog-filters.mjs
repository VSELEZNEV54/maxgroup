// На вложенных страницах марка и модель задают исходный выбор фильтра.
import { html, esc, attrs, u, a, count, slugify } from '../lib/core.mjs';
import { icon } from '../lib/icons.mjs';
import { generationsFor } from '../data/generations.mjs';
import { modelParts, OFFER_LIFETIME } from '../data/model-offers.mjs';
import { driveOptions, fuelOptions } from '../data/catalog-filter-options.mjs';
import { selectControl } from './select.mjs';
import { R } from '../routes.mjs';

const countryNames = { japan: 'Япония', korea: 'Корея', china: 'Китай' };
const carsWord = ['автомобиль', 'автомобиля', 'автомобилей'];
const powerOptions = [{ value: 'up-to-160', name: 'До 160 л.с.' }, { value: 'over-160', name: 'Больше 160 л.с.' }];

function choices(cars, value, label = value) {
  const rows = new Map();
  for (const car of cars) {
    const key = value(car);
    if (key) rows.set(key, { value: key, name: label(car) });
  }
  return [...rows.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru', { numeric: true }));
}

export function inventoryCounts(cars) {
  const groups = new Map();
  for (const { country, brandSlug: brand, modelSlug: model } of cars) {
    const key = [country, brand, model].join('/');
    if (!groups.has(key)) groups.set(key, { country, brand, model, count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()];
}

export function ranked(options, rows, key) {
  const totals = new Map();
  for (const row of rows) totals.set(row[key], (totals.get(row[key]) || 0) + row.count);
  return options.map((o) => ({ ...o, count: o.profile ? o.stock : totals.get(o.value) || 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru', { numeric: true }));
}

// Варианты из подборок дополняют модели, для которых в основном каталоге нет лотов.
export function includeModelProfiles(ctx, cars, country, scope = {}) {
  const brands = new Map((scope.brands || choices(cars, (c) => c.brandSlug, (c) => c.brand)).map((b) => [b.value, { ...b }]));
  const models = new Map((scope.models || choices(cars, (c) => c.modelSlug, (c) => c.model)).map((m) => [m.value, m]));
  if (scope.model) {
    for (const m of ctx.models.filter((m) => m.country === country && m.brandSlug === scope.brand)) {
      if (!models.has(m.slug)) models.set(m.slug, { value: m.slug, name: m.name, url: m.url });
    }
  }
  const extra = new Map();
  for (const p of ctx.popularModels) {
    if (country && p.country !== country) continue;
    const parts = modelParts(p.name);
    const name = parts.brand.replace(' (Samsung)', '');
    const make = slugify(name);
    const value = slugify(parts.model);
    if (!brands.has(make)) brands.set(make, { value: make, name,
      url: scope.brand ? R.country(p.country) + '?brand=' + make : null });
    const b = brands.get(make);
    (b.markets ||= new Set()).add(p.country);
    if ((scope.brand && scope.brand !== make) || models.has(value)) continue;
    const options = extra.get(value) || [];
    options.push({ value, name: parts.model, make, markets: [p.country], url: p.pricesUrl });
    extra.set(value, options);
  }
  for (const group of extra.values()) {
    for (const option of group) {
      if (group.length > 1) {
        option.value += '@' + option.markets[0];
        option.name += ' · ' + countryNames[option.markets[0]];
      }
      models.set(option.value, option);
    }
  }
  const profiles = new Map(ctx.popularModels.flatMap((p) => [[p.url, p], [p.pricesUrl, p]]));
  for (const option of models.values()) {
    const p = profiles.get(option.value === scope.model && scope.profile ? scope.profile : option.url);
    if (!p) continue;
    option.profile = p.url;
    option.until = Date.parse(p.offers?.checkedAt) + OFFER_LIFETIME || 0;
    option.stock = option.until > Date.now() ? p.offers.cars.length : 0;
  }
  return { ...scope, brands: [...brands.values()], models: [...models.values()],
    market: scope.brand ? country : undefined,
    facets: scope.brand ? inventoryCounts(ctx.cars.filter((c) => c.country === country)) : undefined };
}

function selectField(key, title, placeholder, options, current = '', allUrl) {
  const isSort = key === 'sort';
  const vehicle = key === 'brand' || key === 'model';
  return selectControl({ id: 'catalog-' + key, kind: key, label: title, name: isSort ? undefined : key, search: vehicle, custom: vehicle,
    attributes: { 'data-sort': isSort, 'data-filter': isSort ? null : key, 'data-default': current },
    options: html`${placeholder ? `<option value=""${attrs({ 'data-url': allUrl && u(allUrl) })}>${esc(placeholder)}</option>` : ''}
      ${options.map(({ value, name, url, make, markets, count, profile, until, pattern, priority }) => `<option value="${esc(value)}"${attrs({ selected: value === current,
        label: vehicle ? `${name} (${count})` : null, 'data-count': count, 'data-profile': profile, 'data-until': until,
        'data-make': make, 'data-markets': markets ? [...markets].join(' ') : null, 'data-match': pattern, 'data-match-priority': priority,
        'data-logo': key === 'brand' ? a('img/makes/' + value + '.webp') : null,
        'data-url': url && value !== current ? u(url) : null })}>${esc(name)}</option>`)}` });
}

function rangeFields(key, label, unit = '') {
  return html`<fieldset class="field filter-range" data-range="${key}">
    <legend class="field__label">${label}${unit ? ', ' + unit : ''}</legend>
    <div class="filter-range__inputs">${[['min', 'от'], ['max', 'до']].map(([bound, hint]) => html`
      <input class="field__control" type="text" inputmode="numeric" autocomplete="off"
        name="${key}-${bound}" data-filter="${key}-${bound}" aria-label="${label} ${hint}${unit ? ', ' + unit : ''}" placeholder="${hint}" maxlength="${key === 'year' ? 4 : 16}">`)}</div>
    <span class="field__error" id="filter-${key}-error">Значение «от» больше «до»</span>
  </fieldset>`;
}

function generationOptions(cars, scope) {
  const data = {};
  const pairs = scope.model ? [[scope.brand, scope.model]] : cars.map((c) => [c.brandSlug, c.modelSlug]);
  for (const [brand, model] of pairs) {
    const key = brand + '/' + model;
    if (data[key]) continue;
    data[key] = generationsFor(brand, model).map((g) => ({
      id: g.id, label: g.label, from: g.from, to: g.to, codes: g.codes, photo: g.photo,
    }));
  }
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function filtersBar(cars, { scope = {}, quizFilters = false, destination } = {}) {
  const rows = scope.facets || inventoryCounts(cars);
  const brands = ranked(scope.brands || choices(cars, (c) => c.brandSlug, (c) => c.brand), rows, 'brand');
  const models = ranked(scope.models || choices(cars, (c) => c.modelSlug, (c) => c.model),
    scope.brand ? rows.filter((r) => r.brand === scope.brand) : rows, 'model');
  const countries = Object.entries(countryNames).filter(([value]) => rows.some((r) => r.country === value))
    .map(([value, name]) => ({ value, name }));
  const bodies = choices(cars, (c) => c.body);
  const extra = [
    rangeFields('price', 'Цена', '₽'),
    rangeFields('year', 'Год выпуска'),
    rangeFields('mileage', 'Пробег', 'км'),
    selectField('power', 'Мощность двигателя', 'Любая мощность', powerOptions),
    selectField('drive', 'Привод', 'Любой привод', driveOptions),
    selectField('fuel', 'Топливо', 'Любое топливо', fuelOptions),
    countries.length > 1 ? selectField('country', 'Страна покупки', 'Все страны', countries) : '',
    bodies.length > 1 ? selectField('body', 'Кузов', 'Все варианты', bodies) : '',
    quizFilters ? selectField('age', 'Возраст', 'Любой возраст', [
      { value: 'le3', name: 'До 3 лет' }, { value: '3to5', name: 'От 3 до 5 лет' }, { value: 'gt5', name: 'Старше 5 лет' },
    ]) : '',
  ].filter(Boolean);
  return html`<form id="catalog-filters" class="filters" data-filters data-images="${u('/assets/img')}" aria-label="Фильтры автомобилей"${attrs({ action: destination && u(destination) + '#catalog-results', method: destination && 'get', 'data-facet-market': scope.market, 'data-facets': scope.facets && JSON.stringify(rows) })}>
    <script type="application/json" data-generation-options>${generationOptions(cars, scope)}</script>
    <input type="hidden" data-filter="hp-max" name="hp-max" data-default="">
    <button class="filters__toggle" type="button" data-filter-toggle aria-expanded="false" aria-controls="catalog-fields" hidden>
      ${icon('filter')}<span>Фильтры</span><span class="filters__badge" data-filter-badge hidden></span>${icon('chevron', 'filters__caret')}
    </button>
    <div class="filters__panel" id="catalog-fields">
      <div class="filters__grid filters__grid--main">
        <label class="field filters__query" for="catalog-query"><span class="field__label">Поиск по модели</span>
          <input type="search" id="catalog-query" data-filter="q" name="q" class="field__control" maxlength="100"
            autocomplete="off" placeholder="Например, Toyota Prius">
        </label>
        ${selectField('brand', 'Марка', 'Все марки', brands, scope.brand, scope.countryUrl)}
        ${selectField('model', 'Модель', 'Все модели', models, scope.model, scope.brandUrl)}
        ${selectField('generation', 'Поколение', 'Сначала выберите модель', [])}
      </div>
      <div class="filters__footer">
        <details class="filters__extra">
          <summary>Дополнительные фильтры</summary><div class="filters__grid">${extra}</div>
        </details>
        <div class="filters__actions">
          <button class="filters__reset" type="button" data-filters-reset hidden>Сбросить</button>
          <button class="btn btn--primary" type="submit" data-filter-show>${destination ? 'Показать автомобили' : 'Показать ' + count(cars.length, carsWord)}</button>
        </div>
      </div>
    </div>
  </form>`;
}

export function resultsHead(total) {
  return html`<div id="catalog-results"><div class="results-head" data-results-head${attrs({ hidden: !total })}>
    <p class="results-head__count" data-results-count aria-live="polite">${count(total, carsWord)}</p>
    ${selectField('sort', 'Сортировка', '', [
      { value: 'popular', name: 'По популярности' },
      { value: 'recent', name: 'Сначала свежие объявления' },
      { value: 'price-asc', name: 'Цена ниже во Владивостоке' }, { value: 'price-desc', name: 'Цена выше во Владивостоке' },
      { value: 'year-desc', name: 'Год выпуска — новее' }, { value: 'year-asc', name: 'Год выпуска — старше' },
      { value: 'mileage-asc', name: 'Пробег — меньше' }, { value: 'mileage-desc', name: 'Пробег — больше' },
      { value: 'hp-desc', name: 'Мощность — выше' },
      { value: 'grade-desc', name: 'Аукционная оценка — выше' }, { value: 'grade-asc', name: 'Аукционная оценка — ниже' },
    ], 'popular')}
  </div></div>`;
}

export function filteredEmpty({ visible = false } = {}) {
  return html`<div class="empty" data-cars-empty${attrs({ hidden: !visible })}>
    <p class="h3">По этим параметрам автомобилей нет</p>
    <div class="btn-row">
      <button class="btn btn--ghost" type="button" data-filters-reset-all>Сбросить фильтры</button>
    </div>
  </div>`;
}
