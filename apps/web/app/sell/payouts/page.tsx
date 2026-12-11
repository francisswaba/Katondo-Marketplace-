import SellerPage from '../../../components/SellerPage';
import { getFeatures } from '../../../lib/catalogue';
import PayoutsClient from './PayoutsClient';

export const metadata = { title: 'Payouts | Katondo', robots: { index: false } };

export default async function SellerPayoutsPage() {
  const features = await getFeatures();
  return (
    <SellerPage active="payouts">
      {features.payments ? <PayoutsClient /> : <div className="messages-off"><h1>Payouts</h1><p>Buyers pay you directly for now. Paying through Katondo opens soon.</p></div>}
    </SellerPage>
  );
}
