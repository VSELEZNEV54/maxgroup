import {useEffect,useRef,useState} from 'react';
import styles from './OfficeEditor.module.css';
import type {Dashboard} from '../server/dashboard';
import type {Resource,Slot} from '../server/revisions';

type Patch=Record<string,unknown>;
function Tiers({value,onChange}:{value:(number|null)[][];onChange:(v:unknown)=>void}){
  const update=(i:number,j:number,v:number|null)=>onChange(value.map((row,k)=>k===i?row.map((n,c)=>c===j?v:n):row));
  return <div>{value.map((row,i)=><div className="tier" key={i}>{row.map((v,j)=><label key={j}>{j===0?'До включительно':row.length===2?'Значение':j===1?'Ставка':'Минимум'}
    <input type="number" min="0" step="any" placeholder={j===0?'Без предела':''} value={v??''} onChange={e=>update(i,j,e.target.value===''?null:Number(e.target.value))}/></label>)}
    <button type="button" aria-label={'Убрать диапазон '+(i+1)} disabled={value.length===1} onClick={()=>onChange(value.filter((_,k)=>k!==i))}>Убрать</button></div>)}
    <button type="button" onClick={()=>{const rows=value.map(r=>[...r]);rows.splice(value.at(-1)?.[0]===null?rows.length-1:rows.length,0,value[0].map(()=>0));onChange(rows);}}>Добавить диапазон</button></div>;
}
const viewports = {
  desktop: { label: 'Компьютер', width: 1440, height: 900 },
  mobile: { label: 'Телефон', width: 390, height: 844 },
} as const;
type Device = keyof typeof viewports;
const editable = '[data-office-text],[data-office-button],[data-office-background]';
const kinds = ['text', 'button', 'background'] as const;

function keysAt(element: Element, resource: Resource) {
  const keys: string[] = [];
  for (const kind of kinds) {
    const key = element.getAttribute('data-office-' + kind);
    if (key && resource.fields[key]?.kind === kind) keys.push(key);
  }
  return keys;
}

function fieldNode(doc: Document, key: string, slot: Slot) {
  return doc.querySelector<HTMLElement>('[data-office-' + slot.kind + '="' + CSS.escape(key) + '"]');
}

function applyChange(doc: Document, key: string, slot: Slot, value: unknown) {
  const node = fieldNode(doc, key, slot);
  if (!node) return;
  if (slot.kind === 'text') node.textContent = String(value ?? slot.value);
  else if (value) node.style.setProperty('background', String(value), 'important');
  else node.style.removeProperty('background');
}

function previewDocument(html: string, path: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (!doc.querySelector('main')) throw new Error('Missing page content');
  doc.querySelectorAll('script,iframe,object,embed,base,noscript,meta[http-equiv],link:not([rel~="stylesheet"]),[data-site-loader]').forEach(el => el.remove());
  for (const el of doc.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
    }
  }
  const base = doc.createElement('base');
  base.href = new URL(path, location.origin).href;
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' https:; form-action 'none'; base-uri 'self'";
  doc.head.prepend(policy, base);
  doc.documentElement.classList.remove('no-js');
  doc.documentElement.classList.add('js', 'is-ready', 'reveal-off');
  doc.querySelectorAll('[data-reveal], [data-split]').forEach(el => el.classList.add('is-in'));
  doc.querySelectorAll('a[href], area[href]').forEach(el => {
    el.setAttribute('href', '#');
    for (const attr of ['target', 'download', 'ping']) el.removeAttribute(attr);
  });
  doc.querySelectorAll('input, select, textarea, button, a[href], summary, [tabindex]').forEach(el => el.setAttribute('tabindex', '-1'));
  doc.querySelectorAll('input, textarea').forEach(el => el.setAttribute('readonly', ''));
  doc.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  doc.querySelectorAll('video,audio').forEach(el => {
    el.removeAttribute('autoplay');
    el.removeAttribute('controls');
    el.setAttribute('preload', 'none');
  });
  const style = doc.createElement('style');
  style.textContent = `
    html { scroll-behavior: auto !important; }
    :is([data-office-text],[data-office-button]):hover, [data-office-selected] {
      outline: 3px solid #1065ff !important; outline-offset: -2px; cursor: pointer;
    }
    [data-office-locked] { cursor: not-allowed; }
    [data-reveal], [data-hero-in], [data-split] .w {
      opacity: 1 !important; transform: none !important; transition: none !important;
    }`;
  doc.head.append(style);
  return '<!doctype html>' + doc.documentElement.outerHTML;
}

