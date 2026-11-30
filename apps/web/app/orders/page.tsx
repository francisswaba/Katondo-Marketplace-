import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import OrdersClient from './OrdersClient';

export const metadata = { title: 'Your orders | Katondo', robots: { index: false } };

type Props = { searchParams: Promise<{ placed?: string }> };

export default async function OrdersPage({ searchParams }: Props) {
  const { placed } = await searchParams;
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><OrdersClient placed={placed ?? null} /></main>
      <BottomNav active="account" />
    </>
  );
}
