import { test } from 'node:test';
import assert from 'node:assert/strict';

test('email buttons get a second link when PUBLIC_WEB_URL_ALT is set, and none otherwise', async () => {
  process.env.PUBLIC_WEB_URL = 'https://katondo.netlify.app';
  const { renderEmail } = await import('../src/email.js');
  delete process.env.PUBLIC_WEB_URL_ALT;
  const plain = renderEmail('welcome', { name: 'Francis' } as never);
  assert.ok(plain.html.includes('https://katondo.netlify.app/browse'));
  assert.ok(!plain.html.includes('Open it here instead'));

  process.env.PUBLIC_WEB_URL_ALT = 'https://katondoweb-production.up.railway.app/';
  const both = renderEmail('welcome', { name: 'Francis' } as never);
  assert.ok(both.html.includes('href="https://katondo.netlify.app/browse"'), 'main button keeps the Netlify address');
  assert.ok(both.html.includes('href="https://katondoweb-production.up.railway.app/browse"'), 'second link goes to the same page on Railway');
  assert.ok(both.plainText.includes('Open it here instead: https://katondoweb-production.up.railway.app/browse'));
});
