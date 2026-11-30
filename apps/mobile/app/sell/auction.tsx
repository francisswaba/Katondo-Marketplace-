import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import type { Listing } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { useTheme } from '../../components/kit';
import { Button, Choice, Field, H1, Loading, Notice, P, SignInNeeded, Tabs } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { auctionLengths } from '../../lib/auctions';
import { minorFromText } from '../../lib/orders';

/** Seller: put one listing up for auction. */
export default function StartAuctionScreen() {
  const { listing: listingId } = useLocalSearchParams<{ listing: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [starting, setStarting] = useState('');
  const [reserve, setReserve] = useState('');
  const [hours, setHours] = useState(24);
  const [later, setLater] = useState<'now' | 'later'>('now');
  const [startIn, setStartIn] = useState(2);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    api<{ listings: Listing[] }>('/api/seller/listings').then((payload) => {
      const found = payload.listings.find((item) => item.id === listingId) ?? null;
      setListing(found);
      if (found) setStarting(String(Math.max(1, Math.round(found.priceMinor / 200))));
    }).catch((failure: Error) => setError(failure.message));
  }, [signedIn, api, listingId]);

  async function start() {
    if (!listing) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ id: string }>('/api/seller/auctions', { method: 'POST', body: {
        listingId: listing.id, startingBidMinor: minorFromText(starting), reserveMinor: reserve.trim() ? minorFromText(reserve) : null, durationHours: hours,
        startsAt: later === 'later' ? new Date(Date.now() + startIn * 3_600_000).toISOString() : undefined,
      } });
      router.replace(`/auctions/${result.id}`);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Start an auction" text="Sign in to run an auction." /></Screen>;
  if (!listing) return <Screen><H1>Start an auction</H1>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  return (
    <Screen>
      <H1>Auction</H1>
      <Text style={{ color: theme.ink, fontSize: 17, fontWeight: '700' }}>{listing.title}</Text>
      <Field label="Starting bid (K)" keyboardType="decimal-pad" value={starting} onChangeText={setStarting} />
      <Field label="Reserve (K, optional)" keyboardType="decimal-pad" value={reserve} onChangeText={setReserve} hint="The lowest price you’ll accept. Bidders see only whether it’s been met." />
      <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginTop: 16 }}>Runs for</Text>
      <Tabs value={String(hours)} onChange={(value) => setHours(Number(value))} options={auctionLengths.map(([value, label]) => [String(value), label] as [string, string])} />
      <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600' }}>Starts</Text>
      <Choice selected={later === 'now'} title="Now" onPress={() => setLater('now')} />
      <Choice selected={later === 'later'} title="Later" detail={`In ${startIn} hour${startIn === 1 ? '' : 's'}`} onPress={() => setLater('later')} />
      {later === 'later' && <Tabs value={String(startIn)} onChange={(value) => setStartIn(Number(value))} options={[['1', '1 hour'], ['2', '2 hours'], ['6', '6 hours'], ['24', 'Tomorrow']]} />}
      <P muted small style={{ marginTop: 12 }}>If the highest bid reaches your reserve (or there’s no reserve), the item is sold to that bidder and an order is made. A bid in the last 2 minutes adds 2 more. You can cancel only until the first bid. People who follow your shop are told when it starts.</P>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button label={busy ? 'Starting…' : later === 'now' ? 'Start auction' : 'Schedule auction'} busy={busy} onPress={() => void start()} style={{ marginTop: 16 }} />
    </Screen>
  );
}
