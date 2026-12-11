import ListingStudio from './ListingStudio';
import SellerPage from '../../../components/SellerPage';
import { getCatalogue } from '../../../lib/catalogue';
import { fallbackMarket } from '../../../lib/market';

// Serve a cached copy and refresh it in the background at most once a minute.
export const revalidate = 60;

export const metadata = { title: 'Listing studio | Katondo' };

export default async function StudioPage() {
  const catalogue = await getCatalogue();
  const market = catalogue?.market ?? fallbackMarket();
  return (
    <SellerPage active="add" className="shell studio-page">
        <div className="studio-head">
          <h1>Listing studio</h1>
          <p>Choose what you’re selling and how it appears. The preview updates as you go.</p>
        </div>
        <ListingStudio market={market} categories={catalogue?.categories ?? []} />
    </SellerPage>
  );
}