type PreviewProps = {
  r: Resource; patch: Patch; selected: string; select: (key: string) => void;
  device: Device; expanded: boolean; expand: () => void; setDevice: (device: Device) => void;
  fullscreenAvailable: boolean; choose: (keys: string[]) => void;
};

function Preview({r, patch, selected, select, device, expanded, expand, setDevice, fullscreenAvailable, choose}: PreviewProps) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [markup, setMarkup] = useState(''), [error, setError] = useState(false), [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(0), [hint, setHint] = useState('');
  const view = viewports[device];
  const scale = Math.min(1, available / view.width);
  const click = useRef({select, choose, r});
  click.current = {select, choose, r};

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setAvailable(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setMarkup('');
    fetch(r.path + '?_office_preview=1', {signal: controller.signal, cache: 'no-store'}).then(async res => {
      if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) throw new Error('Preview unavailable');
      const html = await res.text();
      if (!controller.signal.aborted) setMarkup(previewDocument(html, r.path));
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [r.path, attempt]);

  useEffect(() => {
    const doc = iframe.current?.contentDocument;
    if (!doc || !ready) return;
    for (const [key, value] of Object.entries(patch)) {
      if (r.fields[key]) applyChange(doc, key, r.fields[key], value);
    }
  }, [patch, r, ready]);

  useEffect(() => {
    const doc = iframe.current?.contentDocument;
    if (!doc || !ready) return;
    doc.querySelectorAll('[data-office-selected]').forEach(el => el.removeAttribute('data-office-selected'));
    const slot = r.fields[selected];
    if (!slot) return;
    const node = fieldNode(doc, selected, slot);
    if (!node) {
      setHint('Элемент доступен в списке свойств. В этой версии страницы он скрыт.');
      return;
    }
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) {
      setHint('Элемент скрыт на этом экране. Его значение можно изменить в свойствах.');
      return;
    }
    setHint('');
    node.setAttribute('data-office-selected', '');
    const win = doc.defaultView;
    if (win && (box.bottom < 0 || box.top >= win.innerHeight)) {
      win.scrollBy({top: box.top - win.innerHeight / 4, behavior: 'instant'});
    }
  }, [selected, r, ready, device]);

  useEffect(() => {
    const doc = iframe.current?.contentDocument;
    const video = doc?.querySelector<HTMLVideoElement>('main video[data-src]');
    const wrap = video?.parentElement;
    if (!video || !wrap || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const source = device === 'mobile' && video.dataset.srcMobile || video.dataset.src;
    if (!source || new URL(source, location.origin).origin !== location.origin) return;
    const playing = () => wrap.classList.add('is-playing');
    const showPoster = () => wrap.classList.remove('is-playing');
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) { video.pause(); return; }
      video.muted = true;
      if (video.getAttribute('src') !== source) video.setAttribute('src', source);
      video.play().catch(showPoster);
    }, {threshold: .15});
    video.addEventListener('playing', playing);
    video.addEventListener('error', showPoster);
    observer.observe(wrap);
    return () => {
      observer.disconnect();
      video.removeEventListener('playing', playing);
      video.removeEventListener('error', showPoster);
      video.pause();
      showPoster();
    };
  }, [ready, device]);

  function loaded() {
    const doc = iframe.current?.contentDocument;
    if (!doc?.querySelector('main')) return;
    const block = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    for (const type of ['submit', 'auxclick', 'dragstart', 'contextmenu']) doc.addEventListener(type, block, true);
    doc.addEventListener('keydown', event => {
      if (['Enter', ' '].includes(event.key) && (event.target as Element).closest('form,a,button,summary')) block(event);
    }, true);
    doc.addEventListener('click', event => {
      block(event);
      const target = event.target as Element;
      if (target.closest('[data-office-locked],form,[data-car],[data-price],.car-card,.offer-card,[data-calc],[data-server-catalog]')) {
        click.current.select('');
        click.current.choose([]);
        setHint('Этот блок заполняется автоматически. Его данные защищены от редактирования.');
        return;
      }
      const node = target.closest(editable);
      const keys = node ? keysAt(node, click.current.r) : [];
      if (!keys.length) {
        click.current.select('');
        click.current.choose([]);
        setHint('У этого элемента нет редактируемых свойств.');
        return;
      }
      const section = node?.parentElement?.closest('[data-office-background]');
      if (section) keys.push(...keysAt(section, click.current.r));
      setHint('');
      click.current.choose(keys);
      click.current.select(keys[0]);
    }, true);
    setReady(value => value + 1);
  }

  return <div className={styles.preview}>
    <div className={styles.toolbar}>
      <div className={styles.devices} role="group" aria-label="Размер предпросмотра">
        {(Object.keys(viewports) as Device[]).map(mode => <button key={mode} type="button" aria-pressed={device === mode} onClick={() => setDevice(mode)}>{viewports[mode].label}</button>)}
      </div>
      {fullscreenAvailable && <button type="button" aria-pressed={expanded} onClick={expand}>{expanded ? 'Свернуть' : 'Развернуть'}</button>}
    </div>
    <div className={styles.surface}>
      <div className={styles.stage} ref={stage}>
        {error ? <div className={styles.message} role="alert">Предпросмотр не загрузился. <button type="button" onClick={() => setAttempt(a => a + 1)}>Повторить</button></div> :
          !markup || !scale ? <p className={styles.message} role="status">Загружается страница…</p> :
          <div className={styles.window} style={{width: view.width * scale, height: view.height * scale}}>
            <iframe ref={iframe} className={styles.canvas} title="Предпросмотр страницы" sandbox="allow-same-origin" srcDoc={markup} onLoad={loaded}
              style={{width: view.width, height: view.height, transform: 'scale(' + scale + ')'}}/>
          </div>}
      </div>
    </div>
    <p className={styles.hint} role="status">{hint || 'Нажмите на текст, кнопку или фон раздела, чтобы изменить его свойства.'}</p>
  </div>;
}

