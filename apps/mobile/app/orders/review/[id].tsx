import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { reviewCommentMaxLength, type OrderReviewState, type PublicReview } from '@katondo/contracts';
import Screen from '../../../components/Screen';
import { Stars, ratingLabel, useTheme } from '../../../components/kit';
import { Button, Card, Field, H1, H2, Loading, Notice, P, Row, SignInNeeded } from '../../../components/ui';
import { useAuth } from '../../../lib/auth';

const starWords = ['', 'Poor', 'Below expectations', 'Okay', 'Good', 'Excellent'];

function ReviewBlock({ title, review }: { title: string; review: PublicReview }) {
  const { theme } = useTheme();
  return (
    <Card>
      <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 15 }}>{title}</Text>
      <Row style={{ marginTop: 6 }}><Stars rating={review.rating} theme={theme} /><P muted small>{starWords[review.rating]}</P></Row>
      {review.comment ? <P style={{ marginTop: 8 }}>{review.comment}</P> : null}
      {review.reply ? <View style={{ marginTop: 10, paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: theme.brand }}><P small style={{ fontWeight: '700' }}>Seller’s reply</P><P small>{review.reply}</P></View> : null}
    </Card>
  );
}

export default function ReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [state, setState] = useState<OrderReviewState | null>(null);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [reply, setReply] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api<OrderReviewState>(`/api/orders/${id}/review`).then(setState).catch((failure: Error) => setError(failure.message)), [api, id]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  async function submit() {
    if (!rating) { setError('Choose a star rating.'); return; }
    if (rating <= 2 && comment.trim().length < 10) { setError('Tell us what went wrong in at least 10 characters.'); return; }
    setSaving(true); setError('');
    try { await api(`/api/orders/${id}/review`, { method: 'POST', body: { rating, comment } }); await load(); }
    catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  }
  async function sendReply() {
    if (!state?.theirs) return;
    setSaving(true); setError('');
    try { await api(`/api/reviews/${state.theirs.id}/reply`, { method: 'POST', body: { reply } }); await load(); }
    catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  }

  if (ready && !signedIn) return <Screen><SignInNeeded title="Leave a review" text="Sign in with the account you used for this order to review it." /></Screen>;
  if (!state) return <Screen><H1>Leave a review</H1>{error ? <Notice tone="error">{error}</Notice> : <Loading />}</Screen>;

  const isBuyer = state.role === 'buyer';
  const closes = state.windowClosesAt ? new Date(state.windowClosesAt).toLocaleDateString('en-ZM', { day: 'numeric', month: 'long' }) : null;

  return (
    <Screen>
      <H1>{isBuyer ? `How was ${state.counterpartName}?` : 'How was your buyer?'}</H1>
      <P muted>Order: {state.listingTitle}</P>
      {!isBuyer && state.buyerRating && (
        <P small muted style={{ marginTop: 6 }}>{state.buyerRating.count && state.buyerRating.average !== null ? `${ratingLabel(state.buyerRating.average, state.buyerRating.count)} by sellers` : 'This buyer has no reviews from sellers yet.'}</P>
      )}
      {state.canReview && (
        <>
          <H2>Your rating</H2>
          <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 6 }}>
            {[1, 2, 3, 4, 5].map((value) => (
              <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: rating === value }} accessibilityLabel={`${value} star${value === 1 ? '' : 's'}: ${starWords[value]}`} hitSlop={4} onPress={() => setRating(value)}>
                <Text style={{ fontSize: 40, lineHeight: 44, color: value <= rating ? theme.brand : theme.line }}>★</Text>
              </Pressable>
            ))}
          </View>
          <P muted>{starWords[rating] || 'Tap a star'}</P>
          <Field label={rating && rating <= 2 ? 'What went wrong?' : 'Tell others about it (optional)'} multiline maxLength={reviewCommentMaxLength} value={comment} onChangeText={setComment}
            placeholder={isBuyer ? 'Was the item as described? How was meeting up or delivery?' : 'Did they pay and collect as agreed?'} hint={`${comment.length} / ${reviewCommentMaxLength.toLocaleString('en')}`} />
          <P muted small style={{ marginTop: 10 }}>{isBuyer ? state.counterpartName : 'Your buyer'} won’t see your review until they’ve left theirs, or until reviews close{closes ? ` on ${closes}` : ''}. You can’t change it afterwards.</P>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button label={saving ? 'Posting…' : 'Post review'} busy={saving} onPress={() => void submit()} style={{ marginTop: 14 }} />
        </>
      )}
      {!state.canReview && !state.mine && <Notice>{state.reason ?? 'Reviews aren’t open for this order.'}</Notice>}
      {state.mine && (
        <>
          <Notice tone="success">{state.mine.visible ? 'Your review is posted.' : `Review posted. It appears once ${isBuyer ? state.counterpartName : 'your buyer'} reviews you${closes ? ` or on ${closes}` : ''}.`}</Notice>
          <ReviewBlock title="Your review" review={state.mine} />
        </>
      )}
      {state.theirs && <ReviewBlock title={isBuyer ? `${state.counterpartName}’s review of you` : 'The buyer’s review of your shop'} review={state.theirs} />}
      {!isBuyer && state.theirs && !state.theirs.reply && (
        <>
          <Field label="Reply publicly (once)" multiline maxLength={reviewCommentMaxLength} value={reply} onChangeText={setReply} />
          <Button label="Post reply" kind="quiet" busy={saving} disabled={reply.trim().length < 2} onPress={() => void sendReply()} style={{ marginTop: 12 }} />
        </>
      )}
    </Screen>
  );
}
