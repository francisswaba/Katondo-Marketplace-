import type { CatalogueResponse, FeatureFlags, ListingResponse, ShopReviewsResponse, StorefrontResponse } from '@katondo/contracts';

export const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

/**
 * Catalogue data is cached for a minute and refreshed in the background, so pages
 * can be served straight from the CDN instead of waiting on the API every visit.
 * New listings appear within about a minute.
 */
export const catalogueRevalidateSeconds = 60;

async function getJson<T>(path: string, fresh = false): Promise<T | null> {
  try {
    const response = await fetch(`${apiUrl}${path}`, fresh
      ? { cache: 'no-store' }
      : { next: { revalidate: catalogueRevalidateSeconds } });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Searching happens in the API, not here, so it covers the whole catalogue rather
 * than whichever listings the first page happened to hold.
 *
 * A search is never served from the cache. Cached results would be fine to look at,
 * but the API counts each search as it answers it, and a cached answer is a search
 * that nobody ever hears about. Undercounting demand is exactly the problem this
 * was built to fix.
 */
export function getCatalogue(productType?: string, query?: string) {
  const parameters = new URLSearchParams();
  if (productType) parameters.set('type', productType);
  if (query) parameters.set('q', query);
  const suffix = parameters.size ? `?${parameters.toString()}` : '';
  return getJson<CatalogueResponse>(`/api/catalogue${suffix}`, Boolean(query));
}

export type Place = { id: string; province: string; district: string };

/** Zambia's districts, for the delivery picker at checkout. Changes very rarely. */
export async function getPlaces(): Promise<Place[]> {
  const result = await getJson<{ places: Place[] }>('/api/places');
  return result?.places ?? [];
}

export function getListing(listingId: string) {
  return getJson<ListingResponse>(`/api/listings/${encodeURIComponent(listingId)}`);
}

export function getStorefront(sellerId: string) {
  return getJson<StorefrontResponse>(`/api/shops/${encodeURIComponent(sellerId)}`);
}

export function getShopReviews(sellerId: string) {
  return getJson<ShopReviewsResponse>(`/api/shops/${encodeURIComponent(sellerId)}/reviews`);
}

/** Optional features (reviews, messaging) switched on in the API. Off if the API can't be reached. */
export async function getFeatures(): Promise<FeatureFlags> {
  return (await getJson<FeatureFlags>('/api/features')) ?? { reviews: false, messaging: false, support: false };
}
