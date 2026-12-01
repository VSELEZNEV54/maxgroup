import Head from 'next/head';
import { useEffect, useRef, useState } from 'react';
import type { GetStaticProps } from 'next';
import { homeStyles, newHomeStyleClass, readHomeStyle, type HomeStyle } from '../../lib/home-style';
import styles from './comparison.module.css';

type ComparisonProps = { basePath: string };

export const getStaticProps: GetStaticProps<ComparisonProps> = () => ({
  props: { basePath: process.env.MAXGROUP_PAGES_BASE ?? '' },
});

function openDestination(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
  const href = link?.getAttribute('href');
  if (!link || !href || href.startsWith('#') || link.target || !['http:', 'https:'].includes(link.protocol)) return;
  link.target = '_blank';
  link.relList.add('noopener');
}

function applyStyle(frame: HTMLIFrameElement | null, style: HomeStyle) {
  const doc = frame?.contentDocument;
  const preview = frame?.contentWindow;
  if (!doc?.body?.hasAttribute('data-home-style-view') || !preview) return;

  doc.addEventListener('click', openDestination, true);
  const brandStyle = style === 'new';
  if (doc.body.classList.contains(newHomeStyleClass) === brandStyle) return;

  // После смены метрик текста удерживаем на экране тот же раздел.
  const top = doc.querySelector('header.header')?.clientHeight ?? 0;
  const section = Array.from(doc.querySelector('main')?.children ?? [])
    .find(element => element.getBoundingClientRect().bottom > top);
  const offset = section?.getBoundingClientRect().top;
  doc.body.classList.toggle(newHomeStyleClass, brandStyle);
  if (section && offset !== undefined) {
    preview.scrollBy({ top: section.getBoundingClientRect().top - offset, behavior: 'instant' });
  }
  preview.dispatchEvent(new Event('resize'));
}

export default function HomeStyleComparison({ basePath }: ComparisonProps) {
  const [style, setStyle] = useState<HomeStyle>('old');
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setStyle(readHomeStyle(new URLSearchParams(location.search).get('style')));
  }, []);
  useEffect(() => { applyStyle(frame.current, style); }, [style]);

  function choose(next: HomeStyle) {
    setStyle(next);
    const url = new URL(location.href);
    url.searchParams.set('style', next);
    history.replaceState(history.state, '', url);
  }

  return (
    <main className={styles.shell}>
      <Head>
        <title>Сравнение главной · Макс Групп</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <div className={styles.bar}>
        <div className={styles.intro}>
          <h1 className={styles.title}>Сравнение главной</h1>
          <p>Рекомендуем «Новый сайт». Inter Tight сохраняет меню и карточки компактными, а насыщенный синий выделяет ключевые кнопки.</p>
        </div>
        <fieldset className={styles.switcher}>
          <legend className={styles.visuallyHidden}>Оформление главной</legend>
          {(Object.keys(homeStyles) as HomeStyle[]).map(option => (
            <label className={styles.option} key={option}>
              <input className={styles.visuallyHidden} type="radio" name="home-style" value={option}
                checked={option === style} onChange={() => choose(option)} />
              <span>{homeStyles[option]}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <iframe className={styles.preview} ref={frame} src={basePath + '/sravnenie-stiley/glavnaya/'}
        title={'Главная Макс Групп · ' + homeStyles[style]} onLoad={event => applyStyle(event.currentTarget, style)} />
    </main>
  );
}
