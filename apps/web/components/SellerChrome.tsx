'use client';

import BrandMark from './BrandMark';
import ThemeToggle from './ThemeToggle';
import AuthControl from './AuthControl';
import { useSellerOverview } from '../lib/sellerOverview';

export type SellerNavKey = 'today' | 'orders' | 'listings' | 'delivery' | 'payouts' | 'add' | 'account';

const paths: Record<string, string> = {
  today: 'M4 11 12 4l8 7v9h-5v-6H9v6H4Z',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6',
  listings: 'M4 5h7v7H4ZM13 5h7v7h-7ZM4 14h7v6H4ZM13 14h7v6h-7Z',
  add: 'M12 5v14M5 12h14',
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
};
const Icon = ({ name }: { name: string }) => <svg aria-hidden="true" viewBox="0 0 24 24"><path d={paths[name]} /></svg>;

function Count({ value }: { value: number }) {
  if (!value) return null;
  return <span className="seller-count" aria-label={`${value} to confirm`}>{value > 99 ? '99+' : value}</span>;
}

/**
 * Selling mode on the website: a dark green bar that says "Seller centre" and which account is selling,
 * so nobody mistakes it for the shop front. "Switch to buying" is always there.
 */
export function SellerHeader({ active, payments = false, support = false }: { active: SellerNavKey; payments?: boolean; support?: boolean }) {
  const { overview } = useSellerOverview();
  const toConfirm = overview?.counts.toConfirm ?? 0;
  const items: Array<{ key: SellerNavKey; href: string; label: string }> = [
    { key: 'today', href: '/sell', label: 'Today' },
    { key: 'orders', href: '/sell/orders', label: 'Orders' },
    { key: 'listings', href: '/sell/listings', label: 'Listings' },
    { key: 'delivery', href: '/sell/delivery', label: 'Delivery' },
    ...(payments ? [{ key: 'payouts' as const, href: '/sell/payouts', label: 'Payouts' }] : []),
  ];
  return (
    <header className="seller-header">
      <a className="brand seller-brand" href="/sell" aria-label="Katondo Seller centre">
        <BrandMark />
        katondo
      </a>
      <span className="seller-chip">Seller centre</span>
      <nav className="seller-nav" aria-label="Selling">
        {items.map((item) => (
          <a key={item.key} href={item.href} aria-current={item.key === active ? 'page' : undefined}>
            {item.label}{item.key === 'orders' && <Count value={toConfirm} />}
          </a>
        ))}
      </nav>
      <a className="seller-add" href="/sell/studio" aria-current={active === 'add' ? 'page' : undefined}><Icon name="add" />Add an item</a>
      <a className="seller-switch" href="/">Switch to buying</a>
      <ThemeToggle />
      <AuthControl support={support} />
    </header>
  );
}

/** Selling mode's tab bar on a phone: Today, Orders, Add item, Listings, Account. */
export function SellerBottomNav({ active }: { active: SellerNavKey }) {
  const { overview } = useSellerOverview();
  const toConfirm = overview?.counts.toConfirm ?? 0;
  const items: Array<{ key: SellerNavKey; href: string; label: string }> = [
    { key: 'today', href: '/sell', label: 'Today' },
    { key: 'orders', href: '/sell/orders', label: 'Orders' },
    { key: 'add', href: '/sell/studio', label: 'Add item' },
    { key: 'listings', href: '/sell/listings', label: 'Listings' },
    { key: 'account', href: '/account', label: 'Account' },
  ];
  return (
    <nav className="bottom-nav seller-bottom-nav" aria-label="Selling">
      {items.map((item) => (
        <a key={item.key} href={item.href} aria-current={item.key === active ? 'page' : undefined} className={item.key === 'add' ? 'seller-bottom-add' : undefined}>
          <Icon name={item.key} />
          <span>{item.label}</span>
          {item.key === 'orders' && <Count value={toConfirm} />}
        </a>
      ))}
    </nav>
  );
}

/** "Seller centre" in the shop-front header, for people who have a shop, with orders waiting. */
export function SellerCentreButton() {
  const { overview, checked } = useSellerOverview();
  if (!checked || overview === undefined) return <span className="seller-entry-slot" aria-hidden="true" />;
  if (!overview?.shop) return <a className="button-quiet seller-entry-sell" href="/sell/apply">Sell</a>;
  return (
    <a className="seller-entry" href="/sell">
      Seller centre<Count value={overview.counts.toConfirm} />
    </a>
  );
}
