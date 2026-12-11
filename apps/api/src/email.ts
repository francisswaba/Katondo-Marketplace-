import { EmailClient } from '@azure/communication-email';
import type { Pool, PoolClient } from 'pg';
import { notifyUser } from './notifications.js';

/**
 * Email notifications.
 *
 * queueEmail() stores an email in email_outbox (only while email is switched on). A background
 * worker sends queued emails through Azure Communication Services and retries failures. Templates
 * are rendered at send time from small parameter sets, and sent rows are deleted after 30 days.
 *
 * Variables: EMAIL_ENABLED=true, EMAIL_PROVIDER=acs (or log, for local testing only),
 * ACS_CONNECTION_STRING (secret), EMAIL_FROM (e.g. DoNotReply@mail.katondo.zm), EMAIL_REPLY_TO,
 * PUBLIC_WEB_URL (e.g. https://katondo.netlify.app).
 */

type Database = Pool | PoolClient;
type Params = Record<string, string | number | null | undefined>;

/** Who may switch an email off. Essential emails (security, help cases, account changes) always send. */
type Preference = 'message_emails' | 'order_updates' | 'seller_activity_alerts' | 'saved_item_emails' | 'auction_emails';

export type EmailTemplate =
  | 'support_reply' | 'support_resolved'
  | 'support_received_anonymous' | 'support_reply_anonymous' | 'support_resolved_anonymous'
  | 'recovery_received' | 'recovery_alert_old_email'
  | 'new_message'
  | 'account_closing' | 'account_restored'
  | 'seller_application_received' | 'seller_application_approved' | 'seller_application_rejected'
  | 'seller_contact_code' | 'seller_review_ready' | 'seller_review_digest'
  | 'staff_access_granted' | 'staff_access_changed' | 'staff_access_removed'
  | 'order_placed' | 'order_received' | 'order_confirmed' | 'order_ready' | 'order_dispatched' | 'order_completed' | 'order_cancelled'
  | 'welcome' | 'review_received' | 'review_hidden' | 'listing_sold_out' | 'saved_price_drop' | 'saved_back_in_stock'
  | 'auction_outbid' | 'auction_won' | 'auction_sold' | 'auction_no_sale' | 'auction_cancelled' | 'auction_started'
  | 'payment_received' | 'payment_failed' | 'payout_sent' | 'refund_sent' | 'payout_details_changed'
  | 'live_started'
  | 'email_test';

const provider = () => (process.env.EMAIL_PROVIDER || 'acs').toLowerCase();

export function emailEnabled() {
  if (process.env.EMAIL_ENABLED !== 'true') return false;
  if (provider() === 'log') return process.env.NODE_ENV !== 'production';
  return provider() === 'acs' && Boolean(process.env.ACS_CONNECTION_STRING && process.env.EMAIL_FROM);
}

