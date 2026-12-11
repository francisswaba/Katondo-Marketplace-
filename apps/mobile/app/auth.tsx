import { useEffect, useRef } from 'react';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';

/**
 * The sign-in page hands the person back to the app at com.katondo.marketplace://auth. The sign-in code in
 * lib/auth.tsx reads that address itself; this screen only stops the router from showing "Unmatched route"
 * and returns the person to where they were. With nowhere to go back to, a seller lands on their shop.
 */
export default function AuthReturn() {
  const { signedIn, api } = useAuth();
  const left = useRef(false);
  const leave = (to?: string) => {
    if (left.current) return;
    left.current = true;
    if (router.canGoBack()) router.back(); else router.replace((to ?? '/') as never);
  };
  useEffect(() => {
    if (!signedIn) return;
    if (router.canGoBack()) { leave(); return; }
    api<{ account: { roles?: string[]; policiesRequired?: boolean } }>('/api/account/settings')
      .then(({ account }) => leave(!account.policiesRequired && account.roles?.some((role) => role === 'individual_seller' || role === 'business_seller') ? '/today' : undefined))
      .catch(() => leave());
  }, [signedIn, api]);
  // If sign-in doesn't finish quickly, don't leave the person on a blank screen.
  useEffect(() => { const timer = setTimeout(() => leave(), 8000); return () => clearTimeout(timer); }, []);
  return null;
}
