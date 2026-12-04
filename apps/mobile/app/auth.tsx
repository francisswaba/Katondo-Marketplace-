import { useEffect } from 'react';
import { router } from 'expo-router';

/**
 * The sign-in page hands the person back to the app at com.katondo.marketplace://auth. The sign-in code in
 * lib/auth.tsx reads that address itself; this screen only stops the router from showing "Unmatched route"
 * and returns the person to where they were.
 */
export default function AuthReturn() {
  useEffect(() => { if (router.canGoBack()) router.back(); else router.replace('/'); }, []);
  return null;
}
