import type { Metadata, Viewport } from 'next';
import './styles.css';
import './pages.css';
import './account.css';
import './release.css';
import './page-overrides.css';
import './seller.css';
import { fallbackMarket } from '../lib/market';
import PolicyGate from '../components/PolicyGate';

const market = fallbackMarket();

export const metadata: Metadata = {
  title: `Katondo | ${market.countryName} marketplace`,
  description: `Discover products from independent sellers and businesses in ${market.countryName}.`,
};

export const viewport: Viewport = {
  themeColor: '#f4f7f5',
};

// Light is the default. A saved choice (light, dark or "use device setting") is applied before the page paints, so it never flashes the wrong theme.
const themeScript = `try{var t=localStorage.getItem('katondo-theme');document.documentElement.dataset.theme=(t==='light'||t==='dark'||t==='system')?t:'light'}catch(e){document.documentElement.dataset.theme='light'}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang={market.locale} data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}<PolicyGate /></body>
    </html>
  );
}
