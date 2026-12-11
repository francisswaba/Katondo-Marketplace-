import type { ReactNode } from 'react';
import { getFeatures } from '../lib/catalogue';
import { SellerBottomNav, SellerHeader, type SellerNavKey } from './SellerChrome';

/** The frame for every Seller centre page: the dark selling bar on top, selling tabs on a phone. */
export default async function SellerPage({ active, className = 'shell orders-page', children }: { active: SellerNavKey; className?: string; children: ReactNode }) {
  const features = await getFeatures();
  return (
    <div className="seller-mode">
      <SellerHeader active={active} payments={Boolean(features.payments)} support={features.support} />
      <main className={`${className} seller-main`}>{children}</main>
      <SellerBottomNav active={active} />
    </div>
  );
}
