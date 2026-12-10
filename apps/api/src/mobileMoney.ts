/**
 * Reads a mobile-money confirmation text (MTN MoMo, Airtel Money, Zamtel Kwacha), or text copied from
 * a payment screenshot, into amount, reference, who it came from, and balance.
 *
 * This only READS a message. It never decides that something was paid. A person (or the payment
 * provider's own record) must confirm before any money or order is released. People can type or forge
 * a message, so `matchesExpected` says "looks consistent", never "paid".
 *
 * The wording of each network's text changes over time and is not published. The patterns below are
 * deliberately loose and the result carries `issues` for anything it could not read. Add real
 * samples to tests/mobileMoney.test.ts whenever a new wording turns up.
 */

export type MomoNetwork = 'mtn' | 'airtel' | 'zamtel';
export type MomoKind = 'received' | 'sent' | 'unknown';

export interface ParsedMomo {
  network: MomoNetwork | null;
  kind: MomoKind;
  amountMinor: number | null;
  currency: 'ZMW';
  reference: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;   // 260XXXXXXXXX
  balanceMinor: number | null;
  /** 0 to 1: how many of amount, reference, counterparty and direction were read. */
  confidence: number;
  issues: string[];
}

const MAX_LENGTH = 1000;
const money = '(?:ZMW|ZMK|ZK|K)\\s?([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)(?![0-9])';

function toMinor(text: string | undefined): number | null {
  if (!text) return null;
  const value = Number(text.replace(/,/g, ''));
  if (!Number.isFinite(value) || value < 0 || value > 10_000_000) return null;
  return Math.round(value * 100);
}

/** 0971234567, 971234567, +260971234567, 260 97 123 4567 → 260971234567; anything else → null. */
export function normaliseZambianPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '');
  const local = digits.startsWith('260') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[79]\d{8}$/.test(local) ? `260${local}` : null;
}

function networkFrom(text: string): MomoNetwork | null {
  if (/\bairtel\b/i.test(text)) return 'airtel';
  if (/\bmtn\b|\bmomo\b/i.test(text)) return 'mtn';
  if (/\bzamtel\b|\bkwacha\b/i.test(text)) return 'zamtel';
  return null;
}

export function parseMobileMoneyMessage(input: string): ParsedMomo {
  const issues: string[] = [];
  const text = String(input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
  const result: ParsedMomo = { network: null, kind: 'unknown', amountMinor: null, currency: 'ZMW', reference: null, counterpartyName: null, counterpartyPhone: null, balanceMinor: null, confidence: 0, issues };
  if (!text) { issues.push('The message is empty.'); return result; }

  result.network = networkFrom(text);

  // Direction.
  const received = /\b(received|credited|deposit(?:ed)?|payment from|paid you)\b/i.test(text);
  const sent = /\b(sent|paid to|payment to|transferred|withdrawn|debited)\b/i.test(text);
  if (received && !sent) result.kind = 'received';
  else if (sent && !received) result.kind = 'sent';
  else if (received && sent) issues.push('The message mentions both receiving and sending.');

  // Balance first, so it is never mistaken for the amount.
  const balance = new RegExp(`\\b(?:new\\s+)?(?:balance|bal)\\b(?:\\s+is)?[^0-9A-Za-z]{0,12}${money}`, 'i').exec(text);
  if (balance) result.balanceMinor = toMinor(balance[1]);
  const withoutBalance = balance ? text.replace(balance[0], ' ') : text;

  // Amount: the first money figure that is not a fee or charge.
  const amounts: Array<{ value: number; index: number }> = [];
  for (const match of withoutBalance.matchAll(new RegExp(money, 'gi'))) {
    const before = withoutBalance.slice(Math.max(0, match.index! - 14), match.index).toLowerCase();
    if (/(fee|charge|tax|levy)\W*$/.test(before)) continue;
    const value = toMinor(match[1]);
    if (value !== null) amounts.push({ value, index: match.index! });
  }
  if (amounts.length === 0) issues.push('No amount found.');
  else {
    result.amountMinor = amounts[0].value;
    if (new Set(amounts.map((a) => a.value)).size > 1) issues.push('More than one amount in the message; the first was used.');
  }

  // Reference: Transaction ID, Trans ID, TID, Ref, Reference, Financial Transaction Id.
  const reference = /\b(?:financial\s+transaction\s+id|transaction\s+id|trans(?:action)?\.?\s*id|txn\s*id|tid|ref(?:erence)?(?:\s*(?:no|number))?)\b[\s:#.=-]*([A-Za-z0-9][A-Za-z0-9._-]{4,39})/i.exec(text);
  if (reference) result.reference = reference[1].replace(/[.\-_]+$/, '').toUpperCase();
  else issues.push('No reference found.');

  // Counterparty phone: the first Zambian-looking number.
  for (const match of text.matchAll(/(?:\+?260[\s-]?|0)?[79][\d\s-]{7,10}\d/g)) {
    const phone = normaliseZambianPhone(match[0]);
    if (phone) { result.counterpartyPhone = phone; break; }
  }
  // Counterparty name: capitalised words after "from" or "to".
  const name = /\b(?:from|to)\s+((?:[A-Z][A-Za-z'’-]+)(?:\s+[A-Z][A-Za-z'’-]+){0,3})(?=\s*(?:\(|\d|\.|,|on\b|at\b|ref|trans|$))/.exec(text);
  if (name && !/^(?:Your|The|Airtel|MTN|Zamtel|Katondo)$/i.test(name[1])) result.counterpartyName = name[1].trim();

  const found = [result.amountMinor !== null, result.reference !== null, result.counterpartyPhone !== null || result.counterpartyName !== null, result.kind !== 'unknown'];
  result.confidence = Math.round((found.filter(Boolean).length / found.length) * 100) / 100;
  if (!result.network) issues.push('The network could not be told from the wording.');
  return result;
}

export interface ExpectedPayment { amountMinor: number; phone?: string | null; reference?: string | null }

/**
 * Checks a parsed message against what the system expects. A true answer means "consistent with the
 * expected payment", and a person still confirms. Reasons list every difference.
 */
export function matchesExpected(parsed: ParsedMomo, expected: ExpectedPayment): { consistent: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (parsed.kind === 'sent') reasons.push('The message is about money sent, not received.');
  if (parsed.amountMinor === null) reasons.push('The amount could not be read.');
  else if (parsed.amountMinor !== expected.amountMinor) reasons.push(`The amount differs (message ${(parsed.amountMinor / 100).toFixed(2)}, expected ${(expected.amountMinor / 100).toFixed(2)}).`);
  if (expected.phone) {
    const wanted = normaliseZambianPhone(expected.phone);
    if (parsed.counterpartyPhone && wanted && parsed.counterpartyPhone !== wanted) reasons.push('The sender’s number is different.');
  }
  if (expected.reference && parsed.reference && parsed.reference !== expected.reference.toUpperCase()) reasons.push('The reference is different.');
  if (!parsed.reference) reasons.push('There is no reference to check against the provider’s record.');
  return { consistent: reasons.length === 0, reasons };
}
