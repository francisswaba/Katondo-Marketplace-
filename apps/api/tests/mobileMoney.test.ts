import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesExpected, normaliseZambianPhone, parseMobileMoneyMessage } from '../src/mobileMoney.js';

// Wordings below are best guesses at each network's style, not captured messages. Add real ones as they turn up.
const mtn = 'You have received K250.00 from JOHN BANDA 0961234567. Transaction ID: 12345678901. Your new balance is K1,320.50.';
const airtel = 'Trans ID: MP241210.1234.A12345. You have received ZMW 250.00 from 0971234567 Mary Phiri. Airtel Money balance ZMW 1,250.00.';
const zamtel = 'Zamtel Kwacha: Confirmed. K250.00 received from 0951234567 on 10/12/2026 14:32. Ref 98765432. Balance K300.00.';

test('MTN style message', () => {
  const r = parseMobileMoneyMessage(mtn);
  assert.equal(r.amountMinor, 25000); assert.equal(r.balanceMinor, 132050);
  assert.equal(r.kind, 'received'); assert.equal(r.reference, '12345678901');
  assert.equal(r.counterpartyPhone, '260961234567'); assert.equal(r.counterpartyName, 'JOHN BANDA'); 
});
test('Airtel style message', () => {
  const r = parseMobileMoneyMessage(airtel);
  assert.equal(r.network, 'airtel'); assert.equal(r.amountMinor, 25000); assert.equal(r.balanceMinor, 125000);
  assert.equal(r.reference, 'MP241210.1234.A12345'); assert.equal(r.counterpartyPhone, '260971234567'); assert.equal(r.kind, 'received');
});
test('Zamtel style message', () => {
  const r = parseMobileMoneyMessage(zamtel);
  assert.equal(r.network, 'zamtel'); assert.equal(r.amountMinor, 25000); assert.equal(r.reference, '98765432'); assert.equal(r.balanceMinor, 30000);
  assert.equal(r.counterpartyPhone, '260951234567');
});
test('balance is never taken as the amount, and fees are skipped', () => {
  const r = parseMobileMoneyMessage('You have sent K100.00 to Jane Zulu 0977000111. Fee K2.50. Ref AB12CD34. Balance K9,000.00');
  assert.equal(r.amountMinor, 10000); assert.equal(r.kind, 'sent'); assert.equal(r.balanceMinor, 900000);
});
test('thousands, plain digits and ZK prefix', () => {
  assert.equal(parseMobileMoneyMessage('Received ZK 1,250.5 Ref ABCDE12345').amountMinor, 125050);
  assert.equal(parseMobileMoneyMessage('Received K300 Ref ABCDE12345').amountMinor, 30000);
});
test('junk and empty input do not crash and report issues', () => {
  for (const text of ['', '   ', 'hello there', 'K', '🙂'.repeat(5000), 'Received K99999999999 Ref XYZ12345']) {
    const r = parseMobileMoneyMessage(text);
    assert.ok(r.confidence >= 0 && r.confidence <= 1);
    assert.ok(Array.isArray(r.issues));
  }
  assert.equal(parseMobileMoneyMessage('hello there').amountMinor, null);
  assert.equal(parseMobileMoneyMessage('Received K99999999999 Ref XYZ12345').amountMinor, null); // absurd amounts are refused
});
test('phone normalisation', () => {
  assert.equal(normaliseZambianPhone('0971 234 567'), '260971234567');
  assert.equal(normaliseZambianPhone('+260 96 123 4567'), '260961234567');
  assert.equal(normaliseZambianPhone('123'), null);
  assert.equal(normaliseZambianPhone('0811234567'), null);
});
test('matchesExpected: consistent, wrong amount, wrong sender, sent not received', () => {
  const r = parseMobileMoneyMessage(mtn);
  assert.equal(matchesExpected(r, { amountMinor: 25000, phone: '0961234567' }).consistent, true);
  assert.equal(matchesExpected(r, { amountMinor: 30000 }).consistent, false);
  assert.match(matchesExpected(r, { amountMinor: 25000, phone: '0977000111' }).reasons.join(' '), /number is different/);
  assert.equal(matchesExpected(parseMobileMoneyMessage('You have sent K250.00 to X Y 0961234567 Ref ABCDE12345'), { amountMinor: 25000 }).consistent, false);
  assert.equal(matchesExpected(parseMobileMoneyMessage('Received K250.00 from 0961234567'), { amountMinor: 25000 }).consistent, false); // no reference
});
