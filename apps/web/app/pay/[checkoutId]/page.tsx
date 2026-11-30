import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import PayClient from './PayClient';

export const metadata = { title: 'Pay | Katondo', robots: { index: false } };

export default async function PayPage({ params }: { params: Promise<{ checkoutId: string }> }) {
  const { checkoutId } = await params;
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><PayClient checkoutId={checkoutId} /></main>
      <BottomNav active="browse" />
    </>
  );
}
