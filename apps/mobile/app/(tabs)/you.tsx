import { useCallback, useContext, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { FeatureFlags } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, useTheme } from '../../components/kit';
import { Button, H1, H2, LinkRow, Notice, P, go, openWeb } from '../../components/ui';
import { signInAvailable, useAuth } from '../../lib/auth';
import { SellingTabContext, switchTo } from '../../lib/mode';

type Account = { account: { displayName?: string; email?: string; roles: string[]; status?: string } };

/** Buying or selling: the one place to change mode, at the top of You in both modes. */
function ModeSwitch({ selling }: { selling: boolean }) {
  const { theme } = useTheme();
  const option = (label: string, on: boolean, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}
      style={{ flex: 1, minHeight: 46, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.surface : 'transparent', shadowColor: '#000', shadowOpacity: on ? 0.12 : 0, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: on ? 2 : 0 }}>
      <Text style={{ color: on ? theme.ink : theme.muted, fontSize: 16, fontWeight: on ? '700' : '600' }}>{label}</Text>
    </Pressable>
  );
  return (
    <View accessibilityLabel="I’m here to" style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: theme.line, marginTop: 16 }}>
      {option('Buying', !selling, () => { if (selling) switchTo('buying'); })}
      {option('Selling', selling, () => { if (!selling) switchTo('selling'); })}
    </View>
  );
}

export default function YouScreen() {
  const selling = useContext(SellingTabContext);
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
          {signedIn && <ModeSwitch selling={selling} />}
          {account?.status === 'pending_deletion' && <Notice tone="error">Your account is closing. Open Settings to restore it.</Notice>}
        </View>
      )}

      {selling ? <>
        <H2>Selling</H2>
        <LinkRow label="Today" detail="Orders to confirm and your shop at a glance" onPress={() => go('/today')} />
        <LinkRow label="Orders" detail="Confirm, mark ready, sales history" onPress={() => go('/sales')} />
        <LinkRow label="Your listings" detail="Price, stock, hide or show" onPress={() => go('/my-listings')} />
        <LinkRow label="Delivery, pickup and payouts" detail="Where buyers collect, your delivery fee" onPress={() => go('/sell/orders')} />
        {features?.live && seller?.status === 'verified' && <LinkRow label="Go live" detail="Show your items on camera" onPress={() => go('/sell/live')} />}
        {seller !== undefined && <LinkRow label="Seller application" onPress={() => go('/sell')} />}
      </> : <>
        <H2>Buying</H2>
        <LinkRow label="Browse everything" onPress={() => go('/browse')} />
        {features?.live && <LinkRow label="Live now" detail="Sellers showing items on camera" onPress={() => go('/live')} />}
        {features?.auctions && <LinkRow label="Auctions" detail="Bid before the clock runs out" onPress={() => go('/auctions')} />}
        {signedIn && <LinkRow label="Notifications" badge={counts.notifications} onPress={() => go('/notifications')} />}
        {signedIn && <LinkRow label="Your purchases" detail="Orders in progress and purchase history" onPress={() => go('/orders')} />}
        {signedIn && <LinkRow label="Messages" badge={counts.unread} onPress={() => go('/messages')} />}
        <LinkRow label={seller ? 'Seller centre' : 'Start selling'} detail={seller ? 'Switch to selling: orders, listings, delivery' : sellerText} onPress={() => (seller ? switchTo('selling') : go('/sell'))} />
      </>}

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
