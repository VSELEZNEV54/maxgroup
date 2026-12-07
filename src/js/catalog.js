// Одна форма для статических карточек и обновляемых предложений модели.
(() => {
  'use strict';

  const carCount = new Intl.PluralRules('ru');
  const carWords = { one: 'автомобиль', few: 'автомобиля', many: 'автомобилей', other: 'автомобилей' };
  const count = (n) => n + ' ' + carWords[carCount.select(n)];
  const digits = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const sorts = {
    popular: ['popular', -1], recent: ['recent', -1], 'price-asc': ['finalPrice', 1], 'price-desc': ['finalPrice', -1],
    'year-desc': ['year', -1], 'year-asc': ['year', 1], 'mileage-asc': ['mileage', 1], 'mileage-desc': ['mileage', -1],
    'hp-desc': ['hp', -1], 'grade-desc': ['grade', -1], 'grade-asc': ['grade', 1],
  };
  const hybridTypes = ['hybrid', 'phev', 'erev', 'mhev'];
  const dependentFilters = { country: ['brand', 'model', 'generation'], brand: ['model', 'generation'], model: ['generation'] };

  function customOption(field, value) {
    let option = Array.from(field.options).find((o) => o.hasAttribute('data-custom') && o.value === value);
    if (!option) {
      option = new Option(value, value);
      option.dataset.custom = '';
      option.dataset.count = '0';
      option.label = value + ' (0)';
      field.add(option);
    }
    return option;
  }

  function listing(root) {
    const server = root.hasAttribute('data-server-catalog');
    const directory = root.hasAttribute('data-catalog-search');
    const form = root.querySelector('[data-filters]');
    const fields = Array.from(form.querySelectorAll('[data-filter]'));
    const controls = Object.fromEntries(fields.map((f) => [f.dataset.filter, f]));
    const sort = root.querySelector('[data-sort]');
    const generations = JSON.parse(form.querySelector('[data-generation-options]').textContent);
    const facets = form.hasAttribute('data-facets') ? JSON.parse(form.dataset.facets) : null;
    const reset = form.querySelector('[data-filters-reset]');
    const show = form.querySelector('[data-filter-show]');
    const more = root.querySelector('[data-cars-more]');
    const quiz = document.getElementById(root.dataset.catalogQuiz || '');
    const extra = form.querySelector('.filters__extra');
    const toggle = form.querySelector('[data-filter-toggle]');
    const badge = form.querySelector('[data-filter-badge]');
    const panel = form.querySelector('.filters__panel');
    const phone = matchMedia('(max-width: 600px)');
    const expandOnMobile = Boolean(root.closest('.catalog-landing + .catalog-listing'));
    const base = (field) => field.dataset.default || '';
    const value = (field) => {
      if (field.type === 'search') return field.value.trim();
      return field.tagName === 'INPUT' ? field.value.replace(/\s/g, '') : field.value;
    };
    const displayValue = (field, number) => number && !field.dataset.filter.startsWith('year-') ? digits.format(Number(number)) : number;
    let grid, cards, limit, shown, matched, previousSort;
    let pending, timer;
    let displayedUrl = location.pathname + location.search;
    const message = document.createElement('p');
    if (server) {
      message.className = 'small u-mt-3';
      message.setAttribute('role', 'status');
      message.hidden = true;
      form.after(message);
    }

    function inventory() {
      grid = root.querySelector('[data-cars]');
      cards = grid ? Array.from(grid.querySelectorAll('[data-car], [data-offer-id]')) : [];
      limit = Number(grid?.dataset.pageSize) || Infinity;
      shown = limit;
      previousSort = null;
    }

    function dependentChoices(selectedGeneration = controls.generation.value) {
      const country = controls.country?.value;
      const brand = controls.brand.value;
      const model = controls.model.value;
      const rows = facets || cards.map((c) => c.dataset);
      const inCountry = rows.filter((c) => !country || c.country === country);
      const inBrand = inCountry.filter((c) => !brand || c.brand === brand);
      for (const [field, list] of [[controls.brand, inCountry], [controls.model, inBrand]]) {
        const key = field.dataset.filter;
        const totals = new Map();
        for (const row of list) {
          const n = Number(row.count ?? 1);
          totals.set(row[key], (totals.get(row[key]) || 0) + n);
          if (key === 'model') {
            const marketModel = row.model + '@' + row.country;
            totals.set(marketModel, (totals.get(marketModel) || 0) + n);
          }
        }
        let unavailableSelection;
        for (const option of field.options) {
          if (!option.value) continue;
          if (option.hasAttribute('data-custom')) {
            option.dataset.count = '0';
            option.label = option.textContent + ' (0)';
            option.hidden = option.disabled = !option.selected;
            continue;
          }
          const markets = option.dataset.markets?.split(' ');
          const profile = markets && (!country || markets.includes(country))
            && (key !== 'model' || !brand || option.dataset.make === brand);
          let n = totals.get(option.value) || 0;
          if (option.dataset.profile && !server) {
            n = Number(option.dataset.count);
            if (option.dataset.profile === root.dataset.modelProfile) n = cards.length;
            else if (option.dataset.until && Number(option.dataset.until) <= Date.now()) n = 0;
          }
          option.dataset.count = n;
          option.label = option.textContent + ' (' + digits.format(n) + ')';
          const unavailable = !base(field) && !totals.has(option.value) && !profile;
          if (unavailable && option.selected) unavailableSelection = option.value;
          option.hidden = option.disabled = unavailable;
        }
        // Ссылка с собственным названием может совпасть с моделью из другого рынка.
        if (unavailableSelection) {
          const own = customOption(field, unavailableSelection);
          own.disabled = own.hidden = false;
          own.selected = true;
        }
      }
      const field = controls.generation;
      const [modelSlug] = model.split('@');
      const modelCars = inBrand.filter((c) => c.model === modelSlug);
      const modelBrands = [...new Set(modelCars.map((c) => c.brand))];
      const make = brand || (modelBrands.length === 1 ? modelBrands[0] : '');
      const history = generations[make + '/' + modelSlug] || [];
      const hint = !model ? 'Сначала выберите модель' : !make ? 'Сначала выберите марку' : 'Нет данных о поколении';
      field.replaceChildren(new Option(history.length ? 'Все поколения' : hint, ''));
      for (const row of history) {
        const years = row.from + ' – ' + (row.to || 'н. в.');
        const option = new Option(years + ' · ' + row.label, row.id);
        Object.assign(option.dataset, { years, edition: row.label, codes: (row.codes || []).join(', '), photo: form.dataset.images + '/' + row.photo });
        field.add(option);
      }
      // Старые закладки содержат код кузова конкретного автомобиля.
      const legacy = selectedGeneration && cards.find((c) => c.dataset.brand === make && c.dataset.model === model && c.dataset.frame === selectedGeneration)?.dataset.generation;
      field.value = history.some((g) => g.id === selectedGeneration) ? selectedGeneration : legacy || '';
      field.disabled = !history.length;
      root.dispatchEvent(new Event('catalog:choices'));
    }

    function matches(card, active) {
      const data = card.dataset;
      return active.every(([key, val]) => {
        if (key === 'hp-max' && val === '160') return data.low === '1';
        if (key === 'q') return val.toLocaleLowerCase('ru').split(/\s+/).every((word) => (data.searchText || '').toLocaleLowerCase('ru').includes(word));
        if (key === 'fuel' && val === 'hybrid') return hybridTypes.includes(data.fuel);
        if (key === 'power') return Number(data.hp) > 0 && (val === 'over-160' ? Number(data.hp) > 160 : Number(data.hp) <= 160);
        if (key === 'body') return val.split('|').includes(data.body);
        if (key.endsWith('-min') || key.endsWith('-max')) {
          const field = key.slice(0, -4);
          const raw = data[field === 'price' ? 'finalPrice' : field];
          if (raw == null || raw === '') return false;
          return key.endsWith('-min') ? Number(raw) >= Number(val) : Number(raw) <= Number(val);
        }
        return data[key] === val;
      });
    }

    function paramsFor(url) {
      const params = new URLSearchParams(location.search);
      for (const field of fields) {
        const v = value(field);
        const key = field.dataset.filter;
        if (v !== base(field) && (v || server)) params.set(key, v);
        else params.delete(key);
      }
      if (sort && sort.value !== base(sort)) params.set('sort', sort.value);
      else params.delete('sort');
      url.search = params.toString();
      return url;
    }

    function showResults() {
      const url = paramsFor(new URL(form.action));
      url.hash = 'catalog-results';
      location.assign(url);
    }

    async function loadResults(url, { commit = true, scroll = false } = {}) {
      clearTimeout(timer);
      pending?.abort();
      const request = new AbortController();
      pending = request;
      grid.setAttribute('aria-busy', 'true');
      message.hidden = true;
      try {
        const response = await fetch(url, { signal: request.signal });
        if (!response.ok) throw new Error('Catalog HTTP ' + response.status);
        const doc = document.createElement('template');
        doc.innerHTML = await response.text();
        if (request.signal.aborted) return;
        const results = doc.content.querySelector('[data-server-catalog]');
        const nextGrid = results?.querySelector('[data-cars]');
        if (!nextGrid) throw new Error('Missing catalog results');
        const oldPagination = root.querySelector('[data-catalog-pagination]');
        const pagination = results.querySelector('[data-catalog-pagination]');
        oldPagination?.remove();
        grid.replaceWith(nextGrid);
        if (pagination) nextGrid.after(pagination);
        const head = root.querySelector('[data-results-head]');
        const nextHead = results.querySelector('[data-results-head]');
        head.hidden = nextHead.hidden;
        head.querySelector('[data-results-count]').textContent = nextHead.querySelector('[data-results-count]').textContent;
        const empty = root.querySelector('[data-cars-empty]');
        const nextEmpty = results.querySelector('[data-cars-empty]');
        if (empty && nextEmpty) empty.replaceWith(nextEmpty);
        if (quiz) quiz.hidden = doc.content.getElementById(quiz.id)?.hidden ?? true;
        inventory();
        displayedUrl = url.pathname + url.search;
        if (commit && displayedUrl !== location.pathname + location.search) history.pushState(history.state, '', url);
        if (scroll) {
          if (phone.matches) disclosure(false);
          root.querySelector('#catalog-results').scrollIntoView({ block: 'start' });
        }
      } catch {
        if (!request.signal.aborted) {
          message.textContent = 'Не удалось обновить выдачу. Нажмите «Показать автомобили», чтобы повторить.';
          message.hidden = false;
        }
      } finally {
        if (pending === request) {
          grid.removeAttribute('aria-busy');
          pending = undefined;
        }
      }
    }

    function updateResults({ delay = 0, scroll = false } = {}) {
      clearTimeout(timer);
      pending?.abort();
      if (form.querySelector('[aria-invalid="true"]')) return;
      const url = paramsFor(new URL(form.action));
      url.hash = location.hash;
      if (delay) timer = setTimeout(() => loadResults(url), delay);
      else loadResults(url, { scroll });
    }

    function render(sync = true) {
      const changed = fields.filter((f) => value(f) !== base(f));
      const active = changed.filter(value).map((f) => [f.dataset.filter, value(f)]);
      for (const range of form.querySelectorAll('[data-range]')) {
        const lo = controls[range.dataset.range + '-min'], hi = controls[range.dataset.range + '-max'];
        const reversed = Boolean(value(lo) && value(hi) && Number(value(lo)) > Number(value(hi)));
        range.classList.toggle('is-invalid', reversed);
        for (const f of [lo, hi]) {
          f.setAttribute('aria-invalid', String(reversed));
          if (reversed) f.setAttribute('aria-describedby', 'filter-' + range.dataset.range + '-error');
          else f.removeAttribute('aria-describedby');
        }
      }
      const size = server ? changed.length : active.length;
      reset.hidden = !size && (!sort || sort.value === base(sort));
      badge.hidden = !size;
      badge.textContent = size;
      if (server || directory) return; // Счётчик относится к выдаче на целевой странице.
      let ordered = cards;
      if (Object.hasOwn(sorts, sort.value)) {
        const [key, dir] = sorts[sort.value];
        ordered = cards.slice().sort((a, b) => {
          const x = a.dataset[key], y = b.dataset[key];
          if (!x || !y) return Number(!x) - Number(!y);
          return (Number(x) - Number(y)) * dir;
        });
      }
      matched = 0;
      for (const card of ordered) {
        const ok = matches(card, active);
        if (ok) matched++;
        card.hidden = !ok || matched > shown;
        if (!card.hidden) card.classList.add('is-in');
        if (sort.value !== previousSort) grid.append(card);
      }
      previousSort = sort.value;
      const n = Math.min(matched, shown);
      if (quiz) {
        quiz.hidden = matched > shown;
        grid.classList.toggle('cars-grid--duo', n > 1);
      }
      const countEl = root.querySelector('[data-results-count]');
      if (countEl) countEl.textContent = count(matched) + (active.length ? ' из ' + cards.length : '');
      show.textContent = 'Показать ' + count(matched);
      show.disabled = !grid;
      if (more) {
        more.parentElement.hidden = matched <= shown;
        more.querySelector('span').textContent = 'Показать еще ' + Math.min(matched - n, limit);
      }
      const empty = root.querySelector('[data-cars-empty]');
      if (empty) empty.hidden = matched > 0;
      root.querySelector('[data-results-head]').hidden = !cards.length;
      if (sync) {
        const url = paramsFor(new URL(location.href));
        if (url.href !== location.href) {
          try { history.replaceState(history.state, '', url); } catch { /* автономная сборка file:// */ }
        }
      }
    }

    function readUrl() {
      const params = new URLSearchParams(location.search);
      // Старые ссылки из квиза задавали строгую нижнюю границу строкой в price-max.
      if (params.get('price-max') === 'over-5000000') {
        params.set('price-max', '');
        params.set('price-min', '5000001');
      }
      for (const field of fields) {
        const key = field.dataset.filter, v = params.get(key);
        if (v === null || key === 'generation') continue;
        if (field.tagName === 'INPUT') {
          if (key === 'q') field.value = v.slice(0, 100);
          else {
            const number = v.replace(/\s/g, '');
            const valid = /^\d{1,12}$/.test(number) && (!key.startsWith('year-') || number.length <= 4);
            field.value = valid ? displayValue(field, number) : '';
          }
        } else {
          if (key === 'body' && v.includes('|') && v.split('|').every((b) => Array.from(field.options).some((o) => b && o.value === b))) {
            field.add(new Option(v.split('|').join(' / '), v));
          }
          if (!Array.from(field.options).some((o) => o.value === v) && (key === 'brand' || key === 'model') && v.length <= 100) {
            customOption(field, v);
          }
          const options = Array.from(field.options);
          const option = options.find((o) => o.value === v) || options
            .filter((o) => o.dataset.match && new RegExp(o.dataset.match, 'i').test(v))
            .sort((a, b) => Number(a.dataset.matchPriority || 0) - Number(b.dataset.matchPriority || 0))[0];
          if (option) field.value = option.value;
        }
      }
      if (sort && Object.hasOwn(sorts, params.get('sort'))) sort.value = params.get('sort');
      dependentChoices(params.get('generation') || '');
      if (extra && fields.some((field) => extra.contains(field) && value(field) !== base(field))) extra.open = true;
    }

    form.addEventListener('input', (e) => {
      const f = e.target;
      if (!f.matches('input[data-filter]')) return;
      if (f.type !== 'search') f.value = f.value.replace(/[^\d\s]/g, '');
      shown = limit;
      render();
      if (server) updateResults({ delay: 300 });
    });
    form.addEventListener('focusout', (e) => {
      const f = e.target;
      if (f.matches('input[data-filter]:not([type="search"])')) f.value = displayValue(f, value(f));
    });
    form.addEventListener('change', (e) => {
      const f = e.target;
      if (f.tagName !== 'SELECT') return;
      const key = f.dataset.filter;
      if (!key) return;
      if (key === 'power') controls['hp-max'].value = '';
      const children = dependentFilters[key] || [];
      const selected = f.selectedOptions[0];
      const custom = selected?.hasAttribute('data-custom') && base(f);
      const destination = custom ? controls.brand.options[0].dataset.url : selected?.dataset.url;
      if (destination && !server && !directory) {
        const target = new URL(destination, location.href);
        const preset = new URLSearchParams(target.search);
        const url = paramsFor(target);
        for (const name of [key, ...children]) url.searchParams.delete(name);
        for (const [name, val] of preset) url.searchParams.set(name, val);
        if (custom) {
          url.searchParams.set(key, selected.value);
          if (key === 'model') url.searchParams.set('brand', controls.brand.value);
        }
        f.value = base(f);
        location.assign(url);
        return;
      }
      for (const name of children) {
        controls[name].value = server && f.value !== base(f) ? '' : base(controls[name]);
      }
      dependentChoices();
      shown = limit;
      render();
      if (server) updateResults();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (server) { updateResults({ scroll: true }); return; }
      if (directory) { showResults(); return; }
      if (phone.matches) disclosure(false);
      root.querySelector('#catalog-results').scrollIntoView({ block: 'start' });
    });
    function disclosure(expanded) {
      toggle.hidden = !phone.matches;
      panel.hidden = phone.matches && !expanded;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
    }
    toggle.addEventListener('click', () => disclosure(panel.hidden));
    phone.addEventListener('change', () => disclosure(expandOnMobile));
    disclosure(expandOnMobile);
    sort?.addEventListener('change', () => {
      if (server) { updateResults(); return; }
      shown = limit;
      render();
    });
    root.addEventListener('click', (e) => {
      if (!e.target.closest('[data-filters-reset], [data-filters-reset-all]')) return;
      e.preventDefault();
      for (const f of fields) f.value = base(f);
      if (sort) sort.value = base(sort) || 'popular';
      shown = limit;
      dependentChoices();
      render();
      if (server) updateResults();
    });
    more?.addEventListener('click', () => { shown += limit; render(); });
    root.addEventListener('catalog:updated', () => {
      inventory();
      dependentChoices();
      render();
    });
    if (server) {
      // При возврате браузер может восстановить несохранённый выбор поверх серверной выдачи.
      function restoreFilters() {
        setTimeout(() => {
          for (const field of fields) field.value = base(field);
          if (sort) sort.value = base(sort) || 'popular';
          readUrl();
          render(false);
          if (displayedUrl !== location.pathname + location.search) loadResults(new URL(location.href), { commit: false });
          else {
            clearTimeout(timer);
            pending?.abort();
          }
        }, 0);
      }
      window.addEventListener('pageshow', (event) => {
        if (event.persisted || performance.getEntriesByType('navigation')[0]?.type === 'back_forward') restoreFilters();
      });
      window.addEventListener('popstate', restoreFilters);
    }
    inventory();
    readUrl();
    render();
  }

  document.querySelectorAll('[data-catalog-list], [data-server-catalog], [data-catalog-search]').forEach(listing);
})();
