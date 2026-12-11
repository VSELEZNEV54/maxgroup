import {useState} from 'react';
import styles from './Panel.module.css';
import site from './Site.module.css';
import {Icon} from './PanelShell';
import {PageSettings} from './PageSettings';
import {api} from './client';
import type {PageList, PageRow} from '../../server/office-pages';

const editUrl = (path: string) => '?tab=editor&path=' + encodeURIComponent(path);

export function SitePages({list}: {list: PageList}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(list.groups.map(g => [g, list.pages.filter(p => p.group === g).length <= 12])));
  const [settings, setSettings] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{text: string; error?: boolean} | null>(null);
  const q = query.trim().toLowerCase();
  const pages = list.pages.filter(p => !q || p.title.toLowerCase().includes(q) || p.path.includes(q));
  const notice = (text: string, error = false) => { setToast({text, error}); setTimeout(() => setToast(null), 4000); };

  async function publishAll() {
    if (busy || !window.confirm('Опубликовать правки на страницах: ' + list.drafts + '? Изменения сразу появятся на сайте.')) return;
    setBusy(true);
    try {
      const result = await api<{published: number; failed: string[]}>('/api/office/pages/publish/', {all: true});
      if (result.failed.length) notice('Не опубликованы: ' + result.failed.join(', ') + '. Откройте эти страницы в редакторе.', true);
      setTimeout(() => location.reload(), result.failed.length ? 3000 : 0);
    } catch (e) { notice(e instanceof Error ? e.message : 'Не удалось опубликовать.', true); setBusy(false); }
  }

  const row = (p: PageRow) => <div key={p.path} className={site.prow}>
    {p.image ? <img className={site.thumb} src={p.image} alt="" loading="lazy" onError={e => { e.currentTarget.style.visibility = 'hidden'; }}/> : <span className={site.thumb}/>}
    <div style={{minWidth: 0}}>
      <a className={site.ptitle} href={editUrl(p.path)}>{p.title}</a>
      <div className={site.pmeta}><span>{p.path}</span>
        {p.draft && <span className={styles.pill + ' ' + site.draftPill}>Есть неопубликованные правки</span>}
        {p.noindex && <span className={styles.pill + ' ' + styles.pillError}>Скрыта от поиска</span>}
        {p.hidden > 0 && <span className={styles.pill + ' ' + styles.pillPlain}>Скрыто блоков: {p.hidden}</span>}
      </div>
    </div>
    <div className={site.pactions}>
      <a className={site.act} href={editUrl(p.path)}><Icon name="pen"/>Редактировать</a>
      <button className={site.act} type="button" onClick={() => setSettings(p.path)}><Icon name="gear"/>Настройки</button>
      <a className={site.act} href={p.path} target="_blank" rel="noreferrer"><Icon name="external"/>Открыть</a>
    </div>
  </div>;

  return <div className={styles.page}>
    <div className={styles.head}>
      <div><h1>Страницы сайта</h1><p>{list.pages.length} страниц. Откройте страницу, чтобы менять тексты, фото и блоки, или задайте заголовок и описание для поиска в настройках.</p></div>
      <div className={styles.headActions}>
        {list.drafts > 0 && <button type="button" className={styles.btn} disabled={busy} onClick={publishAll}>Опубликовать правки ({list.drafts})</button>}
        <a className={styles.btn + ' ' + styles.btnLight} href="/" target="_blank" rel="noreferrer"><Icon name="external"/>Открыть сайт</a>
      </div>
    </div>
    <div className={styles.toolbar}>
      <label className={styles.search} style={{flex: 1, maxWidth: 440}}><span className={styles.srOnly}>Поиск страницы</span><Icon name="search"/>
        <input className={styles.input} type="search" placeholder="Название или адрес страницы" value={query} onChange={e => setQuery(e.target.value)}/></label>
    </div>
    <div className={site.plist}>
      {list.groups.map(g => {
        const items = pages.filter(p => p.group === g);
        if (!items.length) return null;
        const expanded = Boolean(q) || open[g];
        return <section key={g} aria-label={g}>
          <button type="button" className={site.pgroup} aria-expanded={expanded} onClick={() => setOpen(o => ({...o, [g]: !expanded}))}>
            {g} <small>· {items.length}</small><Icon name="down"/></button>
          {expanded && items.map(row)}
        </section>;
      })}
      {!pages.length && <div className={styles.empty}><b>Ничего не нашлось</b>Проверьте название или адрес страницы.</div>}
    </div>
    {settings && <PageSettings path={settings} onClose={() => setSettings(null)} onSaved={() => notice('Настройки сохранены и опубликованы.')}/>}
    {toast && <div className={styles.toast + (toast.error ? ' ' + styles.toastErr : '')} role={toast.error ? 'alert' : 'status'}>{toast.text}</div>}
  </div>;
}
