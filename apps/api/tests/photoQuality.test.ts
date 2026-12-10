import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { assessPhoto } from '../src/photoQuality.js';

// Synthetic textured image (no real photos available): random blocks and lines, like a busy scene.
function scene(w: number, h: number, base = 128, spread = 90) {
  const raw = Buffer.alloc(w * h * 3); let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
    const v = Math.max(0, Math.min(255, base + (rnd() - 0.5) * 2 * spread)); const c = [v, v * (0.8 + rnd() * 0.4), v * (0.8 + rnd() * 0.4)];
    for (let y = by; y < Math.min(h, by + 8); y++) for (let x = bx; x < Math.min(w, bx + 8); x++) { const i = (y * w + x) * 3; raw[i] = c[0]; raw[i + 1] = Math.min(255, c[1]); raw[i + 2] = Math.min(255, c[2]); }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } });
}
const jpeg = (s: sharp.Sharp) => s.jpeg({ quality: 90 }).toBuffer();

test('a sharp, well-lit, large photo has no warnings', async () => {
  const q = await assessPhoto(await jpeg(scene(1600, 1200)));
  assert.deepEqual(q.warnings, [], JSON.stringify(q));
});
test('a blurred copy is flagged blurry', async () => {
  const q = await assessPhoto(await jpeg(scene(1600, 1200).blur(14)));
  assert.ok(q.warnings.includes('blurry'), JSON.stringify(q));
});
test('dark and bright photos', async () => {
  assert.ok((await assessPhoto(await jpeg(scene(1600, 1200, 25, 20)))).warnings.includes('too_dark'));
  assert.ok((await assessPhoto(await jpeg(scene(1600, 1200, 245, 10)))).warnings.includes('too_bright'));
});
test('small photo and flat photo', async () => {
  assert.ok((await assessPhoto(await jpeg(scene(400, 300)))).warnings.includes('too_small'));
  assert.ok((await assessPhoto(await jpeg(scene(1600, 1200, 128, 8)))).warnings.includes('low_contrast'));
});
test('rotated phone photo is judged upright, and non-images throw', async () => {
  const q = await assessPhoto(await scene(1200, 1600).jpeg().withMetadata({ orientation: 6 }).toBuffer());
  assert.equal(q.width, 1600); assert.equal(q.height, 1200);
  await assert.rejects(assessPhoto(Buffer.from('not an image')));
});
