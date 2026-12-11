/* ---------- A/B experiments ----------
 *
 * Experiments are defined here, in code, and run by staff in /admin → Experiments.
 * Code decides what each variant looks like; staff decide when it runs, for how many
 * people and for how long. An experiment can only be started once the website or app
 * actually reads it (`wired: true`), so nobody can "run" a test that shows everyone
 * the same screen and measures noise.
 *
 * Assignment is a pure function of (experiment id, visitor key), so the website, the
 * app and the API all agree on who sees what without storing an assignment anywhere.
 */

export type ExperimentSurface = 'web' | 'app';

export type ExperimentMetric =
  | 'listing_viewed' | 'category_clicked' | 'searched'
  | 'added_to_cart' | 'checkout_started' | 'order_placed'
  | 'listing_published';

export const experimentMetrics: Array<{ id: ExperimentMetric; label: string; side: 'buyer' | 'seller'; wired: boolean }> = [
  { id: 'listing_viewed', label: 'Opened an item', side: 'buyer', wired: true },
  { id: 'category_clicked', label: 'Tapped a category', side: 'buyer', wired: true },
  { id: 'searched', label: 'Searched', side: 'buyer', wired: true },
  { id: 'added_to_cart', label: 'Added to cart', side: 'buyer', wired: true },
  { id: 'checkout_started', label: 'Started checkout', side: 'buyer', wired: true },
  { id: 'order_placed', label: 'Placed an order', side: 'buyer', wired: true },
  { id: 'listing_published', label: 'Seller published a listing', side: 'seller', wired: false },
];

export type ExperimentTemplate = {
  key: string;
  name: string;
  principle: string;
  hypothesis: string;
  variants: Array<{ key: string; name: string; description: string }>;
  primaryMetric: ExperimentMetric;
  guardrailMetrics: ExperimentMetric[];
  surfaces: ExperimentSurface[];
  /** True once the website/app shows each variant. Only wired experiments can start. */
  wired: boolean;
};

/** The five most-used types for the "focused" category menu (Hick's law test). */
export const focusedTypeIds = ['electronics', 'fashion', 'vehicles', 'home', 'food'] as const;

