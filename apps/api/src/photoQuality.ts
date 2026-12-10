import sharp from 'sharp';

/**
 * A quick, model-free check of a listing photo: too small, blurry, too dark, too bright or washed out.
 * It only advises the seller ("retake this one"); it never blocks an upload.
 *
 * The thresholds are starting values worked out on test images. Tune them on real phone photos from
 * Zambian sellers (see tests/photoQuality.test.ts) before relying on them.
 */

export interface PhotoQuality {
  width: number;
  height: number;
  sharpness: number;      // variance of edges on a 512 px copy; higher is sharper
  brightness: number;     // 0 (black) to 255 (white)
  contrast: number;       // spread between dark and light areas, 0 to 255
  warnings: Array<'too_small' | 'blurry' | 'too_dark' | 'too_bright' | 'low_contrast'>;
  messages: string[];
}

export const photoThresholds = { minShortSide: 600, minSharpness: 60, minBrightness: 55, maxBrightness: 215, minContrast: 60 };

const text: Record<PhotoQuality['warnings'][number], string> = {
  too_small: 'This photo is small. A bigger photo shows more detail.',
  blurry: 'This photo looks blurry. Hold the phone steady and tap the item to focus.',
  too_dark: 'This photo is dark. Take it near a window or in daylight.',
  too_bright: 'This photo is too bright. Move out of direct sunlight.',
  low_contrast: 'This photo looks flat. Use a plain background so the item stands out.',
};

export async function assessPhoto(buffer: Buffer): Promise<PhotoQuality> {
  const base = sharp(buffer, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate();
  const meta = await base.clone().metadata();
  const upright = await base.clone().toBuffer({ resolveWithObject: true });
  const width = upright.info.width; const height = upright.info.height;

  const side = 512;
  const { data, info } = await sharp(upright.data).resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width; const h = info.height;
  let sum = 0;
  const histogram = new Array<number>(256).fill(0);
  for (let i = 0; i < data.length; i++) { sum += data[i]; histogram[data[i]]++; }
  const brightness = sum / data.length;

  // Spread between the darkest 5% and lightest 5% of pixels.
  const percentile = (fraction: number) => { let seen = 0; const target = data.length * fraction; for (let v = 0; v < 256; v++) { seen += histogram[v]; if (seen >= target) return v; } return 255; };
  const contrast = percentile(0.95) - percentile(0.05);

  // Laplacian variance: how much edge detail there is.
  let lapSum = 0; let lapSq = 0; let count = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      lapSum += lap; lapSq += lap * lap; count++;
    }
  }
  const mean = count ? lapSum / count : 0;
  const sharpness = count ? lapSq / count - mean * mean : 0;

  const warnings: PhotoQuality['warnings'] = [];
  if (Math.min(width, height) < photoThresholds.minShortSide) warnings.push('too_small');
  if (sharpness < photoThresholds.minSharpness) warnings.push('blurry');
  if (brightness < photoThresholds.minBrightness) warnings.push('too_dark');
  if (brightness > photoThresholds.maxBrightness) warnings.push('too_bright');
  if (contrast < photoThresholds.minContrast && !warnings.includes('too_dark') && !warnings.includes('too_bright')) warnings.push('low_contrast');
  void meta;
  return { width, height, sharpness: Math.round(sharpness * 10) / 10, brightness: Math.round(brightness), contrast, warnings, messages: warnings.map((key) => text[key]) };
}
