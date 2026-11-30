import { BottomNav, SiteFooter, SiteHeader } from '../../components/SiteChrome';
import AuctionsClient from './AuctionsClient';

export const metadata = { title: 'Live auctions | Katondo' };

export default function AuctionsPage() {
  return (
    <>
      <SiteHeader live />
      <main className="shell auctions-page"><AuctionsClient /></main>
      <SiteFooter countryName="Zambia" />
      <BottomNav active="browse" />
    </>
  );
}