export const experimentTemplates: ExperimentTemplate[] = [
  {
    key: 'home_category_choices',
    name: 'Fewer category choices on the home page',
    principle: 'Hick’s law: more choices take longer to decide between.',
    hypothesis: 'Showing five main categories and “More” gets more people into a category than showing all ten.',
    variants: [
      { key: 'control', name: 'All categories', description: 'Every product type in the home page rail (today’s design).' },
      { key: 'focused', name: 'Five and More', description: 'Electronics, clothing, vehicles, home and food, then a “More” chip that opens Browse.' },
    ],
    primaryMetric: 'category_clicked',
    guardrailMetrics: ['searched', 'listing_viewed', 'order_placed'],
    surfaces: ['web', 'app'],
    wired: true,
  },
  {
    key: 'add_to_cart_feedback',
    name: 'Tactile “Added to cart” feedback',
    principle: 'Cross-modal perception: touch and motion cues make an action feel solid.',
    hypothesis: 'A short vibration and an animated tick after “Add to cart” make more people go on to checkout.',
    variants: [
      { key: 'control', name: 'Plain message', description: 'Text “Added to your cart.” (today’s design).' },
      { key: 'tactile', name: 'Vibration and tick', description: 'A 15 ms vibration where the device supports it and an animated tick beside the message.' },
    ],
    primaryMetric: 'checkout_started',
    guardrailMetrics: ['order_placed'],
    surfaces: ['web', 'app'],
    wired: true,
  },
  {
    key: 'checkout_wait_messages',
    name: 'Step messages while an order is placed',
    principle: 'Occupied time feels shorter than empty time.',
    hypothesis: 'Showing what is happening (checking stock, reserving, telling the seller) while the order is placed means fewer people give up.',
    variants: [
      { key: 'control', name: 'Single message', description: '“Placing your order…” (today’s design).' },
      { key: 'steps', name: 'Step by step', description: 'Rotates “Checking stock…”, “Reserving your items…”, “Telling the seller…” every 0.9 s.' },
    ],
    primaryMetric: 'order_placed',
    guardrailMetrics: [],
    surfaces: ['web', 'app'],
    wired: true,
  },
  {
    key: 'home_fresh_listings',
    name: '“Just listed” tags on new items',
    principle: 'Habituation: people stop noticing a page that never changes.',
    hypothesis: 'Tagging items listed in the last 24 hours makes returning visitors open more items.',
    variants: [
      { key: 'control', name: 'No tag', description: 'Today’s design.' },
      { key: 'tagged', name: 'Just listed tag', description: 'A small “Just listed” tag on cards under 24 hours old.' },
    ],
    primaryMetric: 'listing_viewed',
    guardrailMetrics: ['added_to_cart'],
    surfaces: ['web', 'app'],
    wired: false,
  },
  {
    key: 'listing_trust_cues',
    name: 'Trust cues on listing cards',
    principle: 'Quality cues: people judge safety from small signals.',
    hypothesis: 'A “Verified seller” mark on cards raises add-to-cart.',
    variants: [
      { key: 'control', name: 'No mark', description: 'Today’s design.' },
      { key: 'verified', name: 'Verified seller mark', description: 'A small verified mark on cards from verified sellers.' },
    ],
    primaryMetric: 'added_to_cart',
    guardrailMetrics: ['order_placed'],
    surfaces: ['web', 'app'],
    wired: false,
  },
  {
    key: 'delivery_fee_upfront',
    name: 'Delivery fee shown on the item page',
    principle: 'Predictive processing: surprises late in a flow feel like a broken promise.',
    hypothesis: 'Showing the K80 Katondo delivery fee on the item page lowers checkout drop-off.',
    variants: [
      { key: 'control', name: 'Fee at checkout', description: 'Today’s design.' },
      { key: 'upfront', name: 'Fee on item page', description: '“Katondo delivery K80” under the price.' },
    ],
    primaryMetric: 'order_placed',
    guardrailMetrics: ['added_to_cart'],
    surfaces: ['web', 'app'],
    wired: false,
  },
  {
    key: 'seller_photo_retake',
    name: 'Ask sellers to retake poor photos',
    principle: 'Quality cues: buyers judge an item by its photo.',
    hypothesis: 'Showing the photo check’s warnings (“Retake this photo?”) does not slow sellers down from publishing.',
    variants: [
      { key: 'control', name: 'No warning', description: 'Today’s design.' },
      { key: 'prompt', name: 'Retake prompt', description: 'Shows the photo quality warning after upload.' },
    ],
    primaryMetric: 'listing_published',
    guardrailMetrics: [],
    surfaces: ['web', 'app'],
    wired: false,
  },
];

export function experimentTemplate(key: string) {
  return experimentTemplates.find((template) => template.key === key) ?? null;
}

/** What /api/experiments hands the website and app for each running experiment. */
export type RunningExperiment = {
  id: string;
  key: string;
  trafficPercent: number;
  variants: Array<{ key: string; weight: number }>;
};

/** 32-bit FNV-1a with a final avalanche, the same on every JavaScript engine. */
export function experimentHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13; hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x100000000;
}

/**
 * Which variant a visitor sees, or null when they are outside the experiment's traffic
 * (they then see the normal design and are not counted). Traffic and variant use two
 * separate hashes, so raising the traffic share never moves anyone between variants.
 */
export function assignVariant(experiment: Pick<RunningExperiment, 'id' | 'trafficPercent' | 'variants'>, visitorKey: string): string | null {
  if (!visitorKey || !experiment.variants.length) return null;
  if (experimentHash(`${experiment.id}:traffic:${visitorKey}`) * 100 >= experiment.trafficPercent) return null;
  const total = experiment.variants.reduce((sum, variant) => sum + Math.max(0, variant.weight), 0);
  if (total <= 0) return null;
  let point = experimentHash(`${experiment.id}:variant:${visitorKey}`) * total;
  for (const variant of experiment.variants) {
    point -= Math.max(0, variant.weight);
    if (point < 0) return variant.key;
  }
  return experiment.variants[experiment.variants.length - 1].key;
}

export const visitorKeyPattern = /^[A-Za-z0-9]{16,64}$/;
