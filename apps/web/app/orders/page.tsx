import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import OrdersClient from './OrdersClient';

export const metadata = { title: 'Your orders | Katondo', robots: { index: false } };

type Props = { searchParams: Promise<{ placed?: string; paid?: string }> };

export default async function OrdersPage({ searchParams }: Props) {
  const { placed, paid } = await searchParams;
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><OrdersClient placed={placed ?? null} paid={paid === '1'} /></main>
      <BottomNav active="account" />
    </>
  );
}