const labels: Record<string, string> = {text:'Текст', background:'Фон раздела', button:'Цвет кнопки', code:'Из кода', editor:'Редактор', restore:'Восстановление'};

export function OfficeEditor({data}: {data: Dashboard}) {
  const r = data.resource;
  const visual = !!r && !r.path.startsWith('@');
  const [patch, setPatch] = useState<Patch>({});
  const [key, setKey] = useState(''), [related, setRelated] = useState<string[]>([]);
  const [modal, setModal] = useState<string | null>(null);
  const [author, setAuthor] = useState(''), [title, setTitle] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [matrix, setMatrix] = useState(''), [matrixError, setMatrixError] = useState(false);
  const [device, setDevice] = useState<Device>('desktop');
  const [expanded, setExpanded] = useState(false), [fullscreenAvailable, setFullscreenAvailable] = useState(false);
  const workspace = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const keys = Object.keys(r?.fields || {});
  const chosen = key || (!visual ? keys[0] : '');
  const slot = r?.fields[chosen];
  const value = Object.hasOwn(patch, chosen) ? patch[chosen] ?? slot?.value : r?.changes[chosen] ?? slot?.value;
  const dirty = Object.keys(patch).length > 0;
  useEffect(() => {
    if (matchMedia('(max-width: 780px)').matches) setDevice('mobile');
    setFullscreenAvailable(document.fullscreenEnabled);
    const changed = () => setExpanded(document.fullscreenElement === workspace.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => { if (slot?.kind === 'matrix') setMatrix(JSON.stringify(value, null, 2)); }, [chosen, value, slot?.kind]);

  function select(key: string) {
    setKey(key);
    setError('');
    setMatrixError(false);
  }
  function change(value: unknown) {
    setPatch(prev => ({...prev, [chosen]: value}));
    setError('');
  }
  function showDialog(action: string) {
    setError('');
    setTitle('');
    setModal(action);
  }
  async function expand() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await workspace.current?.requestFullscreen();
    } catch { setError('Браузер не смог развернуть редактор.'); }
  }
  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!r || busy) return;
    setBusy(true);
    setError('');
    const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || '';
    try {
      const res = await fetch('/api/office/action/', {method:'POST', headers:{'Content-Type':'application/json', 'X-CSRFToken':decodeURIComponent(csrf)},
        body:JSON.stringify({path:r.path, expected:r.current_id, author, title, ...(modal === 'save' ? {changes:patch} : {restore:modal})})});
      const response = await res.json();
      if (!res.ok) throw new Error(response.error || 'Не удалось сохранить изменения.');
      location.reload();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Нет связи с сервером');
      setBusy(false);
    }
  }
  if (!r) return <p>В этом разделе пока нет опубликованных данных.</p>;
  return <>
    {visual && <label>Страница<select value={r.path} onChange={e => {
      if (!dirty || window.confirm('Покинуть страницу и потерять несохранённые изменения?')) location.assign('?tab=editor&path=' + encodeURIComponent(e.target.value));
    }}>{data.options.map(o => <option key={o.path} value={o.path}>{o.title} · {o.path}</option>)}</select></label>}
    <div ref={workspace} className={visual ? styles.workspace : undefined}>
      {visual && <Preview r={r} patch={patch} selected={chosen} select={select} choose={setRelated} device={device} expanded={expanded} setDevice={setDevice} expand={expand} fullscreenAvailable={fullscreenAvailable}/>}
      <section className={'panel ' + styles.inspector} aria-label={visual ? 'Свойства элемента' : 'Расчётное правило'}>
        {visual && <h2 className={styles.inspectorTitle}>Свойства</h2>}
        <label>{visual ? 'Элемент страницы' : 'Расчётное правило'}<select value={chosen} onChange={e => {select(e.target.value); setRelated([]);}}>
          {visual && <option value="">Выберите элемент</option>}
          {keys.map(k => <option key={k} value={k}>{labels[r.fields[k].kind] ? labels[r.fields[k].kind] + ' · ' : ''}{r.fields[k].label}</option>)}</select></label>
        {related.length > 1 && <div className={styles.property} role="group" aria-label="Свойства выбранного элемента">{related.map(k => <button type="button" key={k} aria-pressed={chosen === k} onClick={() => select(k)}>{labels[r.fields[k].kind]}</button>)}</div>}
        {slot && <><h3>{slot.label}</h3>
          {slot.kind === 'text' ? <textarea aria-label="Текст" rows={5} value={String(value ?? '')} onChange={e => change(e.target.value)}/> :
            slot.kind === 'button' || slot.kind === 'background' ? <input aria-label={labels[slot.kind]} type="color" value={String(value || '#ffffff')} onChange={e => change(e.target.value)}/> :
            slot.kind === 'tiers' ? <Tiers value={value as (number|null)[][]} onChange={change}/> :
            slot.kind === 'matrix' ? <textarea aria-label="Коэффициенты по таблице" rows={12} value={matrix} onChange={e => {
              setMatrix(e.target.value);
              try { change(JSON.parse(e.target.value)); setMatrixError(false); }
              catch { setMatrixError(true); }
            }}/> :
            <input aria-label={slot.label} type="number" min="0" step="any" value={value == null ? '' : Number(value)} placeholder={slot.kind === 'rubles' ? 'По данным каталога' : ''} onChange={e => change(e.target.value === '' ? null : Number(e.target.value))}/>}
        </>}
        <div className="actions">
          <button type="button" className="primary" disabled={!dirty || matrixError} onClick={() => showDialog('save')}>Сохранить изменения</button>
          {chosen && <button type="button" onClick={() => { change(null); setMatrixError(false); }}>Вернуть значение из кода</button>}
        </div>
        {matrixError && <p role="alert">Проверьте формат таблицы.</p>}
      </section>
    </div>
    <h2>История изменений</h2>
    {data.versions.map(ver => <article key={ver.id}><div><strong>{ver.title}</strong>
      <small>{labels[ver.origin]} · {ver.author} · {ver.account} · {new Date(ver.at).toLocaleString('ru-RU', {timeZone:'Asia/Vladivostok'})} ВЛАТ</small></div>
      {ver.id === r.current_id ? <span>Текущая</span> : <button type="button" onClick={() => showDialog(ver.id)}>Восстановить</button>}</article>)}
    {error && !modal && <p role="alert">{error}</p>}
    <dialog ref={dialog} className={styles.dialog} aria-label="Запись в историю" onCancel={e => {e.preventDefault(); if (!busy) setModal(null);}}>
      {modal && <form onSubmit={publish}><h2>{modal === 'save' ? 'Сохранение изменений' : 'Восстановление версии'}</h2>
        <label>Название изменений<input autoFocus required maxLength={180} value={title} onChange={e => setTitle(e.target.value)}/></label>
        <label>Ответственный<input required maxLength={150} value={author} onChange={e => setAuthor(e.target.value)}/></label>
        {error && <p role="alert">{error}</p>}
        <div className="actions"><button className="primary" disabled={busy}>Подтвердить</button>
        <button type="button" disabled={busy} onClick={() => {setModal(null); setError('');}}>Отмена</button></div>
      </form>}
    </dialog>
  </>;
}