const webUrl = () => (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
/**
 * Optional second address for the website (PUBLIC_WEB_URL_ALT, e.g. the Railway copy). When set, every
 * email button that points at the website also gets a plain "open it here instead" link to the same page there.
 */
const altWebUrl = () => (process.env.PUBLIC_WEB_URL_ALT || '').replace(/\/$/, '');
function alternativeLink(href: string): string | null {
  const alt = altWebUrl();
  if (!alt || alt === webUrl() || !href.startsWith(webUrl())) return null;
  return `${alt}${href.slice(webUrl().length)}`;
}
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Queues an email. Never throws: a notification failing must not break the action that caused it. */
export async function queueEmail(database: Database, input: {
  to: string | null | undefined;
  template: EmailTemplate;
  params?: Params;
  userId?: string | null;
  preference?: Preference;
  /** Skip if an email with the same key was queued within this many minutes. */
  dedupe?: { key: string; minutes: number };
}) {
  // The same event goes to the person's notification list and, if they allow it, their phone.
  if (input.userId && !silentTemplates.has(input.template)) {
    const summary = summarizeEmail(input.template, input.params ?? {});
    await notifyUser(database, { userId: input.userId, kind: input.template, ...summary, dedupeMinutes: input.dedupe?.minutes });
  }
  try {
    if (!emailEnabled() || !input.to || !emailPattern.test(input.to)) return false;
    if (input.preference && input.userId) {
      const pref = await database.query(`SELECT ${input.preference} AS allowed FROM user_preferences WHERE user_id = $1`, [input.userId]);
      if (pref.rows[0] && pref.rows[0].allowed === false) return false;
    }
    if (input.dedupe) {
      const recent = await database.query(
        `SELECT 1 FROM email_outbox WHERE dedupe_key = $1 AND created_at > NOW() - make_interval(mins => $2) LIMIT 1`,
        [input.dedupe.key, input.dedupe.minutes],
      );
      if (recent.rowCount) return false;
    }
    await database.query(`
      INSERT INTO email_outbox (to_address, user_id, template, params, dedupe_key)
      VALUES ($1, $2, $3, $4, $5)
    `, [input.to.trim(), input.userId ?? null, input.template, JSON.stringify(input.params ?? {}), input.dedupe?.key ?? null]);
    return true;
  } catch (error) {
    console.error('Email could not be queued', (error as Error).message);
    return false;
  }
}

/* ---------- Templates ---------- */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
const firstName = (value: unknown) => text(value).trim().split(/\s+/)[0] || 'there';
const roleNames: Record<string, string> = {
  administrator: 'administrator', seller_reviewer: 'seller reviewer', customer_support: 'customer support',
  finance_operator: 'finance', fulfilment_operator: 'delivery and fulfilment', platform_operator: 'platform operations', auditor: 'auditor (view only)',
};
const roleList = (value: unknown) => text(value).split(',').filter(Boolean).map((role) => roleNames[role] ?? role).join(', ');
const orderUrl = (params: Params) => `${webUrl()}/orders/${encodeURIComponent(text(params.orderId))}`;
const date = (value: unknown) => {
  const parsed = new Date(text(value));
  return Number.isNaN(parsed.getTime()) ? text(value) : parsed.toLocaleString('en-ZM', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Lusaka' });
};

type Block = { p: string } | { button: { label: string; href: string } } | { quote: string };
type Rendered = { subject: string; blocks: Block[]; optional?: boolean };

function compose(template: EmailTemplate, params: Params): Rendered {
  const name = firstName(params.name);
  const ref = text(params.reference);
  const caseLink = `${webUrl()}/help/cases/${encodeURIComponent(ref)}`;
  switch (template) {
    case 'support_reply':
      return { subject: `Katondo replied to your request ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `${text(params.staffLabel) || 'Katondo'} replied to your request “${text(params.summary)}” (${ref}).` },
        { button: { label: 'Read and reply', href: caseLink } },
      ] };
    case 'support_resolved':
      return { subject: `We’ve made a decision on ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We’ve made a decision on your request “${text(params.summary)}” (${ref}). If you disagree, you can ask for a second look by a different member of staff.` },
        { button: { label: 'See the decision', href: caseLink } },
      ] };
    case 'support_received_anonymous':
      return { subject: `We received your request ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We received your request about your personal information. Your reference is ${ref}.` },
        { p: `We’ll reply to this email address within ${text(params.days) || '30'} days. We may first ask you to confirm who you are.` },
      ] };
    case 'support_reply_anonymous':
      return { subject: `About your request ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `${text(params.staffLabel) || 'Katondo'} replied about your request ${ref}:` },
        { quote: text(params.body) },
        { p: `To answer, reply to this email and keep ${ref} in the subject.` },
      ] };
    case 'support_resolved_anonymous':
      return { subject: `Decision on your request ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We’ve made a decision on your request ${ref}:` },
        { quote: text(params.body) },
        { p: `If you disagree, reply to this email and keep ${ref} in the subject.` },
      ] };
    case 'recovery_received':
      return { subject: `We received your account recovery request ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We received your request to recover your Katondo account. Your reference is ${ref}.` },
        { p: `To protect you, we wait at least ${text(params.holdHours) || '72'} hours before moving an account to a new email address, and two members of staff check every request. Someone from Katondo will contact you at this address. They’ll show their staff number, which you can check on Katondo’s Help page.` },
        { p: 'Katondo staff will never ask for your password.' },
      ] };
    case 'recovery_alert_old_email':
      return { subject: 'Someone asked to move your Katondo account', blocks: [
        { p: `Hi ${name},` },
        { p: `Someone has asked Katondo to move your account to a different email address, saying they can no longer use this one (reference ${ref}).` },
        { p: 'If that was you, you don’t need to do anything.' },
        { p: `If it wasn’t you, tell us before ${date(params.holdUntil)}: reply to this email, or sign in and open a help request. Your account stays as it is while we check.` },
        { button: { label: 'Open a help request', href: `${webUrl()}/help/new?category=account` } },
      ] };
    case 'new_message':
      return { optional: true, subject: `New message from ${firstName(params.senderName)} about ${text(params.listingTitle)}`, blocks: [
        { p: `Hi ${name},` },
        { p: `${firstName(params.senderName)} sent you a message about “${text(params.listingTitle)}”.` },
        { button: { label: 'Read and reply', href: `${webUrl()}/messages?c=${encodeURIComponent(text(params.conversationId))}` } },
        { p: 'Keep payments and personal details on Katondo until you’re sure the other person and the item are real.' },
      ] };
    case 'account_closing':
      return { subject: 'Your Katondo account is closing', blocks: [
        { p: `Hi ${name},` },
        { p: 'You asked us to close your Katondo account. Your profile, shop and listings are now hidden.' },
        { p: `If you change your mind, sign in and choose Restore my account before ${date(params.dueAt)}. After that we permanently remove your details.` },
        { button: { label: 'Restore my account', href: `${webUrl()}/account` } },
        { p: 'If you didn’t ask for this, sign in and restore your account straight away, then change your password.' },
      ] };
    case 'account_restored':
      return { subject: 'Welcome back to Katondo', blocks: [
        { p: `Hi ${name},` },
        { p: 'Your Katondo account is restored. Your profile, shop and listings are visible again.' },
        { p: 'If you didn’t do this, open a help request straight away.' },
      ] };
    case 'seller_application_received':
      return { subject: 'We received your seller application', blocks: [
        { p: `Hi ${name},` },
        { p: `Thanks for applying to sell on Katondo as “${text(params.shopName)}”. We check every application before a shop can go live, and we’ll email you when we’ve decided.` },
        { button: { label: 'Check your application', href: `${webUrl()}/sell` } },
      ] };
    case 'seller_contact_code':
      return { subject: 'Your Katondo confirmation code', blocks: [
        { p: `Hi ${name},` },
        { p: `Your code to confirm your seller application is ${text(params.code)}. It works for 15 minutes.` },
        { p: 'If you didn’t apply to sell on Katondo, ignore this email. Katondo staff never ask for this code.' },
      ] };
    case 'seller_review_ready': {
      const flagged = text(params.outcome) === 'needs_look';
      return { subject: flagged ? `Seller application needs a look: ${text(params.shopName)}` : `Seller application ready for review: ${text(params.shopName)}`, blocks: [
        { p: flagged
          ? `A seller application for “${text(params.shopName)}” (${text(params.sellerType)}, ${text(params.city)}) was checked automatically and was not moved to review. A person needs to look at it.`
          : `A seller application for “${text(params.shopName)}” (${text(params.sellerType)}, ${text(params.city)}) passed the automatic checks and was moved to review.` },
        ...(text(params.notes) ? [{ p: text(params.notes) }] : []),
        { p: 'Nothing is approved automatically. A member of staff decides.' },
        { button: { label: 'Open the seller applications', href: `${webUrl()}/admin` } },
      ] };
    }
    case 'seller_review_digest':
      return { subject: `${text(params.count)} seller application${text(params.count) === '1' ? '' : 's'} waiting more than 24 hours`, blocks: [
        { p: 'These applications have waited more than 24 hours for a decision:' },
        ...text(params.lines).split('\n').filter(Boolean).map((line) => ({ p: line })),
        { button: { label: 'Open the seller applications', href: `${webUrl()}/admin` } },
      ] };
    case 'staff_access_granted':
      return { subject: 'You’ve been added to the Katondo team', blocks: [
        { p: 'Hi,' },
        { p: `A Katondo administrator has given this email address staff access: ${roleList(params.roles)}.` },
        { p: 'Sign in to Katondo with this same email address, then open the staff workspace. If you don’t have a Katondo account yet, create one with this address first.' },
        { button: { label: 'Open the staff workspace', href: `${webUrl()}/admin` } },
        { p: 'If you weren’t expecting this, ignore this email and tell us by replying.' },
      ] };
    case 'staff_access_changed':
      return { subject: 'Your Katondo staff access has changed', blocks: [
        { p: 'Hi,' },
        { p: `Your Katondo staff roles are now: ${roleList(params.roles)}. The change applies the next time you open the staff workspace.` },
      ] };
    case 'staff_access_removed':
      return { subject: 'Your Katondo staff access has ended', blocks: [
        { p: 'Hi,' },
        { p: 'Your staff access to Katondo has been removed. You can still use Katondo as a customer with the same account.' },
        { p: 'If you think this is a mistake, speak to your manager.' },
      ] };
    case 'order_placed':
      return { subject: `Order ${ref} placed with ${text(params.sellerName)}`, blocks: [
        { p: `Hi ${name},` },
        { p: `Your order ${ref} for “${text(params.title)}” (${text(params.total)}) has gone to ${text(params.sellerName)}. They have 3 days to confirm it.` },
        { p: params.fulfilment === 'platform_delivery'
          ? 'Once they confirm, a Katondo driver will collect it and bring it to the address you gave. You’ll get a 6-digit code in the app to give the driver when it arrives.'
          : params.fulfilment === 'seller_delivery'
          ? 'They’ll deliver to the address you gave. Pay them directly when it arrives, once you’ve checked the item.'
          : 'You’ll collect it. Agree a time and place in Katondo messages, and pay them directly when you collect, once you’ve checked the item.' },
        { button: { label: 'See your order', href: orderUrl(params) } },
        { p: 'Don’t pay before you’re sure the seller and the item are real.' },
      ] };
    case 'order_received':
      return { subject: `New order ${ref} from ${firstName(params.buyerName)}`, blocks: [
        { p: `Hi ${name},` },
        { p: `${firstName(params.buyerName)} ordered “${text(params.title)}” (${text(params.total)}) for ${params.fulfilment === 'platform_delivery' ? 'delivery by a Katondo driver, who will come to collect it once you confirm. Have it ready and packed' : params.fulfilment === 'seller_delivery' ? 'delivery' : 'collection'}.` },
        { p: 'Confirm it within 3 days, or it’s cancelled automatically and the stock goes back on your listing.' },
        { button: { label: 'Confirm the order', href: orderUrl(params) } },
      ] };
    case 'order_confirmed':
      return { subject: `${text(params.sellerName)} confirmed order ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `${text(params.sellerName)} has confirmed your order ${ref} for “${text(params.title)}”.${params.fulfilment === 'platform_delivery' ? ' A Katondo driver will collect it and bring it to you.' : params.fulfilment === 'seller_delivery' ? ' They’ll let you know when it’s on its way.' : ' They’ll let you know when it’s ready to collect.'}` },
        { button: { label: 'See your order', href: orderUrl(params) } },
      ] };
    case 'order_ready':
      return { subject: `Order ${ref} is ready to collect`, blocks: [
        { p: `Hi ${name},` },
        { p: `“${text(params.title)}” is ready to collect from ${text(params.sellerName)}. Agree a time and place in Katondo messages. Meet somewhere public, check the item, then pay.` },
        { button: { label: 'See your order', href: orderUrl(params) } },
      ] };
    case 'order_dispatched':
      return { subject: `Order ${ref} is on its way`, blocks: [
        { p: `Hi ${name},` },
        { p: `${text(params.sellerName)} has sent “${text(params.title)}”. Check it when it arrives, then pay them directly and tap “I’ve received it”.` },
        { button: { label: 'See your order', href: orderUrl(params) } },
      ] };
    case 'order_completed':
      return { subject: `Order ${ref} is complete`, blocks: [
        { p: `Hi ${name},` },
        { p: `Order ${ref} for “${text(params.title)}” is complete.${params.reviews === 'yes' ? ` You can leave a review for the ${params.role === 'buyer' ? 'seller' : 'buyer'} within 14 days.` : ''}` },
        { button: params.reviews === 'yes' ? { label: 'Leave a review', href: `${orderUrl(params)}/review` } : { label: 'See the order', href: orderUrl(params) } },
        { p: 'If something isn’t right, open a help request from the order page.' },
      ] };
    case 'order_cancelled':
      return { subject: `Order ${ref} was cancelled`, blocks: [
        { p: `Hi ${name},` },
        { p: `Order ${ref} for “${text(params.title)}” was cancelled${params.cancelledBy === 'buyer' ? ' by the buyer' : params.cancelledBy === 'seller' ? ' by the seller' : ''}.` },
        ...(params.reason ? [{ quote: text(params.reason) }] : []),
        { button: { label: 'See the order', href: orderUrl(params) } },
      ] };
    case 'welcome':
      return { subject: 'Welcome to Katondo', blocks: [
        { p: `Hi ${name},` },
        { p: 'Welcome to Katondo, Zambia’s marketplace for buying and selling almost anything.' },
        { p: 'Browse and buy from local sellers, save items for later, follow shops you like, and message sellers before you buy. To sell, apply from the Sell page: we check every seller before their shop goes live.' },
        { button: { label: 'Start browsing', href: `${webUrl()}/browse` } },
        { p: 'Pay sellers only when you’ve seen the item, and keep conversations on Katondo.' },
      ] };
    case 'review_received':
      return { subject: `${firstName(params.from)} reviewed your order`, blocks: [
        { p: `Hi ${name},` },
        { p: params.bothDone === 'yes'
          ? `${firstName(params.from)} has reviewed your order for “${text(params.title)}”. You’ve both reviewed, so both reviews are now visible.`
          : `${firstName(params.from)} has reviewed your order for “${text(params.title)}”. Leave your review within 14 days. Both reviews are shown together once you’ve both reviewed, or when the 14 days are up.` },
        { button: { label: params.bothDone === 'yes' ? 'See the order' : 'Leave your review', href: params.bothDone === 'yes' ? orderUrl(params) : `${orderUrl(params)}/review` } },
      ] };
    case 'review_hidden':
      return { subject: 'Your review was hidden', blocks: [
        { p: 'Hi,' },
        { p: `Katondo staff hid your review of “${text(params.title)}” because it didn’t follow our rules:` },
        { quote: text(params.reason) },
        { p: 'If you think this was a mistake, open a help request and a different member of staff will look again.' },
        { button: { label: 'Open a help request', href: `${webUrl()}/help/new` } },
      ] };
    case 'listing_sold_out':
      return { subject: `“${text(params.title)}” is sold out`, blocks: [
        { p: `Hi ${name},` },
        { p: `The last “${text(params.title)}” has just been ordered, so it’s now hidden from browsing. If you have more, update the stock and it shows again; people who saved it are told it’s back.` },
        { button: { label: 'Update your listings', href: `${webUrl()}/sell/listings` } },
      ] };
    case 'saved_price_drop':
      return { optional: true, subject: `Price drop: ${text(params.title)}`, blocks: [
        { p: 'Hi,' },
        { p: `“${text(params.title)}”, which you saved, is now ${text(params.price)} (was ${text(params.was)}).` },
        { button: { label: 'See the item', href: `${webUrl()}/listing/${encodeURIComponent(text(params.listingId))}` } },
      ] };
    case 'saved_back_in_stock':
      return { optional: true, subject: `Back in stock: ${text(params.title)}`, blocks: [
        { p: 'Hi,' },
        { p: `“${text(params.title)}”, which you saved, is available again at ${text(params.price)}.` },
        { button: { label: 'See the item', href: `${webUrl()}/listing/${encodeURIComponent(text(params.listingId))}` } },
      ] };
    case 'auction_outbid':
      return { optional: true, subject: `You’ve been outbid on “${text(params.title)}”`, blocks: [
        { p: 'Hi,' },
        { p: `Someone bid ${text(params.amount)} on “${text(params.title)}”. The auction ends ${date(params.endsAt)}.` },
        { button: { label: 'Bid again', href: `${webUrl()}/auctions/${encodeURIComponent(text(params.auctionId))}` } },
      ] };
    case 'auction_won':
      return { subject: `You won “${text(params.title)}”`, blocks: [
        { p: `Hi ${name},` },
        { p: `Your bid of ${text(params.amount)} won “${text(params.title)}”. We’ve made an order (${ref}) with ${text(params.sellerName)}. ${text(params.paymentNote)}` },
        { p: 'Arrange collection with the seller in Katondo messages, and meet somewhere public.' },
        { button: { label: 'See your order', href: orderUrl(params) } },
      ] };
    case 'auction_sold':
      return { subject: `Sold at auction: “${text(params.title)}”`, blocks: [
        { p: `Hi ${name},` },
        { p: `“${text(params.title)}” sold for ${text(params.amount)} to ${text(params.buyerName)}. The order is ${ref}. ${text(params.paymentNote)}` },
        { button: { label: 'See the order', href: orderUrl(params) } },
      ] };
    case 'auction_no_sale':
      return { subject: `Your auction for “${text(params.title)}” has ended`, blocks: [
        { p: `Hi ${name},` },
        { p: params.reason === 'reserve_not_met' ? `The highest bid, ${text(params.amount)}, was below your reserve, so the item didn’t sell. You can message the top bidder or run the auction again.` : 'Nobody bid this time. You can run the auction again, perhaps with a lower starting bid.' },
        { button: { label: 'Your listings', href: `${webUrl()}/sell/listings` } },
      ] };
    case 'auction_cancelled':
      return { subject: `Auction cancelled: “${text(params.title)}”`, blocks: [
        { p: 'Hi,' },
        { p: `The auction for “${text(params.title)}” was cancelled${params.reason ? `: ${text(params.reason)}` : '.'} Your bid no longer counts.` },
        { button: { label: 'See other auctions', href: `${webUrl()}/auctions` } },
      ] };
    case 'auction_started':
      return { optional: true, subject: `Auction now live: “${text(params.title)}”`, blocks: [
        { p: 'Hi,' },
        { p: `${text(params.sellerName)}, a shop you follow, has started an auction for “${text(params.title)}”. Bidding starts at ${text(params.amount)} and ends ${date(params.endsAt)}.` },
        { button: { label: 'Watch and bid', href: `${webUrl()}/auctions/${encodeURIComponent(text(params.auctionId))}` } },
      ] };
    case 'live_started':
      return { optional: true, subject: `${text(params.sellerName)} is live now`, blocks: [
        { p: 'Hi,' },
        { p: `${text(params.sellerName)}, a shop you follow, has started a live video: “${text(params.title)}”.` },
        { button: { label: 'Watch now', href: `${webUrl()}/live/${encodeURIComponent(text(params.streamId))}` } },
      ] };
    case 'payment_received':
      return { subject: `Payment received for ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We’ve received ${text(params.amount)} for order ${ref} (“${text(params.title)}”). ${params.role === 'seller' ? 'Katondo holds it and pays you, less the commission, once the buyer confirms they have the item.' : 'Katondo holds it and pays the seller once you confirm you have the item.'}` },
        { button: { label: 'See the order', href: orderUrl(params) } },
      ] };
    case 'payment_failed':
      return { subject: `Payment didn’t go through for ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `Your payment of ${text(params.amount)} for order ${ref} didn’t go through${params.reason ? ` (${text(params.reason)})` : ''}. No money was taken. You can try again from the order.` },
        { button: { label: 'Try again', href: orderUrl(params) } },
      ] };
    case 'payout_sent':
      return { subject: `We’ve paid you ${text(params.amount)}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We’ve sent ${text(params.amount)} to ${text(params.destination)} for order ${ref}, after a ${text(params.commission)} commission.` },
        { button: { label: 'See your sales', href: `${webUrl()}/sell/orders` } },
      ] };
    case 'refund_sent':
      return { subject: `Refund for ${ref}`, blocks: [
        { p: `Hi ${name},` },
        { p: `We’ve refunded ${text(params.amount)} to ${text(params.destination)} for order ${ref}. It can take a few minutes to show.` },
        { button: { label: 'See the order', href: orderUrl(params) } },
      ] };
    case 'payout_details_changed':
      return { subject: 'Your payout number was changed', blocks: [
        { p: `Hi ${name},` },
        { p: `The mobile money number Katondo pays your sales to was just changed to ${text(params.destination)}.` },
        { p: 'If you didn’t do this, open a help request straight away and change your password. Katondo will never ask for your PIN.' },
        { button: { label: 'Get help', href: `${webUrl()}/help/new?category=account` } },
      ] };
    case 'email_test':
      return { subject: 'Katondo email is working', blocks: [
        { p: 'This is a test from Katondo’s email system. If you can read it, emails from Katondo are being delivered.' },
        { p: `Sent from ${text(params.from)} at ${date(params.at)}.` },
      ] };
    case 'seller_application_approved':
      return { subject: 'You’re approved to sell on Katondo', blocks: [
        { p: `Hi ${name},` },
        { p: `Good news: your shop “${text(params.shopName)}” is approved. You can now publish listings on Katondo.` },
        { button: { label: 'Create a listing', href: `${webUrl()}/sell/studio` } },
        { p: 'Describe items honestly, use real photos, and keep payments and conversations on Katondo where you can.' },
      ] };
    case 'seller_application_rejected':
      return { subject: 'About your seller application', blocks: [
        { p: `Hi ${name},` },
        { p: `We can’t approve your application to sell as “${text(params.shopName)}” at the moment.` },
        { quote: text(params.reason) },
        { p: 'If you think we got this wrong, open a help request and choose “A decision about my shop”. A different member of staff will look again.' },
        { button: { label: 'Open a help request', href: `${webUrl()}/help/new?category=seller_decision` } },
      ] };
  }
}

