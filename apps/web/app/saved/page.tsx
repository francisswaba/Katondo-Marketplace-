import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import { fallbackMarket } from '../../lib/market';
import SavedClient from './SavedClient';

export const metadata = { title: 'Saved | Katondo', robots: { index: false } };

export default function SavedPage() {
  const market = fallbackMarket();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><SavedClient locale={market.locale} /></main>
      <BottomNav active="account" />
    </>
  );
}
