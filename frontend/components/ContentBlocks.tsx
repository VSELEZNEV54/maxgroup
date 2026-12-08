import { createElement } from 'react';
import type { ContentBlock, Picture } from '../lib/content';
import { CatalogLanding } from './CatalogLanding';
import { CatalogCard, CatalogPagination } from './Catalog';
import { markupElement, reactAttributes } from './markup';
import { VisitorOffers } from './VisitorOffers';
import { VehicleDetail } from './VehicleDetail';

function CmsImage({ image, lazy = false }: { image: Picture; lazy?: boolean }) {
  return <img src={image.url} alt={image.alt} width={image.width} height={image.height}
    loading={lazy ? 'lazy' : undefined} />;
}

export function ContentBlocks({ blocks }: { blocks: ContentBlock[] }) {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'markup':
        return markupElement(block, index);
      case 'visitorOffers':
        return <VisitorOffers key={index} settings={block.settings} />;
      case 'literal':
        return block.text;
      case 'group':
        return createElement(block.tag, { ...reactAttributes(block.attrs), key: index }, <ContentBlocks blocks={block.blocks} />);
      case 'categoryLanding':
        return <CatalogLanding key={index} data={block}/>;
      case 'listingCard':
        return <CatalogCard key={index} card={block} />;
      case 'pagination':
        return <CatalogPagination key={index} pages={block.pages} />;
      case 'main':
        return <main key={index} {...reactAttributes(block.attrs)}><ContentBlocks blocks={block.blocks} /></main>;
      case 'heading':
        return <section key={index} className="section section--sm"><div className="container">
          <h1>{block.title}</h1>
        </div></section>;
      case 'text':
        return <section key={index} className="section"><div className="container">
          <h2>{block.heading}</h2>
          <div className="prose" dangerouslySetInnerHTML={{ __html: block.richText }} />
          {block.image && <CmsImage image={block.image} lazy />}
        </div></section>;
      case 'link':
        return <div key={index} className="container"><a className="btn btn--dark" href={block.url}>{block.label}</a></div>;
      case 'video':
        return <section key={index} className="section"><figure className="container">
          <video controls playsInline preload="none" aria-label={block.title} poster={block.poster?.url}>
            <source src={block.url} />
          </video>
          <figcaption>{block.title}</figcaption>
        </figure></section>;
      case 'vehicle':
        return <VehicleDetail key={index} car={block} />;
    }
  });
}
