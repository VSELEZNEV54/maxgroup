export type Attributes = Record<string, string>;

export interface Markup {
  type: 'markup';
  tag: string;
  attrs: Attributes;
  html: string;
}

export interface Picture {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface ListingCard {
  type: 'listingCard';
  id: string;
  url: string;
  title: string;
  image: Picture | null;
  year: number | null;
  mileage: number | null;
  grade: string | number | null;
  price: string;
  priceLabel: string;
  filterPrice: string | null;
}

export interface Pagination {
  type: 'pagination';
  pages: { label: string; url: string | null; current: boolean }[];
}

export interface Vehicle {
  type: 'vehicle';
  title: string;
  archived: boolean;
  description: string;
  year: number | null;
  mileage: number | null;
  offerId: number | null;
  checkedAt: string | null;
  photos: string[];
  cover: Picture | null;
  fallbackPhoto: string | null;
  auctionSheet: string | null;
  engine: string;
  modelUrl: string;
  manager: { name: string; role: string; portrait: string | null; phone: string; phoneUrl: string; department: string } | null;
  price: string;
  amount: number | null;
  priceLabel: string;
  priceNote: string;
  partial: boolean;
  specs: { label: string; value: string }[];
  badges: { label: string; style: 'accent' | 'ok' | 'line' }[];
  breakdown: { key: string; name: string; rub: number | null; note?: string }[];
}

export interface VisitorOffersSettings {
  quizUrl: string;
  contactUrl: string;
  carPhoto: string;
  phone: { label: string; tel: string; department: string };
  manager: { name: string; photo: string };
  messengers: {
    id: 'max' | 'whatsapp' | 'telegram';
    name: string;
    url: string;
    glyph: string;
  }[];
}

export interface CategoryLink { label: string; url: string }
export interface CategoryLanding {
  type: 'categoryLanding';
  heading: string;
  name: string;
  crumbs: CategoryLink[];
  models: CategoryLink[];
  markets: CategoryLink[];
  cards: ListingCard[];
  previous: string | null;
  next: string | null;
}

export type ContentBlock =
  | Markup | ListingCard | Pagination | Vehicle | CategoryLanding
  | { type: 'visitorOffers'; settings: VisitorOffersSettings }
  | { type: 'literal'; text: string }
  | { type: 'group'; tag: string; attrs: Attributes; blocks: ContentBlock[] }
  | { type: 'main'; attrs: Attributes; blocks: ContentBlock[] }
  | { type: 'heading'; title: string }
  | { type: 'text'; heading: string; richText: string; image: Picture | null }
  | { type: 'link'; label: string; url: string }
  | { type: 'video'; title: string; url: string; poster: Picture | null };

export interface PageContent {
  version: 1;
  htmlAttrs: Attributes;
  bodyAttrs: Attributes;
  head: Markup[];
  body: ContentBlock[];
}

export type PageProps = { content: PageContent } | { errorStatus: number };
