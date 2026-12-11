import SellerPage from '../../../components/SellerPage';
import SellerListingsClient from './SellerListingsClient';
import { getFeatures } from '../../../lib/catalogue';

export const metadata = { title: 'Your listings | Katondo', robots: { index: false } };

export default async function SellerListingsPage() {
  const features = await getFeatures();
  return (
    <SellerPage active="listings"><SellerListingsClient auctions={Boolean(features.auctions)} /></SellerPage>
  );
}
