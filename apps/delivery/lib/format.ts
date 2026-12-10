export const money = (minor: number, currency = 'ZMW') => new Intl.NumberFormat('en-ZM', { style: 'currency', currency }).format(minor / 100);
export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-ZM', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lusaka' }) : '');
export const statusLabel: Record<string, string> = {
  unassigned: 'Waiting for a driver', assigned: 'Offered to a driver', accepted: 'Driver on the way to pick up', picked_up: 'Out for delivery',
  delivered: 'Delivered', failed: 'Couldn’t deliver', cancelled: 'Cancelled',
};
/** Kwacha typed by a person → minor units (ngwee). Returns null if it isn’t a usable amount. */
export const toMinor = (text: string) => {
  const value = Number(text.replace(/[,\s]/g, ''));
  return Number.isFinite(value) && value > 0 && value < 10_000_000 ? Math.round(value * 100) : null;
};
/** "5 min", "3 h", "2 d": how long ago, for list rows. */
export const ago = (iso: string | null | undefined) => {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`;
};
