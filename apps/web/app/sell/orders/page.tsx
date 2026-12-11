import SellerPage from '../../../components/SellerPage';
import { getFeatures } from '../../../lib/catalogue';
import SellerOrdersClient from './SellerOrdersClient';

export const metadata = { title: 'Orders | Katondo', robots: { index: false } };

export default async function SellerOrdersPage() {
  const features = await getFeatures();
  return (
    <SellerPage active="orders">
        {features.checkout ? <SellerOrdersClient /> : <div className="messages-off"><h1>Orders</h1><p>Buying on Katondo opens soon.</p></div>}
    </SellerPage>
  );
}
