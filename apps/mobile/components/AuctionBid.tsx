import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { apiUrl, rounded, useTheme } from './kit';
import Countdown from './Countdown';
import { Button, Field, Notice, P, Row, go } from './ui';
import { useAuth } from '../lib/auth';
import { outcomeText, type AuctionDetail } from '../lib/auctions';
import { dateTime, money } from '../lib/orders';

/** The bid board, bid form and bid list for one auction. Refreshes every 3 seconds while open. */
export default function AuctionBid({ auctionId, compact = false, onLoaded }: { auctionId: string; compact?: boolean; onLoaded?: (detail: AuctionDetail) => void }) {
  const { theme } = useTheme();
  const { signedIn, signIn, api } = useAuth();
  const [data, setData] = useState<AuctionDetail | null>(null);
  const [offset, setOffset] = useState(0);
  const [amount, setAmount] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const touched = useRef(false);

  const load = useCallback(async () => {
    const value = signedIn ? await api<AuctionDetail>(`/api/auctions/${auctionId}`).catch(() => null)
      : await fetch(`${apiUrl}/api/auctions/${auctionId}`).then((response) => response.ok ? response.json() as Promise<AuctionDetail> : null).catch(() => null);
    if (!value) return;
    setData(value); onLoaded?.(value);
    setOffset(new Date(value.serverTime).getTime() - Date.now());
    if (!touched.current) setAmount(String(Math.ceil(value.auction.minNextBidMinor / 100)));
  }, [auctionId, signedIn, api, onLoaded]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [load]);

  async function bid() {
    if (!signedIn) { await signIn(); return; }
    setBusy(true); setFlash(null);
    try {
      const result = await api<{ extended: boolean }>(`/api/auctions/${auctionId}/bids`, { method: 'POST', body: { amountMinor: Math.round(Number(amount.replace(/[^\d.]/g, '')) * 100), ...(data?.viewer?.needsPhone ? { contactPhone: phone } : {}) } });
      touched.current = false;
      setFlash({ tone: 'success', text: result.extended ? 'You’re the top bidder. Your late bid added two minutes.' : 'You’re the top bidder.' });
    } catch (failure) { setFlash({ tone: 'error', text: (failure as Error).message }); }
    finally { setBusy(false); void load(); }
  }

  if (!data) return <P muted>Loading the auction…</P>;
  const { auction, bids, viewer } = data;
  const live = auction.status === 'live';
  const quick = [auction.minNextBidMinor, auction.minNextBidMinor + auction.bidIncrementMinor, auction.minNextBidMinor + auction.bidIncrementMinor * 4];

  return (
    <View>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 16, borderRadius: 20, borderWidth: live ? 2 : 1, borderColor: live ? theme.live : theme.line, backgroundColor: theme.surface, marginTop: 14 }}>
        <View>
          <P muted small>{auction.currentBidMinor === null ? 'Starting bid' : 'Current bid'}</P>
          <Text style={{ color: theme.ink, fontSize: 28, fontWeight: '800', fontFamily: rounded, letterSpacing: -0.8 }}>{money(auction.currentBidMinor ?? auction.startingBidMinor, auction.currency)}</Text>
          <P muted small>{auction.bidCount} bid{auction.bidCount === 1 ? '' : 's'}{auction.hasReserve ? (auction.reserveMet ? ' · reserve met' : ' · reserve not met yet') : ''}</P>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <P muted small>{live ? 'Ends in' : auction.status === 'scheduled' ? 'Starts in' : ''}</P>
          {live && <Countdown endsAt={auction.endsAt} offsetMs={offset} style={{ fontSize: 24 }} />}
          {auction.status === 'scheduled' && <Countdown endsAt={auction.startsAt} offsetMs={offset} style={{ fontSize: 24 }} />}
          {(auction.status === 'ended' || auction.status === 'cancelled') && <Text style={{ color: theme.ink, fontWeight: '800', fontSize: 16 }}>{outcomeText(auction)}</Text>}
        </View>
      </View>
      {viewer?.leading && live && <Notice tone="success">You’re the top bidder.</Notice>}
      {viewer && !viewer.leading && viewer.myTopBidMinor !== null && live && <Notice tone="error">{`You’ve been outbid. Your highest bid was ${money(viewer.myTopBidMinor, auction.currency)}.`}</Notice>}
      {viewer?.won && viewer.orderId && <Notice tone="success"><P>You won. <Text style={{ color: theme.brand, fontWeight: '700' }} onPress={() => go(`/orders/${viewer.orderId}`)}>See your order</Text></P></Notice>}
      {auction.status === 'cancelled' && <Notice>{`This auction was cancelled${auction.cancelReason ? `: ${auction.cancelReason}` : '.'}`}</Notice>}
      {live && !viewer?.isSeller && (
        <View>
          <Field label="Your bid (K)" keyboardType="decimal-pad" value={amount} onChangeText={(value) => { touched.current = true; setAmount(value); }} hint={`Bid ${money(auction.minNextBidMinor, auction.currency)} or more.`} />
          <Row style={{ flexWrap: 'wrap', marginTop: 8 }}>
            {quick.map((value) => (
              <Pressable key={value} accessibilityRole="button" onPress={() => { touched.current = true; setAmount(String(value / 100)); }} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface }}>
                <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 13 }}>{money(value, auction.currency)}</Text>
              </Pressable>
            ))}
          </Row>
          {signedIn && viewer?.needsPhone && <Field label="Your phone, so the seller can reach you if you win" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="097 123 4567" />}
          {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
          <Button label={!signedIn ? 'Sign in to bid' : busy ? 'Placing bid…' : `Bid K${Number(amount.replace(/[^\d.]/g, '') || 0).toLocaleString('en-ZM')}`} busy={busy} onPress={() => void bid()} style={{ marginTop: 12 }} />
          <P muted small style={{ marginTop: 8 }}>{data.paysThroughKatondo ? 'A bid is a promise to buy. If you win, you pay through Katondo within 48 hours.' : 'A bid is a promise to buy. If you win, you pay the seller directly when you collect it.'}</P>
        </View>
      )}
      <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 17, fontWeight: '700', marginTop: 20, marginBottom: 6 }}>Bids</Text>
      {!bids.length && <P muted>No bids yet.</P>}
      {bids.slice(0, compact ? 5 : 25).map((item, index) => (
        <Row key={item.id} style={{ justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: index ? 1 : 0, borderTopColor: theme.line }}>
          <View><Text style={{ color: item.mine ? theme.brand : theme.ink, fontWeight: '700' }}>{item.label}{index === 0 && live ? ' · leading' : ''}</Text><P muted small>{dateTime(item.at)}</P></View>
          <Text style={{ color: theme.ink, fontWeight: '800', fontFamily: rounded, fontSize: 16 }}>{money(item.amountMinor, auction.currency)}</Text>
        </Row>
      ))}
    </View>
  );
}
