import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import { getFeatures } from '../../../lib/catalogue';
import SellerOrdersClient from './SellerOrdersClient';

export const metadata = { title: 'Sales | Katondo', robots: { index: false } };

export default async function SellerOrdersPage() {
  const features = await getFeatures();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page">
        {features.checkout ? <SellerOrdersClient payments={Boolean(features.payments)} /> : <div className="messages-off"><h1>Sales</h1><p>Buying on Katondo opens soon.</p></div>}
      </main>
      <BottomNav active="account" />
    </>
  );
}
