import SellerPage from '../../../components/SellerPage';
import SellerDeliveryClient from './SellerDeliveryClient';

export const metadata = { title: 'Delivery and pickup | Katondo', robots: { index: false } };

export default function SellerDeliveryPage() {
  return <SellerPage active="delivery"><SellerDeliveryClient /></SellerPage>;
}
