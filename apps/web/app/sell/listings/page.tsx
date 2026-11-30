import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import SellerListingsClient from './SellerListingsClient';
import { getFeatures } from '../../../lib/catalogue';

export const metadata = { title: 'Your listings | Katondo', robots: { index: false } };

export default async function SellerListingsPage() {
  const features = await getFeatures();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><SellerListingsClient auctions={Boolean(features.auctions)} /></main>
      <BottomNav active="sell" />
    </>
  );
}
