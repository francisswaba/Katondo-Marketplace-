import { BottomNav, SiteFooter, SiteHeader } from '../../../components/SiteChrome';
import AuctionClient from './AuctionClient';

export const metadata = { title: 'Auction | Katondo' };

export default async function AuctionPage({ params }: { params: Promise<{ auctionId: string }> }) {
  const { auctionId } = await params;
  return (
    <>
      <SiteHeader live />
      <main className="shell auction-page"><AuctionClient auctionId={auctionId} /></main>
      <SiteFooter countryName="Zambia" />
      <BottomNav active="browse" />
    </>
  );
}
