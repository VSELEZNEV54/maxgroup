import type { CategoryLanding, CategoryLink } from '../lib/content';
import { CatalogCard } from './Catalog';
import styles from './CatalogLanding.module.css';

function Links({links}: {links: CategoryLink[]}) {
  return <ul className={styles.links}>{links.map(link =>
    <li key={link.url}><a href={link.url}>{link.label}</a></li>
  )}</ul>;
}

export function CatalogLanding({data}: {data: CategoryLanding}) {
  return <>
    <header className="page-head">
      <div className="container">
        <nav aria-label="Хлебные крошки"><ol className="crumbs">
          {data.crumbs.map(link => <li key={link.url}><a href={link.url}>{link.label}</a></li>)}
          <li aria-current="page">{data.name}</li>
        </ol></nav>
        <h1 className={styles.title}>{data.heading}</h1>
        {data.markets.length > 0 && <nav aria-label="Предложения по рынкам"><Links links={data.markets}/></nav>}
      </div>
    </header>
    <section className={'section section--sm ' + styles.section} aria-label="Предложения автомобилей"><div className="container">
      {data.cards.length > 0 ? <>
        <h2>Автомобили в каталоге</h2>
        <div className="grid grid--4 cars-grid">{data.cards.map(car => <CatalogCard key={car.url} card={car}/>)}</div>
        {(data.previous || data.next) && <nav className="btn-row" aria-label="Страницы каталога">
          {data.previous && <a rel="prev" className="btn btn--ghost" href={data.previous}>Предыдущая страница</a>}
          {data.next && <a rel="next" className="btn btn--ghost" href={data.next}>Следующая страница</a>}
        </nav>}
      </> : <div className={styles.empty}>
        <h2>Сейчас предложений нет</h2>
        <p>Подберём {data.name} на аукционах: менеджер уточнит бюджет и пожелания и пришлёт варианты.</p>
        <a className="btn btn--primary" href="/#podbor" data-modal="request" data-lead-tag="selection"
          data-modal-title={'Подберём ' + data.name + ' под ваш бюджет'}
          data-modal-subject={'Подбор автомобиля · ' + data.heading}>Получить подборку</a>
      </div>}
      {data.models.length > 0 && <section className={styles.models}>
        <h2>Модели {data.name}</h2>
        <Links links={data.models.slice(0,18)}/>
        {data.models.length > 18 && <details><summary>Остальные модели ({data.models.length - 18})</summary><Links links={data.models.slice(18)}/></details>}
      </section>}
    </div></section>
  </>;
}
