import {useMemo, useState} from 'react';
import styles from './Panel.module.css';
import site from './Site.module.css';
import {api, stamp} from './client';
import {Icon} from './PanelShell';
import type {Resource, Slot, Version} from '../../server/revisions';

type Rows = (number | null)[][];
type Patch = Record<string, unknown>;

const groups: {title: string; note: string; keys: string[]}[] = [
  {title: 'Комиссия и расходы', note: 'Входят в итоговую цену «под ключ» во Владивостоке.',
    keys: ['costs.commission', 'costs.commissionStep', 'costs.vladivostok', 'costs.logistics', 'costs.japan.fixed', 'costs.korea.fixed', 'costs.china.fixed']},
  {title: 'Таможенное оформление', note: 'Сбор за оформление зависит от таможенной стоимости автомобиля.', keys: ['fee']},
  {title: 'Таможенная пошлина', note: 'Для автомобилей до 3 лет пошлина считается от стоимости, для старших — от объёма двигателя.',
    keys: ['ets.le3', 'ets.3to5', 'ets.gt5', 'stp.duty', 'stp.vat']},
  {title: 'Утилизационный сбор', note: 'Сбор = базовая ставка × коэффициент из таблицы. Льготные коэффициенты действуют при ввозе для себя.',
    keys: ['util.base', 'util.pref.coefNew', 'util.pref.coefOld', 'util.personal.ice', 'util.personal.ev', 'util.full.ice', 'util.full.ev']},
];

const labels: Record<string, string> = {
  'costs.commission': 'Комиссия Макс Групп', 'costs.commissionStep': 'Шаг округления цены для комиссии, ₽',
  'costs.vladivostok': 'Расходы во Владивостоке, ₽', 'costs.logistics': 'Логистика по России, ₽',
  'costs.japan.fixed': 'Расходы в Японии, ¥', 'costs.korea.fixed': 'Расходы в Корее, ₩', 'costs.china.fixed': 'Расходы в Китае, ¥ (юань)',
  fee: 'Сбор за таможенное оформление', 'ets.le3': 'Пошлина для автомобилей до 3 лет', 'ets.3to5': 'Пошлина для автомобилей 3–5 лет',
  'ets.gt5': 'Пошлина для автомобилей старше 5 лет', 'stp.duty': 'Ставка пошлины для юрлиц (доля)', 'stp.vat': 'Ставка НДС для юрлиц (доля)',
  'util.base': 'Базовая ставка утильсбора, ₽', 'util.pref.coefNew': 'Льготный коэффициент до 3 лет', 'util.pref.coefOld': 'Льготный коэффициент старше 3 лет',
  'util.personal.ice': 'Коэффициенты для себя · бензин, дизель, гибриды', 'util.personal.ev': 'Коэффициенты для себя · электромобили',
  'util.full.ice': 'Коэффициенты для перепродажи · бензин, дизель, гибриды', 'util.full.ev': 'Коэффициенты для перепродажи · электромобили',
};
const hints: Record<string, string> = {
  'stp.duty': '0,15 — это 15%.', 'stp.vat': '0,22 — это 22%.',
  'costs.commissionStep': 'Цена автомобиля округляется вверх до этого шага, затем ищется строка комиссии.',
};
const tierColumns: Record<string, string[]> = {
  'costs.commission': ['Цена автомобиля до, ₽', 'Комиссия, ₽'],
  fee: ['Таможенная стоимость до, ₽', 'Сбор, ₽'],
  'ets.le3': ['Стоимость до, €', 'Доля от стоимости', 'Не меньше, € за см³'],
  'ets.3to5': ['Объём до, см³', '€ за см³'],
  'ets.gt5': ['Объём до, см³', '€ за см³'],
};
const volumes: Record<string, string> = {
  le1000: 'до 1000 см³', '1001_2000': '1001–2000 см³', '2001_3000': '2001–3000 см³', '3001_3500': '3001–3500 см³', gt3500: 'свыше 3500 см³',
};
const iceHp = [70, 100, 130, 160, 190, 220, 250, 280, 310, 340, 370, 400, 430, 460, 500, null];
const evHp = [80, 100, 130, 160, 190, 220, 250, 280, 310, 340, 370, 400, 430, 460, 500, null];
const power = (key: string, i: number) => {
  const list = key.endsWith('.ev') ? evHp : iceHp;
  const top = list[i], prev = list[i - 1];
  if (top === undefined) return 'Строка ' + (i + 1);
  if (i === 0) return 'до ' + top + ' л.с.';
  return top === null ? 'свыше ' + prev + ' л.с.' : (Number(prev) + 1) + '–' + top + ' л.с.';
};
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const number = (raw: string) => raw.trim() === '' ? null : Number(raw.replace(',', '.'));

