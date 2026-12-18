import {useEffect, useRef, useState, type FormEvent} from 'react';
import styles from './Panel.module.css';
import site from './Site.module.css';
import {Icon} from './PanelShell';
import {PageSettings} from './PageSettings';
import {api, pickImage, stamp, uploadPhoto} from './client';
import type {PageDetail} from '../../server/office-pages';
import type {Slot} from '../../server/revisions';

/*
 * Visual page editor in the manner of the Taximania panel: the whole page, a block toolbar on hover,
 * text and photos selected by click. Editor saves go to the page draft.
 * «Опубликовать» turns the draft into a revision that the site renders.
 * The preview runs without page scripts (sandbox); the panel attaches all listeners from outside.
 */
type Changes = Record<string, unknown>;
type Blocks = {order: string[]; hidden: string[]; deleted: string[]};
type Device = 'desktop' | 'tablet' | 'mobile';
type Photo = {src: string; width?: number; height?: number};
type SelectedText = {node: HTMLElement; key: string; initial: string};
const devices: [Device, string][] = [['desktop', 'Компьютер'], ['tablet', 'Планшет'], ['mobile', 'Телефон']];
const kinds = ['text', 'image', 'background', 'button'] as const;
const LOCKED = '[data-office-locked],form,[data-car],[data-price],[data-calc],[data-calc-mini],[data-server-catalog],[data-model-offers],[data-quiz]';

