import SellerPage from '../../components/SellerPage';
import { getFeatures } from '../../lib/catalogue';
import SellerToday from './SellerToday';

export const metadata = { title: 'Seller centre | Katondo', robots: { index: false } };

export default async function SellerCentrePage() {
  const features = await getFeatures();
  return (
    <SellerPage active="today">
      <SellerToday live={Boolean(features.live)} />
    </SellerPage>
  );
}
