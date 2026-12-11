import Head from 'next/head';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import styles from './Panel.module.css';

const paths: Record<string, string> = {
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  users: '<path d="M8.5 13a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20v-1.2c0-2.3 2.7-4 6-4s6 1.7 6 4V20M15.4 6a3.4 3.4 0 0 1 0 6.5M17 15c2.5.5 4.5 1.8 4.5 4V20"/>',
  car: '<path d="M4 10l1.6-4.1A2.2 2.2 0 0 1 7.7 4.5h8.6a2.2 2.2 0 0 1 2.1 1.4L20 10M4 10h16l1 3v4H3v-4l1-3ZM5 17v2.5M19 17v2.5M6 13.5h2M16 13.5h2"/>',
  import: '<path d="M12 3v11m-4-4 4 4 4-4M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/>',
  sliders: '<path d="M3 7h10m5 0h3M3 17h3m5 0h10M18 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"/>',
  history: '<path d="M3.5 10a8.5 8.5 0 1 1 .7 6M3 5.5v5h5M12 7.5v5l3.5 2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  kanban: '<rect x="3" y="3" width="5" height="14" rx="1.5"/><rect x="10" y="3" width="5" height="9" rx="1.5"/><rect x="17" y="3" width="4" height="18" rx="1.5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a7 7 0 0 1 14 0v1"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  desktop: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  tablet: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M11 18h2"/>',
  mobile: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a6 6 0 0 0 6-6c0-4.4-4.5-8.6-10-8.6Z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
};
export function Icon({name}: {name: string}) {
  return <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{__html: paths[name] || ''}}/>;
}

export interface Section {key: string; label: string; short?: string; icon: string; href: string; badge?: number}

/** The panel frame: dark top bar with sections, account menu, page container. Matches the Taximania panel layout. */
export function PanelShell({title, sections, active, login, csrf, wide, children}: {
  title: string; sections: Section[]; active: string; login: string; csrf: string; wide?: boolean; children: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menu]);
  useEffect(() => {
    const nav = navRef.current, current = nav?.querySelector<HTMLElement>('[aria-current=page]');
    if (nav && current && nav.scrollWidth > nav.clientWidth) current.scrollIntoView({block: 'nearest', inline: 'center'});
  }, [active]);
  return <div className={styles.panel}>
    <Head>
      <title>{title + ' · Макс Групп'}</title>
      <meta name="robots" content="noindex, nofollow, noarchive"/>
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
      <link rel="icon" href="/assets/img/brand/favicon.ico"/>
      <link rel="stylesheet" href="/assets/css/main.css"/>
    </Head>
    <header className={styles.top}>
      <a className={styles.logo} href="?" aria-label="Макс Групп — панель управления">
        <img src="/assets/img/brand/logo.svg" alt="Макс Групп" width="142" height="38"/>
        <span>Панель<br/>управления</span>
      </a>
      <nav ref={navRef} className={styles.nav} aria-label="Разделы">
        {sections.map(s => <a key={s.key} href={s.href} aria-current={s.key === active ? 'page' : undefined} title={s.label}>
          <Icon name={s.icon}/><span data-short={s.short}>{s.label}</span>{s.badge ? <b className={styles.badge}>{s.badge > 99 ? '99+' : s.badge}</b> : null}
        </a>)}
      </nav>
      <div className={styles.topEnd} ref={menuRef}>
        <a className={styles.siteLink} href="/" target="_blank" rel="noreferrer">Открыть сайт</a>
        <button type="button" className={styles.userBtn} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}
          title={login}>{login.slice(0, 1) || '?'}</button>
        {menu && <div className={styles.menu} role="menu">
          <p>Вы вошли как<b>{login}</b></p>
          <a role="menuitem" href="/" target="_blank" rel="noreferrer"><Icon name="external"/>Открыть сайт</a>
          <form action="/api/office/sign-out/" method="post">
            <input type="hidden" name="csrfmiddlewaretoken" value={csrf}/>
            <button role="menuitem" type="submit"><Icon name="logout"/>Выйти</button>
          </form>
        </div>}
      </div>
    </header>
    <main className={styles.page + (wide ? ' ' + styles.pageWide : '')}>{children}</main>
  </div>;
}
