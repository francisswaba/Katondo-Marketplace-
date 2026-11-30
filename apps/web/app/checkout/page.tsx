import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import { getFeatures } from '../../lib/catalogue';
import CheckoutClient from './CheckoutClient';

export const metadata = { title: 'Checkout | Katondo', robots: { index: false } };

export default async function CheckoutPage() {
  const features = await getFeatures();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page">
        {features.checkout
          ? <CheckoutClient payments={Boolean(features.payments)} />
          : <div className="messages-off"><h1>Checkout</h1><p>Buying on Katondo opens soon.</p></div>}
      </main>
      <BottomNav active="browse" />
    </>
  );
}
