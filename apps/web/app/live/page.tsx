import { BottomNav, SiteFooter, SiteHeader } from '../../components/SiteChrome';
import LiveListClient from './LiveListClient';

export const metadata = { title: 'Live on Katondo' };

export default function LivePage() {
  return (
    <>
      <SiteHeader live />
      <main className="shell auctions-page"><LiveListClient /></main>
      <SiteFooter countryName="Zambia" />
      <BottomNav active="browse" />
    </>
  );
}
