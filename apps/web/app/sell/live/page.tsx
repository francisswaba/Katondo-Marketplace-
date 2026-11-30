import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import { getFeatures } from '../../../lib/catalogue';
import GoLiveClient from './GoLiveClient';

export const metadata = { title: 'Go live | Katondo', robots: { index: false } };

export default async function GoLivePage() {
  const features = await getFeatures();
  return (
    <>
      <SiteHeader />
      <main className="shell orders-page">
        {features.live ? <GoLiveClient /> : <div className="messages-off"><h1>Go live</h1><p>Live video opens soon.</p></div>}
      </main>
      <BottomNav active="sell" />
    </>
  );
}
