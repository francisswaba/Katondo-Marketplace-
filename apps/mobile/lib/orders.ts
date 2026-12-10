/** Shared words and formatting for carts and orders. */

export type CartItem = { listingId: string; title: string; priceMinor: number; currency: string; quantity: number; available: number; problem: string | null; productType: string; imageUrl: string | null };
export type CartSeller = { sellerId: string; sellerName: string; delivery: { id: string; area: string; feeMinor: number; minDays: number; maxDays: number } | null; items: CartItem[] };
export type Cart = { currency: string; platformDelivery?: { feeMinor: number } | null; sellers: CartSeller[] };

export type OrderSummary = {
  id: string; reference: string; status: string; title: string; quantity: number; totalMinor: number; itemsTotalMinor: number; deliveryFeeMinor: number;
  currency: string; fulfilment: 'collection' | 'seller_delivery' | 'platform_delivery'; paymentMethod: string; sellerId: string; sellerName: string; buyerName: string | null;
  createdAt: string; completedAt: string | null; cancelledAt: string | null; buyerEmail?: string;
  paymentStatus?: 'not_applicable' | 'unpaid' | 'paid' | 'refunded' | 'partly_refunded'; paymentDueAt?: string | null; checkoutId?: string | null; refundedMinor?: number;
};

export const statusLabels: Record<string, string> = {
  awaiting_payment: 'Waiting for your payment',
  pending: 'Waiting for the seller',
  confirmed: 'Confirmed',
  ready_for_collection: 'Ready to collect',
  dispatched: 'On its way',
  paid: 'Paid',
  completed: 'Complete',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export const sellerStatusLabels: Record<string, string> = { ...statusLabels, pending: 'New: confirm it' };

export const openStatuses = ['awaiting_payment', 'pending', 'confirmed', 'ready_for_collection', 'dispatched', 'paid'];

export function money(minor: number, currency = 'ZMW') {
  return new Intl.NumberFormat('en-ZM', { style: 'currency', currency }).format(minor / 100);
}

export function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function dateTime(iso: string) {
  return new Date(iso).toLocaleString('en-ZM', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function fulfilmentLabel(value: string) {
  return value === 'seller_delivery' ? 'Seller delivers' : value === 'platform_delivery' ? 'Katondo delivery' : 'You collect';
}

export const minorFromText = (text: string) => Math.round(Number(text.replace(/[^\d.]/g, '') || 0) * 100);

export function timeLabel(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('en-ZM', { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString('en-ZM', { day: 'numeric', month: 'short' });
}