function Num({value, onChange, label, placeholder}: {value: number | null; onChange: (v: number | null) => void; label: string; placeholder?: string}) {
  return <input className={styles.input + ' ' + site.num} type="number" inputMode="decimal" min="0" step="any" aria-label={label}
    placeholder={placeholder} value={value ?? ''} onChange={e => onChange(number(e.target.value))}/>;
}

function Tiers({name, value, base, onChange}: {name: string; value: Rows; base: Rows; onChange: (v: Rows) => void}) {
  const columns = tierColumns[name] || base[0].map((_, i) => i === 0 ? 'До включительно' : 'Значение ' + i);
  const open = base.at(-1)?.[0] === null;
  const set = (i: number, j: number, v: number | null) => onChange(value.map((row, k) => k === i ? row.map((n, c) => c === j ? v : n) : row));
  function add() {
    const rows = value.map(r => [...r]);
    const fresh = value[0].map(() => 0);
    rows.splice(open ? rows.length - 1 : rows.length, 0, fresh);
    onChange(rows);
  }
  return <div className={site.tableWrap}>
    <table className={site.grid}>
      <thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}<th aria-label="Действия"/></tr></thead>
      <tbody>{value.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>
        {j === 0 && v === null && open && i === value.length - 1 ? <span className={site.cellNote}>и выше</span>
          : <Num value={v} label={columns[j] + ', строка ' + (i + 1)} onChange={n => set(i, j, n)}/>}
      </td>)}
        <td className={site.rowAct}><button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnIcon} aria-label={'Удалить строку ' + (i + 1)}
          disabled={value.length === 1 || (open && i === value.length - 1)} onClick={() => onChange(value.filter((_, k) => k !== i))}><Icon name="x"/></button></td>
      </tr>)}</tbody>
    </table>
    <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} onClick={add}>Добавить строку</button>
  </div>;
}

