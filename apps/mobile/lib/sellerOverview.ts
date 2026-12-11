import { createContext, useContext } from 'react';
import type { SellerOverview } from '@katondo/contracts';

/** The shop at a glance, loaded once by the selling tabs and shared by their screens. `undefined` while loading, `null` signed out or failed. */
export const SellerOverviewContext = createContext<{ overview: SellerOverview | null | undefined; refresh: () => void }>({ overview: undefined, refresh: () => undefined });
export const useSellerOverview = () => useContext(SellerOverviewContext);
