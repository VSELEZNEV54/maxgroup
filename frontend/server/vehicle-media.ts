import type { ContentBlock, PageContent } from '../lib/content';

type Gallery = { photos: string[]; auctionSheet?: string };
type MediaItem = { url?: unknown; type?: string; label?: string };
const origin = 'https://carhubauto.ru';
const cache = new Map<number, { until: number; gallery: Promise<Gallery> }>();

function safePhoto(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.origin === origin && !url.username && !url.password) return url.href;
  } catch { /* Missing or invalid image URL. */ }
}

async function fetchGallery(id: number): Promise<Gallery> {
  try {
    const reply = await fetch(`${origin}/api/v2/cars/${id}`, {
      signal: AbortSignal.timeout(2000), redirect: 'error',
    });
    if (!reply.ok) return { photos: [] };
    const { data } = await reply.json();
    if (data?.id !== id) return { photos: [] };
    const images: MediaItem[] = Array.isArray(data.media?.listing_photos) ? data.media.listing_photos.slice(0, 60) : [];
    const sheet = images.find(item => item && (item.type === 'auction_sheet' || /аукционный лист/i.test(item.label ?? '')));
    const photos = [safePhoto(data.media?.main_photo), ...images.filter(item => item && item !== sheet).map(item => safePhoto(item.url))];
    return { photos: [...new Set(photos.filter((url): url is string => !!url))], auctionSheet: safePhoto(sheet?.url) };
  } catch {
    return { photos: [] };
  }
}

function galleryFor(id: number) {
  const cached = cache.get(id);
  if (cached && cached.until > Date.now()) return cached.gallery;
  cache.delete(id);
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  const entry = { until: Date.now() + 300_000, gallery: fetchGallery(id) };
  cache.set(id, entry);
  void entry.gallery.then(gallery => {
    if (!gallery.photos.length) entry.until = Date.now() + 30_000;
  });
  return entry.gallery;
}

export async function fillVehicleMedia(content: PageContent) {
  const blocks = (items: ContentBlock[]): ContentBlock[] => items.flatMap(item =>
    item.type === 'main' || item.type === 'group' ? blocks(item.blocks) : [item]);
  const vehicle = blocks(content.body).find(block => block.type === 'vehicle');
  if (vehicle?.type !== 'vehicle' || vehicle.archived || !vehicle.offerId || !Number.isSafeInteger(vehicle.offerId)) return;
  const gallery = await galleryFor(vehicle.offerId);
  if (gallery.photos.length) vehicle.photos = gallery.photos;
  if (gallery.auctionSheet && !vehicle.auctionSheet) vehicle.auctionSheet = gallery.auctionSheet;
}