type Table = Record<string, Rows>;
function Matrix({name, value, onChange}: {name: string; value: Record<string, unknown>; onChange: (v: unknown) => void}) {
  const nested = name.endsWith('.ice');
  const outer = Object.keys(value);
  const [volume, setVolume] = useState(outer.find(k => k === '1001_2000') || outer[0]);
  const table = (nested ? value[volume] : value) as Table;
  const years = Object.keys(table || {});
  const [year, setYear] = useState(years.find(y => y === String(new Date().getFullYear())) || years[0]);
  const rows = table?.[year];
  if (!Array.isArray(rows)) return <p className={styles.muted}>Таблица этого формата пока редактируется только разработчиком.</p>;
  function set(i: number, j: number, v: number | null) {
    const next = clone(value) as Record<string, unknown>;
    const target = (nested ? next[volume] : next) as Table;
    target[year][i][j] = v;
    onChange(next);
  }
  return <div className={site.tableWrap}>
    <div className={site.matrixPick}>
      {nested && <label className={styles.field}><span className={styles.fieldLabel}>Объём двигателя</span>
        <select className={styles.select} value={volume} onChange={e => setVolume(e.target.value)}>
          {outer.map(k => <option key={k} value={k}>{volumes[k] || k}</option>)}</select></label>}
      <div className={styles.field}><span className={styles.fieldLabel}>Год ввоза</span>
        <div className={styles.chips}>{years.map(y => <button key={y} type="button" className={styles.chip} aria-pressed={y === year} onClick={() => setYear(y)}>{y}</button>)}</div></div>
    </div>
    <table className={site.grid}>
      <thead><tr><th scope="col">Мощность</th><th scope="col">До 3 лет</th><th scope="col">Старше 3 лет</th></tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{power(name, i)}</th>
        {row.map((v, j) => <td key={j}><Num value={v} label={power(name, i) + (j ? ', старше 3 лет' : ', до 3 лет')} onChange={n => set(i, j, n)}/></td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function Tariffs({resource, versions, login}: {resource: Resource; versions: Version[]; login: string}) {
  const [patch, setPatch] = useState<Patch>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{text: string; error?: boolean} | null>(null);
  const fields = resource.fields;
  const current = (key: string) => Object.hasOwn(patch, key) ? patch[key] ?? fields[key].value : resource.changes[key] ?? fields[key].value;
  const custom = (key: string) => Object.hasOwn(patch, key) ? patch[key] !== null : Object.hasOwn(resource.changes, key);
  const dirty = Object.keys(patch);
  const known = new Set(groups.flatMap(g => g.keys));
  const extra = useMemo(() => Object.keys(fields).filter(k => !known.has(k)), [fields]); // eslint-disable-line react-hooks/exhaustive-deps
  const sections = extra.length ? [...groups, {title: 'Другие параметры', note: '', keys: extra}] : groups;
  const notice = (text: string, error = false) => { setToast({text, error}); setTimeout(() => setToast(null), 4000); };

  async function save() {
    if (busy || !dirty.length) return;
    const invalid = dirty.find(k => patch[k] === '' || (fields[k].kind === 'matrix' && JSON.stringify(patch[k]).includes('null')));
    if (invalid) return notice('Заполните значение: «' + (labels[invalid] || fields[invalid].label) + '».', true);
    setBusy(true);
    try {
      const names = dirty.map(k => labels[k] || fields[k].label).join(', ');
      await api('/api/office/action/', {path: resource.path, expected: resource.current_id, changes: patch, author: login,
        title: ('Тарифы: ' + names).slice(0, 180)});
      location.reload();
    } catch (e) {
      notice(e instanceof Error ? e.message : 'Не удалось сохранить.', true);
      setBusy(false);
    }
  }
  async function restore(v: Version) {
    if (!window.confirm('Вернуть тарифы к версии «' + v.title + '»? Цены в каталоге пересчитаются.')) return;
    try {
      await api('/api/office/action/', {path: resource.path, expected: resource.current_id, restore: v.id, author: login,
        title: ('Восстановление: ' + v.title).slice(0, 180)});
      location.reload();
    } catch (e) { notice(e instanceof Error ? e.message : 'Не удалось восстановить.', true); }
  }

  function field(key: string) {
    const slot: Slot | undefined = fields[key];
    if (!slot) return null;
    const value = current(key);
    const label = labels[key] || slot.label;
    const change = (v: unknown) => setPatch(p => ({...p, [key]: v}));
    const reset = custom(key) && <button type="button" className={site.reset} onClick={() => change(null)}>Вернуть значение из кода</button>;
    if (slot.kind === 'tiers' || slot.kind === 'matrix') return <div key={key} className={site.block + (Object.hasOwn(patch, key) ? ' ' + site.changed : '')}>
      <div className={site.blockHead}><h3>{label}</h3>{reset}</div>
      {hints[key] && <p className={site.hint}>{hints[key]}</p>}
      {slot.kind === 'tiers' ? <Tiers name={key} value={value as Rows} base={slot.value as Rows} onChange={change}/>
        : <Matrix name={key} value={value as Record<string, unknown>} onChange={change}/>}
    </div>;
    return <label key={key} className={styles.field + ' ' + site.single + (Object.hasOwn(patch, key) ? ' ' + site.changed : '')}>
      <span className={styles.fieldLabel}>{label}</span>
      <Num value={value === '' ? null : value as number | null} label={label} placeholder={String(slot.value)} onChange={n => change(n ?? '')}/>
      {hints[key] && <span className={site.hint}>{hints[key]}</span>}
      {reset}
    </label>;
  }

  return <div className={styles.page}>
    <div className={styles.head}><div><h1>Тарифы</h1>
      <p>По этим правилам калькулятор на сайте и каталог считают предварительную цену во Владивостоке. После сохранения цены автомобилей пересчитываются сразу.</p></div></div>
    {sections.map(g => {
      const singles = g.keys.filter(k => fields[k] && !['tiers', 'matrix'].includes(fields[k].kind));
      const blocks = g.keys.filter(k => fields[k] && ['tiers', 'matrix'].includes(fields[k].kind));
      if (!singles.length && !blocks.length) return null;
      return <section key={g.title} className={styles.card + ' ' + site.tariffCard}>
        <h2>{g.title}</h2>{g.note && <p className={site.cardNote}>{g.note}</p>}
        {singles.length > 0 && <div className={site.singles}>{singles.map(field)}</div>}
        {blocks.map(field)}
      </section>;
    })}
    <section className={styles.card + ' ' + site.tariffCard}>
      <h2>История изменений</h2>
      <ul className={site.history}>{versions.map(v => <li key={v.id}>
        <div><b>{v.title}</b><small>{v.author} · {stamp(v.at)}</small></div>
        {v.id === resource.current_id ? <span className={styles.pill + ' ' + styles.pillPlain}>Сейчас на сайте</span>
          : <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} onClick={() => restore(v)}>Восстановить</button>}
      </li>)}</ul>
    </section>
    {dirty.length > 0 && <div className={site.savebar} role="region" aria-label="Несохранённые изменения">
      <span>Изменено: {dirty.length}</span>
      <button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm} disabled={busy} onClick={() => setPatch({})}>Отменить</button>
      <button type="button" className={styles.btn + ' ' + styles.btnSm} disabled={busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить и пересчитать цены'}</button>
    </div>}
    {toast && <div className={styles.toast + (toast.error ? ' ' + styles.toastErr : '')} role={toast.error ? 'alert' : 'status'}>{toast.text}</div>}
  </div>;
}
