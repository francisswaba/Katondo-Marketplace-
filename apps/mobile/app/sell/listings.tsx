import { useCallback, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { FeatureFlags } from '@katondo/contracts';
import { useFocusEffect } from 'expo-router';
import type { Listing } from '@katondo/contracts';
import Screen from '../../components/Screen';
import { fetchJson, photoAt, useTheme } from '../../components/kit';
import Countdown from '../../components/Countdown';
import type { Auction } from '../../lib/auctions';
import { Button, Card, Empty, Field, H1, Loading, Notice, P, Pill, Row, SignInNeeded, Tabs, Thumb, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { minorFromText, money } from '../../lib/orders';

type Item = Listing & { status: 'draft' | 'published' | 'paused' | 'removed' };
type Payload = { seller: { id: string; displayName: string; verificationStatus: string } | null; listings: Item[] };
type Filter = 'all' | 'showing' | 'hidden' | 'sold_out' | 'draft';

export default function SellerListingsScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [data, setData] = useState<Payload | null>(null);
  const [edits, setEdits] = useState<Record<string, { price: string; quantity: string }>>({});
  const [busy, setBusy] = useState('');
  const [flash, setFlash] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [auctions, setAuctions] = useState<Auction[]>([]);

  const load = useCallback(() => api<Payload>('/api/seller/listings').then((payload) => {
    setData(payload);
    setEdits(Object.fromEntries(payload.listings.map((item) => [item.id, { price: (item.priceMinor / 100).toFixed(2), quantity: String(item.quantity) }])));
  }).catch((failure: Error) => setFlash({ tone: 'error', text: failure.message })), [api]);
  useFocusEffect(useCallback(() => {
    if (!signedIn) return;
    void load();
    void fetchJson<FeatureFlags>('/api/features').then((flags) => {
      setFeatures(flags);
      if (flags?.auctions) api<{ auctions: Auction[] }>('/api/seller/auctions').then((payload) => setAuctions(payload.auctions.filter((item) => item.status === 'live' || item.status === 'scheduled'))).catch(() => undefined);
    });
  }, [signedIn, load, api]));

  async function update(item: Item, body: Record<string, unknown>, done: string) {
    setBusy(item.id); setFlash(null);
    try { await api(`/api/seller/listings/${item.id}`, { method: 'PATCH', body }); setFlash({ tone: 'success', text: done }); await load(); }
    catch (failure) { setFlash({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(''); }
  }
  function saveStock(item: Item) {
    const edit = edits[item.id];
    const priceMinor = minorFromText(edit.price);
    const quantity = Number(edit.quantity);
    if (!(priceMinor > 0) || !Number.isInteger(quantity) || quantity < 0) { setFlash({ tone: 'error', text: 'Enter a price above zero and a whole number for stock.' }); return; }
    void update(item, { priceMinor, quantity }, quantity === 0 ? `Saved. “${item.title}” is sold out, so it’s hidden from browsing.` : `Saved “${item.title}”.`);
  }
  function remove(item: Item) {
    Alert.alert(`Remove “${item.title}”?`, 'This removes it for good. You can’t undo this.', [
      { text: 'Keep it', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void update(item, { status: 'removed' }, `Removed “${item.title}”.`) },
    ]);
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Your listings" text="Sign in to manage your listings." /></Screen>;
  if (!data) return <Screen><H1>Your listings</H1>{flash ? <Notice tone={flash.tone}>{flash.text}</Notice> : <Loading />}</Screen>;
  if (!data.seller) return <Screen><Empty title="Your listings" text="Apply to sell to start listing items." action={{ label: 'Apply to sell', onPress: () => go('/sell') }} /></Screen>;

  const verified = data.seller.verificationStatus === 'verified';
  const shown = data.listings.filter((item) => filter === 'all'
    || (filter === 'showing' && item.status === 'published' && item.quantity > 0)
    || (filter === 'hidden' && item.status === 'paused')
    || (filter === 'sold_out' && item.status === 'published' && item.quantity === 0)
    || (filter === 'draft' && item.status === 'draft'));

  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between' }}><H1>Your listings</H1><Button label="New" kind="quiet" onPress={() => go('/sell/studio')} style={{ minHeight: 42 }} /></Row>
      <P muted small>Hide an item when you can’t sell it for a while, and show it again later. Set stock to 0 when it’s gone; it’s hidden from browsing until you add more, and people who saved it are told when it’s back.</P>
      {auctions.length > 0 && (
        <Card style={{ backgroundColor: theme.livePale, borderColor: theme.livePale }}>
          <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 15, marginBottom: 6 }}>Your auctions</Text>
          {auctions.map((auction) => (
            <Row key={auction.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
              <Text style={{ color: theme.ink, flex: 1, fontWeight: '600' }} onPress={() => go(`/auctions/${auction.id}`)} numberOfLines={1}>{auction.listing.title}</Text>
              <Text style={{ color: theme.muted, fontSize: 13 }}>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)} · </Text>
              <Countdown endsAt={auction.status === 'live' ? auction.endsAt : auction.startsAt} style={{ fontSize: 13 }} />
            </Row>
          ))}
        </Card>
      )}
      <Tabs value={filter} onChange={setFilter} options={[['all', 'All'], ['showing', 'Showing'], ['hidden', 'Hidden'], ['sold_out', 'Sold out'], ['draft', 'Drafts']]} />
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {!data.listings.length && <Empty title="Nothing listed yet" action={{ label: 'List something', onPress: () => go('/sell/studio') }} />}
      {shown.map((item) => {
        const soldOut = item.status === 'published' && item.quantity === 0;
        const edit = edits[item.id] ?? { price: '', quantity: '' };
        const changed = edit.price !== (item.priceMinor / 100).toFixed(2) || edit.quantity !== String(item.quantity);
        return (
          <Card key={item.id}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Thumb uri={photoAt(item, 0)} letter={item.title} theme={theme} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700' }} onPress={() => go(`/listing/${item.id}`)}>{item.title}</Text>
                <Pill text={soldOut ? 'Sold out' : item.status === 'published' ? 'Showing' : item.status === 'paused' ? 'Hidden' : 'Draft'} tone={soldOut ? 'bad' : item.status === 'published' ? 'good' : 'warn'} />
                <P muted small>{money(item.priceMinor, item.currency)} · {item.categoryName}</P>
              </View>
            </Row>
            <Row style={{ alignItems: 'flex-end' }}>
              <Field label="Price (K)" keyboardType="decimal-pad" value={edit.price} onChangeText={(price) => setEdits({ ...edits, [item.id]: { ...edit, price } })} style={{ flex: 1 }} />
              <Field label="Stock" keyboardType="number-pad" value={edit.quantity} onChangeText={(quantity) => setEdits({ ...edits, [item.id]: { ...edit, quantity: quantity.replace(/\D/g, '') } })} style={{ width: 90 }} />
              <Button label="Save" kind="quiet" disabled={busy === item.id || !changed} onPress={() => saveStock(item)} />
            </Row>
            <Row style={{ marginTop: 6, gap: 16 }}>
              {item.status === 'published' && <Button label="Hide" kind="text" disabled={busy === item.id} onPress={() => void update(item, { status: 'paused' }, `“${item.title}” is hidden. Buyers can’t see or order it.`)} />}
              {(item.status === 'paused' || item.status === 'draft') && <Button label={item.status === 'draft' ? 'Publish' : 'Show'} kind="text" disabled={busy === item.id || !verified} onPress={() => void update(item, { status: 'published' }, `“${item.title}” is showing again.`)} />}
              {features?.auctions && verified && item.status === 'published' && item.quantity > 0 && !auctions.some((auction) => auction.listing.id === item.id) && <Button label="Auction" kind="text" onPress={() => go(`/sell/auction?listing=${item.id}`)} />}
              <Button label="Remove" kind="dangerText" disabled={busy === item.id} onPress={() => remove(item)} />
            </Row>
          </Card>
        );
      })}
      {!verified && <P muted small style={{ marginTop: 14 }}>Your seller account is still being checked. You can prepare drafts; showing them to buyers opens once you’re approved.</P>}
    </Screen>
  );
}
