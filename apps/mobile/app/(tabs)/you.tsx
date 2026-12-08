import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { FeatureFlags } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, H1, H2, LinkRow, Notice, P, go, openWeb } from '../../components/ui';
import { signInAvailable, useAuth } from '../../lib/auth';

type Account = { account: { displayName?: string; email?: string; roles: string[]; status?: string } };

export default function YouScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, signIn, signOut, api, name, email, counts, error } = useAuth();
  const [account, setAccount] = useState<Account['account'] | null>(null);
  const [seller, setSeller] = useState<{ status: string } | null | undefined>(undefined);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);

  useFocusEffect(useCallback(() => {
    void fetchJson<FeatureFlags>('/api/features').then(setFeatures);
    if (!signedIn) { setAccount(null); setSeller(undefined); return; }
    api<Account>('/api/account/settings').then((payload) => setAccount(payload.account)).catch(() => undefined);
    api<{ application: { verification_status?: string; verificationStatus?: string } | null }>('/api/seller/onboarding')
      .then(async (payload) => {
        if (payload.application) { setSeller({ status: payload.application.verification_status ?? payload.application.verificationStatus ?? 'pending' }); return; }
        const shop = await api<{ seller: { verificationStatus: string } | null }>('/api/seller/listings').catch(() => ({ seller: null }));
        setSeller(shop.seller ? { status: shop.seller.verificationStatus } : null);
      })
      .catch(() => setSeller(null));
  }, [signedIn, api]));

  const isStaff = account?.roles.some((role) => !['customer', 'buyer', 'seller'].includes(role));
  const sellerText = seller === null ? 'Apply to open a shop' : seller?.status === 'verified' ? 'Your shop is approved' : seller ? 'We’re checking your application' : undefined;

  return (
    <Screen tab>
      {ready && !signedIn ? (
        <View>
          <H1>Welcome to Katondo</H1>
          <P muted>Sign in or create an account to buy, sell, save items and message sellers. It’s free.</P>
          <Button label="Sign in or create an account" disabled={!signInAvailable} onPress={() => void signIn()} style={{ marginTop: 16 }} />
          {!signInAvailable && <Notice>Sign-in isn’t switched on in this version of the app yet.</Notice>}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </View>
      ) : (
        <View>
          <H1>{account?.displayName || name ? `Hello, ${(account?.displayName || name || '').split(' ')[0]}` : 'Your account'}</H1>
          {(account?.email || email) ? <P muted>{account?.email || email}</P> : null}
          <Button label="Sign out" kind="quiet" onPress={() => void signOut()} style={{ marginTop: 16 }} />
          {account?.status === 'pending_deletion' && <Notice tone="error">Your account is closing. Open Settings to restore it.</Notice>}
        </View>
      )}

      <H2>Buying</H2>
      <LinkRow label="Browse everything" onPress={() => go('/browse')} />
      {features?.live && <LinkRow label="Live now" detail="Sellers showing items on camera" onPress={() => go('/live')} />}
      {features?.auctions && <LinkRow label="Auctions" detail="Bid before the clock runs out" onPress={() => go('/auctions')} />}
      {signedIn && <LinkRow label="Notifications" badge={counts.notifications} onPress={() => go('/notifications')} />}
      {signedIn && <LinkRow label="Your orders" detail="Orders in progress and purchase history" onPress={() => go('/orders')} />}
      {signedIn && <LinkRow label="Messages" badge={counts.unread} onPress={() => go('/messages')} />}

      <H2>Selling</H2>
      <LinkRow label={seller?.status === 'verified' ? 'Sell something' : 'Start selling'} detail={sellerText} onPress={() => go(seller?.status === 'verified' || seller?.status === 'pending' || seller?.status === 'in_review' ? '/sell/studio' : '/sell')} />
      {signedIn && seller && <LinkRow label="Your listings" detail="Price, stock, hide or show" onPress={() => go('/sell/listings')} />}
      {signedIn && seller && <LinkRow label="Sales and delivery" detail={features?.payments ? 'Orders to handle, sales history, getting paid' : 'Orders to handle, sales history'} onPress={() => go('/sell/orders')} />}
      {signedIn && features?.live && seller?.status === 'verified' && <LinkRow label="Go live" detail="Show your items on camera" onPress={() => go('/sell/live')} />}
      {signedIn && seller !== undefined && <LinkRow label="Seller application" onPress={() => go('/sell')} />}

      <H2>Help and account</H2>
      <LinkRow label="Help and complaints" onPress={() => go('/help')} />
      {signedIn && <LinkRow label="Settings" detail="Notifications, appearance, close account" onPress={() => go('/settings')} />}
      <LinkRow label="Privacy notice" onPress={() => openWeb('/privacy')} />
      <LinkRow label="Terms of use" onPress={() => openWeb('/terms')} />
      {isStaff && <LinkRow label="Katondo staff workspace" detail="Opens the secure website" onPress={() => openWeb('/admin')} />}

      {signedIn && <Button label="Sign out" kind="text" onPress={() => void signOut()} style={{ marginTop: 24, alignSelf: 'center' }} />}
      <Text style={{ color: theme.muted, fontSize: 12, textAlign: 'center', marginTop: 24 }}>Katondo.zm Marketplace · Lusaka, Zambia</Text>
    </Screen>
  );
}
