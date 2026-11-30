import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import { getFeatures } from '../../lib/catalogue';
import CartClient from './CartClient';

export const metadata = { title: 'Cart | Katondo', robots: { index: false } };

export default async function CartPage() {
  const features = await getFeatures();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page">
        {features.checkout
          ? <CartClient />
          : <div className="messages-off"><h1>Cart</h1><p>Buying on Katondo opens soon.</p></div>}
      </main>
      <BottomNav active="browse" />
    </>
  );
}
