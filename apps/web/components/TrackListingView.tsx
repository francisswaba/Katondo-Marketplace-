'use client';

import { useEffect } from 'react';
import { track } from '../lib/analytics';
import { recordConversion } from '../lib/experiments';

/**
 * Records that a listing page was opened. Draws nothing.
 *
 * This is the numerator-less half of the most important marketplace measurement
 * there is: views against orders, per listing and per category. Without it a seller
 * whose item never sells cannot be told whether nobody is looking, or whether
 * plenty of people look and something about the price or the photos puts them off —
 * and those two problems have opposite fixes.
 */
export default function TrackListingView({ listingId, sellerId, categoryId, source }: {
  listingId: string;
  sellerId?: string | null;
  categoryId?: string | null;
  source?: string;
}) {
  useEffect(() => {
    track({
      name: 'listing.viewed',
      listingId,
      sellerId: sellerId ?? undefined,
      categoryId: categoryId ?? undefined,
      properties: { source: source ?? 'direct' },
    });
    recordConversion('listing_viewed');
  }, [listingId, sellerId, categoryId, source]);

  return null;
}