const frameIcons: Record<string, string> = {
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>', down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a6 6 0 0 0 6-6c0-4.4-4.5-8.6-10-8.6Z"/>',
};
const svg = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${frameIcons[name]}</svg>`;

const frameCss = `
html[data-office-edit] { scroll-behavior: auto !important; }
[data-office-edit] [data-reveal], [data-office-edit] [data-hero-in], [data-office-edit] [data-split] .w { opacity: 1 !important; transform: none !important; transition: none !important; }
[data-office-edit] :is(.chat-launch, .chat, .dock, .cookie, .toast, .drawer, .float-cta, [data-contact-launcher]) { display: none !important; }
[data-office-edit] .header { position: absolute !important; }
[data-office-text] { cursor: text; }
[data-office-text]:hover, .office-editing { outline: 2px solid #23409e; outline-offset: 2px; }
.office-saved { box-shadow: 0 0 0 2px #17854a !important; }
[data-office-locked] { cursor: not-allowed; }
[data-office-deleted] { display: none !important; }
[data-office-hidden] { position: relative; opacity: .35; filter: grayscale(1); }
[data-office-hidden]::after { content: "Блок скрыт на сайте"; position: absolute; z-index: 30; top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 10px 18px; border-radius: 999px; background: #0a0c0f; color: #fff; font: 600 14px/1 "Inter Tight", system-ui, sans-serif; pointer-events: none; }
.office-outline { position: fixed; z-index: 2147483000; pointer-events: none; box-shadow: inset 0 0 0 2px rgba(35, 64, 158, .95); border-radius: 2px; }
.office-bar { position: fixed; z-index: 2147483001; display: flex; justify-content: space-between; align-items: center; gap: 8px; pointer-events: none; font: 500 13px/1 "Inter Tight", system-ui, sans-serif; }
.office-bar__name { pointer-events: auto; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 9px 14px; border-radius: 999px; background: #0a0c0f; color: #fff; }
.office-bar__tools { pointer-events: auto; display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #fff; box-shadow: 0 8px 24px -8px rgba(0, 0, 0, .35); }
.office-bar button, .office-img { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; background: none; color: #0a0c0f; cursor: pointer; }
.office-bar button:hover { background: #eef0f3; }
.office-bar button:disabled { opacity: .3; cursor: default; }
.office-bar button[hidden] { display: none; }
.office-bar button.is-danger:hover { background: #fbe9e9; color: #cf3232; }
.office-bar svg, .office-img svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.office-img { position: fixed; z-index: 2147483001; display: flex; gap: 8px; width: 168px; height: 40px; border-radius: 999px; background: #fff; box-shadow: 0 8px 24px -8px rgba(0, 0, 0, .45); font: 500 14px/1 "Inter Tight", system-ui, sans-serif; }
.office-img:hover { background: #23409e; color: #fff; }
.office-outline[hidden], .office-bar[hidden], .office-img[hidden] { display: none !important; }`;

function previewDocument(html: string, path: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (!doc.querySelector('main')) throw new Error('Missing page content');
  doc.querySelectorAll('script,iframe,object,embed,base,noscript,meta[http-equiv],link:not([rel~="stylesheet"]),[data-site-loader]').forEach(el => el.remove());
  for (const el of doc.querySelectorAll('*')) for (const attr of Array.from(el.attributes)) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
  const base = doc.createElement('base');
  base.href = new URL(path, location.origin).href;
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' https:; form-action 'none'; base-uri 'self'";
  doc.head.prepend(policy, base);
  doc.documentElement.classList.remove('no-js');
  doc.documentElement.classList.add('js', 'is-ready', 'reveal-off');
  doc.documentElement.setAttribute('data-office-edit', '');
  doc.querySelectorAll('[data-reveal], [data-split]').forEach(el => el.classList.add('is-in'));
  doc.querySelectorAll('a[href], area[href]').forEach(el => { el.setAttribute('href', '#'); for (const a of ['target', 'download', 'ping']) el.removeAttribute(a); });
  doc.querySelectorAll('input, textarea').forEach(el => el.setAttribute('readonly', ''));
  doc.querySelectorAll('[contenteditable], [autofocus]').forEach(el => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('autofocus');
  });
  doc.querySelectorAll('video,audio').forEach(el => { el.removeAttribute('autoplay'); el.setAttribute('preload', 'none'); });
  const style = doc.createElement('style');
  style.textContent = frameCss;
  doc.head.append(style);
  return '<!doctype html>' + doc.documentElement.outerHTML;
}

function effectiveBlocks(slot: Slot | undefined, value: unknown): Blocks {
  const keys = ((slot?.value as {key: string}[]) || []).map(b => b.key);
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Blocks>;
  const order = (v.order || []).filter(k => keys.includes(k));
  keys.forEach((key, i) => {
    if (order.includes(key)) return;
    const prev = keys.slice(0, i).reverse().find(k => order.includes(k));
    order.splice(prev ? order.indexOf(prev) + 1 : 0, 0, key);
  });
  return {order, hidden: (v.hidden || []).filter(k => keys.includes(k)), deleted: (v.deleted || []).filter(k => keys.includes(k))};
}

function applyValue(doc: Document, key: string, slot: Slot, value: unknown) {
  const current = value ?? slot.value;
  doc.querySelectorAll<HTMLElement>(`[data-office-${slot.kind}="${CSS.escape(key)}"]`).forEach(node => {
    if (slot.kind === 'text') setLead(node, String(current));
    else if (slot.kind === 'image') {
      const photo = current as Photo, img = node as HTMLImageElement;
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.setAttribute('src', photo.src);
      for (const a of ['width', 'height'] as const) if (photo[a]) img.setAttribute(a, String(photo[a]));
      if (img.parentElement?.tagName === 'PICTURE') img.parentElement.querySelectorAll('source').forEach(s => s.remove());
    } else if (value) node.style.setProperty('background', String(value), 'important');
    else node.style.removeProperty('background');
  });
}

/** Text of an element with inline children lives in its leading text node; the children stay. */
function setLead(node: HTMLElement, value: string) {
  if (!node.children.length) { node.textContent = value; return; }
  const lead = node.firstChild?.nodeType === Node.TEXT_NODE ? node.firstChild as Text : node.insertBefore(node.ownerDocument.createTextNode(''), node.firstChild);
  const old = lead.data;
  lead.data = old.slice(0, old.length - old.trimStart().length) + value + old.slice(old.trimEnd().length);
}

function arrangeDom(doc: Document, blocks: Blocks) {
  const main = doc.querySelector('main');
  if (!main) return;
  const children = Array.from(main.children);
  const nodes = children.filter(n => n.hasAttribute('data-office-block'));
  const byKey = new Map(nodes.map(n => [n.getAttribute('data-office-block')!, n]));
  const slots = nodes.map(n => children.indexOf(n));
  blocks.order.map(k => byKey.get(k)).filter(Boolean).forEach((node, i) => { if (i < slots.length) children[slots[i]] = node!; });
  main.append(...children);
  for (const node of nodes) {
    const key = node.getAttribute('data-office-block')!;
    node.toggleAttribute('data-office-hidden', blocks.hidden.includes(key));
    node.toggleAttribute('data-office-deleted', blocks.deleted.includes(key));
  }
}

const hex = (color: string) => {
  const m = color.match(/\d+/g);
  return m && m.length >= 3 ? '#' + m.slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('') : '#ffffff';
};

export function PageEditor({detail, login}: {detail: PageDetail; login: string}) {
  const {resource} = detail;
  const fields = resource.fields;
  const published = resource.changes;
  const [draft, setDraft] = useState<Changes>(detail.draft);
  const [device, setDevice] = useState<Device>('desktop');
  const [side, setSide] = useState(false);
  const [markup, setMarkup] = useState(''), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('');
  const [hint, setHint] = useState('Нажмите на текст, чтобы изменить его. Наведите или нажмите на блок, чтобы переставить, скрыть или удалить его.');
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{text: string; error?: boolean} | null>(null);
  const [textSaving, setTextSaving] = useState(false);
  const [textError, setTextError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const attachedDocument = useRef<Document | null>(null);
  const textDialog = useRef<HTMLDialogElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const selectedText = useRef<SelectedText | null>(null);
  const color = useRef<HTMLInputElement>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const valueOf = (d: Changes, key: string) => Object.hasOwn(d, key) ? d[key] : published[key];
  const blocks = effectiveBlocks(fields['@blocks'], valueOf(draft, '@blocks'));
  const labelOf = (key: string) => (fields['@blocks']?.value as {key: string; label: string}[] | undefined)?.find(b => b.key === key)?.label || key;
  const edits = Object.keys(draft).length;

  // Listeners inside the preview are attached once per load; they read the current state through this ref.
  const live = useRef({draft, blocks});
  live.current = {draft, blocks};

  useEffect(() => {
    setSide(matchMedia('(min-width: 1100px)').matches);
    const saved = localStorage.getItem('mg-editor-device') as Device | null;
    if (saved && devices.some(([d]) => d === saved)) setDevice(saved);
    document.body.style.overflow = 'hidden';
    hintTimer.current = setTimeout(() => setHint(''), 7000);
    return () => { document.body.style.overflow = ''; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setMarkup('');
    fetch(resource.path + '?_office_preview=1', {signal: controller.signal, cache: 'no-store', credentials: 'same-origin'}).then(async res => {
      if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) throw new Error('Preview unavailable');
      const html = await res.text();
      if (!controller.signal.aborted) setMarkup(previewDocument(html, resource.path));
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [resource.path, attempt]);

  useEffect(() => {
    if (!markup) return;
    // The document can be interactive before the preview's images have finished loading.
    let animationFrame = 0;
    function attach() {
      if (!connectPreview()) animationFrame = requestAnimationFrame(attach);
    }
    attach();
    return () => cancelAnimationFrame(animationFrame);
  }, [markup]);

  function say(text: string, ms = 4500) {
    clearTimeout(hintTimer.current);
    setHint(text);
    hintTimer.current = setTimeout(() => setHint(''), ms);
  }
  function notice(text: string, error = false) { setToast({text, error}); setTimeout(() => setToast(null), 4500); }

  async function save(patch: Changes, reportError = (message: string) => notice(message, true)) {
    setStatus('Сохраняю…');
    try {
      const result = await api<{draft: Changes}>('/api/office/pages/draft/', {path: resource.path, changes: patch});
      live.current.draft = result.draft;
      live.current.blocks = effectiveBlocks(fields['@blocks'], valueOf(result.draft, '@blocks'));
      setDraft(result.draft);
      setStatus('Сохранено в черновик');
      return true;
    } catch (e) {
      setStatus('Не сохранено');
      reportError(e instanceof Error ? e.message : 'Не удалось сохранить.');
      return false;
    }
  }

  async function changeBlocks(next: Blocks) {
    const code = effectiveBlocks(fields['@blocks'], null);
    const plain = !next.hidden.length && !next.deleted.length && next.order.join('|') === code.order.join('|');
    if (!await save({'@blocks': plain ? null : next})) return;
    const doc = frame.current?.contentDocument;
    if (doc) arrangeDom(doc, next);
  }
  function blockOp(op: string, key: string) {
    const b = live.current.blocks;
    const next: Blocks = {order: [...b.order], hidden: [...b.hidden], deleted: [...b.deleted]};
    if (op === 'up' || op === 'down') {
      const visible = b.order.filter(k => !b.deleted.includes(k));
      const other = visible[visible.indexOf(key) + (op === 'up' ? -1 : 1)];
      if (!other) return;
      const i = next.order.indexOf(key), j = next.order.indexOf(other);
      [next.order[i], next.order[j]] = [next.order[j], next.order[i]];
    } else if (op === 'hide') {
      next.hidden = b.hidden.includes(key) ? b.hidden.filter(k => k !== key) : [...b.hidden, key];
    } else if (op === 'delete') {
      if (!window.confirm('Удалить блок «' + labelOf(key) + '»? Его можно вернуть из списка удалённых блоков.')) return;
      next.deleted = [...b.deleted, key];
      next.hidden = b.hidden.filter(k => k !== key);
    } else if (op === 'restore') next.deleted = b.deleted.filter(k => k !== key);
    return changeBlocks(next);
  }
  function blockKeys(block: Element) {
    const keys: string[] = [];
    for (const node of [block, ...Array.from(block.querySelectorAll('*'))]) for (const kind of kinds) {
      const key = node.getAttribute('data-office-' + kind);
      if (key && fields[key]?.kind === kind) keys.push(key);
    }
    return keys;
  }
  async function resetBlock(block: Element) {
    const keys = blockKeys(block).filter(k => valueOf(live.current.draft, k) != null);
    if (!keys.length) return say('В этом блоке нет правок.');
    if (!window.confirm('Вернуть исходные тексты, фото и цвета этого блока?')) return;
    if (!await save(Object.fromEntries(keys.map(k => [k, null])))) return;
    const doc = frame.current?.contentDocument;
    if (doc) for (const k of keys) applyValue(doc, k, fields[k], null);
  }
  async function replaceImage(img: HTMLImageElement) {
    const key = img.getAttribute('data-office-image');
    if (!key || !fields[key]) return;
    const file = await pickImage();
    if (!file) return;
    setStatus('Загружаю фото…');
    try {
      const photo = await uploadPhoto(file);
      const value: Photo = {src: photo.url, width: photo.width, height: photo.height};
      if (await save({[key]: value})) applyValue(img.ownerDocument, key, fields[key], value);
    } catch (e) {
      setStatus('');
      notice(e instanceof Error ? e.message : 'Не удалось загрузить фото.', true);
    }
  }
  function pickColor(target: HTMLElement) {
    const key = target.getAttribute('data-office-background');
    const input = color.current;
    if (!key || !input) return;
    input.value = hex(getComputedStyle(target).backgroundColor);
    input.onchange = async () => {
      if (await save({[key]: input.value})) target.style.setProperty('background', input.value, 'important');
    };
    input.click();
  }

  function openText(node: HTMLElement) {
    const key = node.getAttribute('data-office-text');
    const dialog = textDialog.current, input = textInput.current;
    if (!key || fields[key]?.kind !== 'text' || !dialog || !input || dialog.open) return;
    const lead = node.firstChild?.nodeType === Node.TEXT_NODE ? node.firstChild.textContent : '';
    const initial = ((node.children.length ? lead : node.textContent) || '').trim();
    selectedText.current = {node, key, initial};
    node.classList.add('office-editing');
    input.value = initial;
    setTextError('');
    dialog.showModal();
    input.focus();
    input.select();
  }

  function clearTextSelection() {
    selectedText.current?.node.classList.remove('office-editing');
    selectedText.current = null;
  }

  async function saveText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selection = selectedText.current;
    const input = textInput.current;
    if (!selection || !input || textSaving) return;
    const {node, key, initial} = selection;
    const value = input.value.replace(/[ \t\r\n\f]+/g, ' ').trim();
    if (!value) { setTextError('Введите текст.'); return; }
    if (value === initial.replace(/[ \t\r\n\f]+/g, ' ')) { textDialog.current?.close(); return; }
    setTextError('');
    setTextSaving(true);
    const ok = await save({[key]: value}, setTextError);
    setTextSaving(false);
    if (!ok) return;
    applyValue(node.ownerDocument, key, fields[key], value);
    textDialog.current?.close();
    node.classList.add('office-saved');
    setTimeout(() => node.classList.remove('office-saved'), 900);
    notice('Текст сохранён в черновик');
  }

  function connectPreview() {
    const found = frame.current?.contentDocument;
    if (!found || found.readyState === 'loading' || !found.querySelector('main')) return false;
    if (attachedDocument.current === found) return true;
    attachedDocument.current = found;
    const doc: Document = found;
    for (const [key, value] of Object.entries(live.current.draft)) if (fields[key] && key !== '@blocks') applyValue(doc, key, fields[key], value);
    arrangeDom(doc, live.current.blocks);

    const outline = doc.createElement('div');
    outline.className = 'office-outline';
    const bar = doc.createElement('div');
    bar.className = 'office-bar';
    bar.innerHTML = `<span class="office-bar__name"></span><span class="office-bar__tools">
      <button type="button" data-act="up" title="Выше">${svg('up')}</button>
      <button type="button" data-act="down" title="Ниже">${svg('down')}</button>
      <button type="button" data-act="color" title="Цвет фона">${svg('palette')}</button>
      <button type="button" data-act="hide" title="Скрыть или показать">${svg('eye')}</button>
      <button type="button" data-act="reset" title="Вернуть исходные тексты и фото блока">${svg('undo')}</button>
      <button type="button" data-act="delete" title="Удалить блок" class="is-danger">${svg('trash')}</button></span>`;
    const imgButton = doc.createElement('button');
    imgButton.type = 'button';
    imgButton.className = 'office-img';
    imgButton.innerHTML = `${svg('image')}<span>Заменить фото</span>`;
    outline.hidden = bar.hidden = imgButton.hidden = true;
    doc.body.append(outline, bar, imgButton);

    let current: HTMLElement | null = null, photo: HTMLImageElement | null = null;
    const visible = () => Array.from(doc.querySelectorAll('main > [data-office-block]:not([data-office-deleted])'));
    const background = (block: HTMLElement) => block.matches('[data-office-background]') ? block : block.querySelector<HTMLElement>('[data-office-background]');
    function place() {
      if (!current?.isConnected || current.hasAttribute('data-office-deleted')) { outline.hidden = bar.hidden = true; return; }
      const r = current.getBoundingClientRect();
      outline.hidden = bar.hidden = false;
      Object.assign(outline.style, {top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px'});
      const top = Math.min(Math.max(r.top, 8) + 8, r.bottom - 44);
      Object.assign(bar.style, {top: top + 'px', left: r.left + 12 + 'px', width: Math.max(r.width - 24, 220) + 'px'});
      const key = current.getAttribute('data-office-block')!;
      const hidden = current.hasAttribute('data-office-hidden');
      bar.querySelector('.office-bar__name')!.textContent = labelOf(key) + (hidden ? ' · скрыт' : '');
      bar.querySelector('[data-act="hide"]')!.innerHTML = svg(hidden ? 'eyeoff' : 'eye');
      (bar.querySelector('[data-act="color"]') as HTMLButtonElement).hidden = !background(current);
      const list = visible();
      (bar.querySelector('[data-act="up"]') as HTMLButtonElement).disabled = list[0] === current;
      (bar.querySelector('[data-act="down"]') as HTMLButtonElement).disabled = list.at(-1) === current;
    }
    function placePhoto() {
      if (!photo?.isConnected) { imgButton.hidden = true; return; }
      const r = photo.getBoundingClientRect();
      if (r.width < 80 || r.height < 60) { imgButton.hidden = true; return; }
      imgButton.hidden = false;
      Object.assign(imgButton.style, {top: r.top + r.height / 2 - 20 + 'px', left: r.left + r.width / 2 - 84 + 'px'});
    }
    doc.addEventListener('mouseover', event => {
      const target = event.target as Element;
      if (target.closest('.office-bar, .office-img')) return;
      const block = target.closest<HTMLElement>('main > [data-office-block]');
      if (block && block !== current) { current = block; place(); }
      if (!target.closest('[data-office-text]')) {
        const img = target.closest<HTMLImageElement>('img[data-office-image]')
          || target.closest('picture, figure, [class*="media"], [class*="photo"], [class*="image"]')?.querySelector<HTMLImageElement>('img[data-office-image]') || null;
        if (img !== photo) { photo = img; placePhoto(); }
      }
    });
    doc.addEventListener('scroll', () => { place(); placePhoto(); }, {passive: true, capture: true});
    doc.defaultView?.addEventListener('resize', () => { place(); placePhoto(); });

    bar.addEventListener('click', event => {
      const act = (event.target as Element).closest('[data-act]')?.getAttribute('data-act');
      if (!act || !current) return;
      event.preventDefault();
      const block = current, key = block.getAttribute('data-office-block')!;
      if (act === 'reset') return resetBlock(block);
      if (act === 'color') { const target = background(block); if (target) pickColor(target); return; }
      blockOp(act, key)?.then(() => { if (act === 'delete') current = null; place(); block.scrollIntoView({block: 'nearest'}); });
    });

    const block = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    for (const type of ['submit', 'auxclick', 'dragstart']) doc.addEventListener(type, block, true);
    doc.addEventListener('click', event => {
      const target = event.target as Element;
      if (target.closest('.office-bar')) return;
      event.preventDefault();
      if (target.closest('.office-img')) { if (photo) replaceImage(photo); return; }
      const unit = target.closest<HTMLElement>('[data-office-text]');
      if (unit && !target.closest(LOCKED)) return openText(unit);
      if (target.closest(LOCKED)) say('Данные об автомобилях, цены и формы меняются в своих разделах.');
      else if (!target.closest('img[data-office-image]')) say('У этого элемента нет текста для правки. Действия с блоком — на панели над ним.', 3500);
    }, true);
    return true;
  }

  function scrollTo(key: string) {
    frame.current?.contentDocument?.querySelector(`main > [data-office-block="${CSS.escape(key)}"]`)?.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  async function publish() {
    if (busy || !edits) return;
    setBusy(true);
    try {
      await api('/api/office/pages/publish/', {path: resource.path});
      location.reload();
    } catch (e) { notice(e instanceof Error ? e.message : 'Не удалось опубликовать.', true); setBusy(false); }
  }
  async function discard() {
    if (!window.confirm('Отменить неопубликованные правки? Страница вернётся к виду, который сейчас на сайте.')) return;
    try {
      await api('/api/office/pages/discard/', {path: resource.path});
      setDraft({});
      live.current.draft = {};
      setAttempt(a => a + 1);
      notice('Правки отменены');
    } catch (e) { notice(e instanceof Error ? e.message : 'Не удалось отменить правки.', true); }
  }
  async function resetPage() {
    const keys = Object.keys({...published, ...draft}).filter(k => valueOf(draft, k) != null);
    if (!keys.length) return say('На странице нет правок: она совпадает с исходной.');
    if (!window.confirm('Вернуть исходную страницу? Порядок блоков, скрытые блоки, тексты, фото и цвета вернутся к шаблону сайта. Настройки поиска останутся.')) return;
    if (await save(Object.fromEntries(keys.map(k => [k, null])))) setAttempt(a => a + 1);
  }
  async function restore(id: string, title: string) {
    if (!window.confirm('Вернуть страницу к версии «' + title + '»? Это сразу изменит сайт.')) return;
    try {
      await api('/api/office/action/', {path: resource.path, expected: resource.current_id, restore: id, author: login, title: ('Восстановление: ' + title).slice(0, 180)});
      location.reload();
    } catch (e) { notice(e instanceof Error ? e.message : 'Не удалось восстановить версию.', true); }
  }

  const shown = blocks.order.filter(k => !blocks.deleted.includes(k));
  const counts = {text: 0, image: 0, other: 0};
  for (const key of Object.keys(draft)) {
    const kind = fields[key]?.kind;
    if (kind === 'text') counts.text++; else if (kind === 'image') counts.image++; else counts.other++;
  }
  const title = detail.resource.title;

  return <div className={site.editor}>
    <div className={site.ebar}>
      <div className={site.epath}><a href="?tab=editor"><Icon name="back"/>Страницы</a><span>/ {title}</span></div>
      <div className={site.devices} role="group" aria-label="Размер экрана">
        {devices.map(([d, label]) => <button key={d} type="button" title={label} aria-label={label} aria-pressed={device === d}
          onClick={() => { setDevice(d); localStorage.setItem('mg-editor-device', d); }}><Icon name={d}/></button>)}
      </div>
      <div className={site.eend}>
        <span className={site.status + (edits ? ' ' + site.statusDraft : '')} role="status">{status || (edits ? 'Есть неопубликованные правки' : 'Опубликовано')}</span>
        <button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm} aria-pressed={side} onClick={() => setSide(s => !s)}><Icon name="layers"/><span className={site.hideSm}>Блоки</span></button>
        <button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm + ' ' + site.hideSm} title="Настройки страницы" onClick={() => setSettings(true)}><Icon name="gear"/><span className={site.hideMd}>Настройки</span></button>
        <a className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm + ' ' + site.hideSm} title="Открыть на сайте" href={resource.path} target="_blank" rel="noreferrer"><Icon name="external"/><span className={site.hideMd}>На сайте</span></a>
        <button type="button" className={styles.btn + ' ' + styles.btnSm} disabled={!edits || busy} onClick={publish}>{busy ? 'Публикую…' : 'Опубликовать'}</button>
      </div>
    </div>
    <div className={site.stage}>
      {side && <aside className={site.side} aria-label="Блоки страницы">
        <h3>Блоки страницы</h3>
        <ul className={site.blist}>{shown.map((key, i) => {
          const hidden = blocks.hidden.includes(key);
          return <li key={key} className={hidden ? site.off : undefined}>
            <b title={labelOf(key)} onClick={() => scrollTo(key)}>{labelOf(key)}</b>
            <button type="button" aria-label="Выше" disabled={i === 0} onClick={() => blockOp('up', key)}><Icon name="up"/></button>
            <button type="button" aria-label="Ниже" disabled={i === shown.length - 1} onClick={() => blockOp('down', key)}><Icon name="down"/></button>
            <button type="button" aria-label={hidden ? 'Показать' : 'Скрыть'} onClick={() => blockOp('hide', key)}><Icon name={hidden ? 'eyeoff' : 'eye'}/></button>
            <button type="button" aria-label="Удалить" onClick={() => blockOp('delete', key)}><Icon name="trash"/></button>
          </li>;
        })}</ul>
        {blocks.deleted.length > 0 && <><h3>Удалённые блоки</h3>
          <ul className={site.blist}>{blocks.deleted.map(key => <li key={key} className={site.off}><b title={labelOf(key)}>{labelOf(key)}</b>
            <button type="button" aria-label="Вернуть" onClick={() => blockOp('restore', key)}><Icon name="undo"/></button></li>)}</ul></>}
        <h3>Черновик</h3>
        <p>{edits ? `Неопубликованных правок: текстов ${counts.text}, фото ${counts.image}, блоков и цветов ${counts.other}.` : 'Неопубликованных правок нет.'} Правки сохраняются сразу, на сайте они появятся после публикации.</p>
        <div className={site.sideActions}>
          <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} onClick={resetPage}><Icon name="undo"/>Вернуть исходную страницу</button>
          {edits > 0 && <button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm} onClick={discard}>Отменить неопубликованные правки</button>}
        </div>
        <h3>История публикаций</h3>
        <ul className={site.versions}>{detail.versions.map(v => <li key={v.id}>
          <div><b>{v.title}</b><small>{v.author} · {stamp(v.at)}</small></div>
          {v.id === resource.current_id ? <small>сейчас на сайте</small> : <button type="button" onClick={() => restore(v.id, v.title)}>Вернуть</button>}
        </li>)}</ul>
      </aside>}
      <div className={site.frameWrap} data-device={device}>
        {failed ? <div className={site.frameMessage} role="alert">Страница не загрузилась. <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} onClick={() => setAttempt(a => a + 1)}>Повторить</button></div>
          : !markup ? <p className={site.frameMessage} role="status">Загружаю страницу…</p>
          : <iframe ref={frame} key={attempt} title="Страница в редакторе" sandbox="allow-same-origin" srcDoc={markup}/>}
      </div>
      {hint && <div className={site.hintBar} role="status">{hint}</div>}
    </div>
    <dialog ref={textDialog} className={site.textDialog} aria-labelledby="office-text-title" onClose={clearTextSelection}
      onCancel={event => { if (textSaving) event.preventDefault(); }}>
      <form onSubmit={saveText}>
        <h2 id="office-text-title">Редактирование текста</h2>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Текст на странице</span>
          <textarea ref={textInput} className={styles.textarea} rows={4} maxLength={6000} readOnly={textSaving} aria-invalid={Boolean(textError)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}/>
        </label>
        {textError && <p className={site.textError} role="alert">{textError}</p>}
        <div className={site.textActions}>
          <button type="button" className={styles.btn + ' ' + styles.btnLight} disabled={textSaving} onClick={() => textDialog.current?.close()}>Отмена</button>
          <button type="submit" className={styles.btn} disabled={textSaving}>{textSaving ? 'Сохраняю…' : 'Сохранить в черновик'}</button>
        </div>
      </form>
    </dialog>
    <input ref={color} className={site.colorInput} type="color" tabIndex={-1} aria-hidden="true"/>
    {settings && <PageSettings path={resource.path} onClose={() => setSettings(false)} onSaved={() => notice('Настройки сохранены и опубликованы.')}/>}
    {toast && <div className={styles.toast + (toast.error ? ' ' + styles.toastErr : '')} role={toast.error ? 'alert' : 'status'}>{toast.text}</div>}
  </div>;
}
