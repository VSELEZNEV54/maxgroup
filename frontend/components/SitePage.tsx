import Head from 'next/head';
import type { PageProps } from '../lib/content';
import { ContentBlocks } from './ContentBlocks';
import { markupElement } from './markup';

export function SitePage(props: PageProps) {
  if ('errorStatus' in props) {
    const message = props.errorStatus >= 500 ? 'Сайт временно недоступен' : 'Запрос не выполнен';
    return <><Head><title>{message + ' | Макс Групп'}</title><meta name="robots" content="noindex" /></Head>
      <main className="container"><h1>{message}</h1><a href="/">На главную</a></main></>;
  }
  return <><Head>{props.content.head.map(markupElement)}</Head><ContentBlocks blocks={props.content.body} /></>;
}
