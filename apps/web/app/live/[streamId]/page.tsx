import { BottomNav, SiteHeader } from '../../../components/SiteChrome';
import WatchClient from './WatchClient';

export const metadata = { title: 'Live | Katondo' };

export default async function WatchPage({ params }: { params: Promise<{ streamId: string }> }) {
  const { streamId } = await params;
  return (
    <>
      <SiteHeader live />
      <main className="shell auction-page"><WatchClient streamId={streamId} /></main>
      <BottomNav active="browse" />
    </>
  );
}
