import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import SellerListingsClient from './SellerListingsClient';

export const metadata = { title: 'Your listings | Katondo', robots: { index: false } };

export default function SellerListingsPage() {
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><SellerListingsClient /></main>
      <BottomNav active="sell" />
    </>
  );
}
