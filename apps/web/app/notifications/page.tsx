import { BottomNav, SiteHeader } from '../../components/SiteChrome';
import NotificationsClient from './NotificationsClient';

export const metadata = { title: 'Notifications | Katondo', robots: { index: false } };

export default function NotificationsPage() {
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page"><NotificationsClient /></main>
      <BottomNav active="account" />
    </>
  );
}