const footerText = (optional?: boolean) => [
  'Katondo staff will never ask for your password, PIN or card number.',
  optional ? `Choose which emails you get: ${webUrl()}/account` : '',
  'Katondo.zm Marketplace, Lusaka, Zambia.',
].filter(Boolean).join('\n');

/** Templates that never become in-app notifications (sent to people without an account, or tests). */
const silentTemplates = new Set<EmailTemplate>(['seller_contact_code', 'support_received_anonymous', 'support_reply_anonymous', 'support_resolved_anonymous', 'recovery_received', 'recovery_alert_old_email', 'email_test']);

/** A one-line version of an email for a notification: its subject, its first real sentence and where its button goes. */
export function summarizeEmail(template: EmailTemplate, params: Params) {
  const { subject, blocks } = compose(template, params);
  const sentence = blocks.find((block): block is { p: string } => 'p' in block && !/^(Hi|Hello|Dear)\b/.test(block.p));
  const button = blocks.find((block): block is { button: { label: string; href: string } } => 'button' in block);
  const href = button?.button.href ?? '';
  const url = href.startsWith(webUrl()) ? href.slice(webUrl().length) || '/' : null;
  return { title: subject, body: sentence?.p ?? null, url };
}

export function renderEmail(template: EmailTemplate, params: Params) {
  const { subject, blocks, optional } = compose(template, params);
  const plainText = [
    ...blocks.map((block) => {
      if ('p' in block) return block.p;
      if ('quote' in block) return block.quote.split('\n').map((line) => `> ${line}`).join('\n');
      const alt = alternativeLink(block.button.href);
      return `${block.button.label}: ${block.button.href}${alt ? `\nLink not working? Open it here instead: ${alt}` : ''}`;
    }),
    '—',
    footerText(optional),
  ].join('\n\n');
  const body = blocks.map((block) => {
    if ('p' in block) return `<p style="margin:0 0 16px">${escapeHtml(block.p)}</p>`;
    if ('quote' in block) return `<div style="margin:0 0 16px;padding:14px 16px;border-left:3px solid #0f7a55;background:#f1f6f3;border-radius:6px;white-space:pre-wrap">${escapeHtml(block.quote)}</div>`;
    const alt = alternativeLink(block.button.href);
    const button = `<p style="margin:8px 0 ${alt ? '8px' : '20px'}"><a href="${escapeHtml(block.button.href)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#0f7a55;color:#ffffff;font-weight:600;text-decoration:none">${escapeHtml(block.button.label)}</a></p>`;
    return alt ? `${button}<p style="margin:0 0 20px;font-size:13px;color:#5d6f66">Link not working? <a href="${escapeHtml(alt)}" style="color:#0f7a55">Open it here instead</a>.</p>` : button;
  }).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f4f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#10231a;font-size:16px;line-height:1.55">
<div style="max-width:520px;margin:0 auto">
<p style="margin:0 0 18px;font-size:22px;font-weight:800;letter-spacing:-0.5px;color:#0f7a55">katondo<span style="color:#f2631c">•</span></p>
<div style="background:#ffffff;border:1px solid #dfe7e2;border-radius:16px;padding:28px 24px">${body}</div>
<p style="margin:18px 4px 0;font-size:12px;line-height:1.6;color:#5d6f66">${footerText(optional).split('\n').map((line) => escapeHtml(line).replace(/(https?:\/\/\S+)/g, '<a href="$1" style="color:#0f7a55">$1</a>')).join('<br>')}</p>
</div></body></html>`;
  return { subject, plainText, html };
}

/* ---------- Sending ---------- */

let acsClient: EmailClient | null = null;

async function send(to: string, rendered: ReturnType<typeof renderEmail>): Promise<string> {
  if (provider() === 'log') {
    const [user, domain] = to.split('@');
    console.log(`[email] ${rendered.subject} → ${user.slice(0, 2)}***@${domain}`);
    return `log-${Date.now()}`;
  }
  acsClient ??= new EmailClient(process.env.ACS_CONNECTION_STRING!);
  const replyTo = process.env.EMAIL_REPLY_TO;
  const poller = await acsClient.beginSend({
    senderAddress: process.env.EMAIL_FROM!,
    content: { subject: rendered.subject, plainText: rendered.plainText, html: rendered.html },
    recipients: { to: [{ address: to }] },
    ...(replyTo ? { replyTo: [{ address: replyTo }] } : {}),
    disableUserEngagementTracking: true,
  });
  const result = await poller.pollUntilDone();
  if (result.status !== 'Succeeded') throw new Error(`Email provider status ${result.status}${result.error?.message ? `: ${result.error.message}` : ''}`);
  return result.id;
}

const retryMinutes = [1, 5, 15, 60, 180];

/** Sends due emails. Safe to run on several servers at once (rows are locked while sending). */
export async function sendDueEmails(pool: Pool, batchSize = 10) {
  if (!emailEnabled()) return 0;
  // Rows stuck in "sending" (for example after a restart) go back in the queue.
  await pool.query(`UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND locked_at < NOW() - INTERVAL '10 minutes'`);
  const claimed = await pool.query(`
    UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, locked_at = NOW()
    WHERE id IN (
      SELECT id FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= NOW()
      ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED
    )
    RETURNING id, to_address, template, params, attempts
  `, [batchSize]);
  let sent = 0;
  for (const row of claimed.rows) {
    try {
      const messageId = await send(row.to_address, renderEmail(row.template, row.params ?? {}));
      await pool.query(`UPDATE email_outbox SET status = 'sent', sent_at = NOW(), provider_message_id = $2, last_error = NULL, locked_at = NULL WHERE id = $1`, [row.id, messageId]);
      sent += 1;
    } catch (error) {
      const message = String((error as Error).message || error).slice(0, 500);
      const giveUp = row.attempts > retryMinutes.length;
      await pool.query(`
        UPDATE email_outbox SET status = $2, last_error = $3, locked_at = NULL,
          next_attempt_at = NOW() + make_interval(mins => $4)
        WHERE id = $1
      `, [row.id, giveUp ? 'failed' : 'queued', message, retryMinutes[Math.min(row.attempts - 1, retryMinutes.length - 1)]]);
      console.error(`Email ${row.id} failed (attempt ${row.attempts})`, message);
    }
  }
  return sent;
}

/** Sent emails are deleted after 30 days, failed and cancelled ones after 90. */
export async function purgeOldEmails(pool: Pool) {
  const result = await pool.query(`
    DELETE FROM email_outbox
    WHERE (status = 'sent' AND created_at < NOW() - INTERVAL '30 days')
       OR (status IN ('failed', 'cancelled') AND created_at < NOW() - INTERVAL '90 days')
  `);
  return result.rowCount ?? 0;
}

/** Starts the background sender. */
export function startEmailWorker(pool: Pool) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      while ((await sendDueEmails(pool)) === 10) { /* keep going while there's a backlog */ }
    } catch (error) {
      console.error('Email worker failed', (error as Error).message);
    } finally {
      running = false;
    }
  };
  setInterval(tick, Number(process.env.EMAIL_WORKER_INTERVAL_MS) || 20_000).unref();
  setInterval(() => { purgeOldEmails(pool).catch(() => undefined); }, 24 * 3_600_000).unref();
  void purgeOldEmails(pool).catch(() => undefined);
  if (emailEnabled()) console.log(`Email notifications on (${provider()}).`);
  // One-off check: EMAIL_TEST_TO=<address> sends a single test email (at most once a day). Remove the variable afterwards.
  const testTo = process.env.EMAIL_TEST_TO;
  if (testTo && emailEnabled()) {
    void queueEmail(pool, { to: testTo, template: 'email_test', params: { from: process.env.EMAIL_FROM, at: new Date().toISOString() }, dedupe: { key: `email-test:${testTo.toLowerCase()}`, minutes: 1440 } })
      .then((queued) => console.log(queued ? 'Test email queued.' : 'Test email not queued (already sent in the last day, or the address is invalid).'));
  }
}
