import type { GetServerSideProps, PageConfig } from 'next';
import { SitePage } from '../../components/SitePage';
import { loadPage } from '../../lib/cms';
import type { PageProps } from '../../lib/content';
import { newHomeStyleClass, readHomeStyle } from '../../lib/home-style';

export const config: PageConfig = { runtime: 'nodejs', unstable_runtimeJS: false };

export const getServerSideProps: GetServerSideProps<PageProps> = async (context) => {
  const result = await loadPage(context, '/');
  context.res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (!('props' in result)) return result;
  const props = await result.props;
  if ('content' in props && context.res.statusCode === 200) {
    context.res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const { bodyAttrs, head } = props.content;
    const classes = (bodyAttrs.class ?? '').split(/\s+/).filter(name => name && name !== newHomeStyleClass);
    if (readHomeStyle(context.query.style) === 'new') classes.push(newHomeStyleClass);
    bodyAttrs.class = classes.join(' ');
    bodyAttrs['data-home-style-view'] = '';
    props.content.head = head.filter(node => !(node.tag === 'link' && node.attrs.rel === 'preload' && node.attrs.as === 'font'));
  }
  return { props };
};

export default SitePage;
