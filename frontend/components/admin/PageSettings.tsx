import {useEffect, useState} from 'react';
import styles from './Panel.module.css';
import site from './Site.module.css';
import {Icon} from './PanelShell';
import {api, pickImage, uploadPhoto} from './client';

interface Seo {title: string; description: string; noindex: boolean; cover: string; url: string; site_indexable: boolean; defaults: {title: string; description: string; cover: string}}

function Count({value, min, max}: {value: string; min: number; max: number}) {
  const bad = value.length > max || (value.length > 0 && value.length < min);
  return <span className={site.count + (bad ? ' ' + site.countOver : '')}>{value.length} / {max}</span>;
}
function Reset({onClick}: {onClick: () => void}) {
  return <button type="button" className={site.resetLink} onClick={onClick}>Вернуть текст из шаблона</button>;
}
const cut = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value;

/** Search settings of a page: title, description, link cover and indexing. Saved as a Wagtail revision. */
export function PageSettings({path, onClose, onSaved}: {path: string; onClose: () => void; onSaved?: () => void}) {
  const [seo, setSeo] = useState<Seo | null>(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState(''), [description, setDescription] = useState(''), [noindex, setNoindex] = useState(false);
  const [cover, setCover] = useState<{preview: string; value?: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const url = '/api/office/pages/seo/?path=' + encodeURIComponent(path);

  useEffect(() => {
    api<Seo>(url).then(s => {
      setSeo(s);
      // Fields show what the page has now: its own value or the one from the site template.
      setTitle(s.title || s.defaults.title);
      setDescription(s.description || s.defaults.description);
      setNoindex(s.noindex);
      setCover({preview: s.cover || s.defaults.cover});
    }).catch(e => setError(e.message));
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload() {
    const file = await pickImage();
    if (!file) return;
    setBusy(true);
    try {
      const photo = await uploadPhoto(file, 1200);
      setCover({preview: photo.url, value: photo.hash});
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить обложку.'); }
    setBusy(false);
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      // A value equal to the template is not stored: the page keeps following the template.
      const own = (value: string, base: string) => value.trim() === base.trim() ? '' : value;
      await api(url, {title: own(title, seo!.defaults.title), description: own(description, seo!.defaults.description), noindex,
        ...(cover?.value !== undefined ? {cover: cover.value} : {})});
      onSaved?.();
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить.'); setBusy(false); }
  }

  const shownTitle = title.trim() || seo?.defaults.title || '';
  const shownDescription = description.trim() || seo?.defaults.description || '';
  return <>
    <div className={styles.drawerBg} onClick={onClose}/>
    <aside className={styles.drawer} role="dialog" aria-modal="true" aria-labelledby="seo-title">
      <div className={styles.drawerHead}>
        <div><h2 id="seo-title">Настройки страницы</h2><p>{path}</p></div>
        <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnIcon} aria-label="Закрыть" onClick={onClose}><Icon name="x"/></button>
      </div>
      <div className={styles.drawerBody}>
        {error && <div className={styles.noteBox + ' ' + styles.noteErr} role="alert">{error}</div>}
        {!seo ? !error && <div className={styles.loading}>Загружаю настройки…</div> : <>
          <section className={styles.card}>
            <h2>Поисковая выдача</h2>
            <div style={{display: 'grid', gap: 16}}>
              <label className={styles.field}><span className={styles.fieldLabel}>Title — заголовок во вкладке и в поиске <Count value={shownTitle} min={10} max={70}/></span>
                <input className={styles.input} value={title} placeholder={seo.defaults.title} maxLength={255} onChange={e => setTitle(e.target.value)}/>
                {title.trim() !== seo.defaults.title && <Reset onClick={() => setTitle(seo.defaults.title)}/>}</label>
              <label className={styles.field}><span className={styles.fieldLabel}>Description — описание в поиске <Count value={shownDescription} min={50} max={165}/></span>
                <textarea className={styles.textarea} rows={3} value={description} placeholder={seo.defaults.description} maxLength={600} onChange={e => setDescription(e.target.value)}/>
                {description.trim() !== seo.defaults.description && <Reset onClick={() => setDescription(seo.defaults.description)}/>}</label>
              <span className={site.hint}>В полях то, что сейчас стоит на странице. Эти же тексты уходят в карточку ссылки в мессенджерах. Title — до 70 символов, description — 120–160.</span>
              <div className={styles.field}><span className={styles.fieldLabel}>Так страница может выглядеть в поиске</span>
                <div className={site.snippet}>
                  <div className={site.snippetUrl}>maxgroupvl.ru › {path.split('/').filter(Boolean).join(' › ')}</div>
                  <div className={site.snippetTitle}>{cut(shownTitle, 70)}</div>
                  <div className={site.snippetDesc}>{cut(shownDescription, 165)}</div>
                </div></div>
            </div>
          </section>
          <section className={styles.card}>
            <h2>Обложка для соцсетей и мессенджеров</h2>
            <div className={site.cover}>
              {cover?.preview ? <img src={cover.preview} alt="Обложка страницы"/> : <span className={site.coverEmpty}/>}
              <div style={{display: 'grid', gap: 8}}>
                <span className={site.hint}>Показывается при отправке ссылки в Telegram, WhatsApp и ВКонтакте. Лучший размер — 1200 × 630.</span>
                <div className={site.coverActions}>
                  <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} disabled={busy} onClick={upload}><Icon name="upload"/>Загрузить</button>
                  <button type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnSm} disabled={busy}
                    onClick={() => setCover({preview: seo.defaults.cover, value: ''})}>Вернуть из шаблона</button>
                </div>
              </div>
            </div>
          </section>
          <section className={styles.card}>
            <h2>Индексация</h2>
            <label className={site.check}><input type="checkbox" checked={noindex} onChange={e => setNoindex(e.target.checked)}/>
              <span>Скрыть страницу от поисковиков<small>Добавит noindex и уберёт адрес из sitemap.xml. Сама страница останется доступна по ссылке.</small></span></label>
            {!seo.site_indexable && <div className={styles.noteBox} style={{marginTop: 12}}>Это тестовая копия сайта: здесь весь сайт закрыт от поиска. На рабочем сервере страница откроется для поиска, если галочка не стоит.</div>}
          </section>
        </>}
      </div>
      <div className={styles.drawerFoot}>
        <button type="button" className={styles.btn} disabled={!seo || busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить и опубликовать'}</button>
        <a className={styles.btn + ' ' + styles.btnLight} href={'?tab=editor&path=' + encodeURIComponent(path)}><Icon name="pen"/>Редактировать блоки</a>
      </div>
    </aside>
  </>;
}
