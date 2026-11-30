import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import { getFeatures } from '../../../lib/catalogue';
import OrderClient from './OrderClient';

export const metadata = { title: 'Order | Katondo', robots: { index: false } };

type Props = { params: Promise<{ orderId: string }> };

export default async function OrderPage({ params }: Props) {
  const [{ orderId }, features] = await Promise.all([params, getFeatures()]);
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><OrderClient orderId={orderId} features={features} /></main>
      <BottomNav active="account" />
    </>
  );
}
