/**
 * Statistics for A/B experiments. Pure functions, no database, so they can be tested.
 *
 * Every metric is a yes/no per visitor ("did this person place an order after seeing
 * the variant?"), compared with a two-proportion z-test. The thresholds are the usual
 * ones: 95% confidence, 80% power. With more than one non-control variant the
 * significance level is split between them (Bonferroni), so adding variants doesn't
 * quietly raise the chance of a false win.
 */

/** Standard normal cumulative distribution (Abramowitz and Stegun 7.1.26 via erf). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Inverse normal (Acklam's approximation; good to about 1e-9). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError('p must be between 0 and 1');
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5; const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Natural log of the gamma function (Lanczos). */
function logGamma(x: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x; const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let series = 1.000000000190015;
  for (const value of g) series += value / ++y;
  return -tmp + Math.log(2.5066282746310005 * series / x);
}

/** Regularised upper incomplete gamma Q(a, x), for chi-square p-values. */
function upperGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  if (x < a + 1) {
    let sum = 1 / a; let term = sum; let n = a;
    for (let index = 0; index < 500; index += 1) { n += 1; term *= x / n; sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-14) break; }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }
  let b = x + 1 - a; let c = 1 / 1e-300; let d = 1 / b; let h = d;
  for (let index = 1; index < 500; index += 1) {
    const an = -index * (index - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const delta = d * c; h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

export function chiSquarePValue(statistic: number, degreesOfFreedom: number): number {
  return upperGamma(degreesOfFreedom / 2, statistic / 2);
}

export type Comparison = {
  controlRate: number; variantRate: number;
  difference: number;          // variant minus control, as a proportion
  relativeLift: number | null; // difference / control rate
  low: number; high: number;   // confidence interval for the difference
  pValue: number;
};

/** Two-proportion z-test (pooled for the p-value, unpooled for the interval). */
export function compareProportions(controlConverted: number, controlUnits: number, variantConverted: number, variantUnits: number, alpha = 0.05): Comparison | null {
  if (controlUnits <= 0 || variantUnits <= 0) return null;
  const p1 = controlConverted / controlUnits; const p2 = variantConverted / variantUnits;
  const pooled = (controlConverted + variantConverted) / (controlUnits + variantUnits);
  const pooledSe = Math.sqrt(pooled * (1 - pooled) * (1 / controlUnits + 1 / variantUnits));
  const se = Math.sqrt(p1 * (1 - p1) / controlUnits + p2 * (1 - p2) / variantUnits);
  const z = pooledSe > 0 ? (p2 - p1) / pooledSe : 0;
  const pValue = pooledSe > 0 ? 2 * (1 - normalCdf(Math.abs(z))) : 1;
  const zCritical = normalQuantile(1 - alpha / 2);
  return {
    controlRate: p1, variantRate: p2, difference: p2 - p1,
    relativeLift: p1 > 0 ? (p2 - p1) / p1 : null,
    low: p2 - p1 - zCritical * se, high: p2 - p1 + zCritical * se,
    pValue: Math.min(1, Math.max(0, pValue)),
  };
}

/**
 * Visitors needed in each variant to detect a relative change of `relativeEffect`
 * from `baselineRate` (e.g. 0.04 and 0.2 = from 4% to 4.8%), two-sided.
 */
export function sampleSizePerVariant(baselineRate: number, relativeEffect: number, alpha = 0.05, power = 0.8): number {
  const p1 = Math.min(Math.max(baselineRate, 0.0001), 0.9999);
  const p2 = Math.min(Math.max(p1 * (1 + relativeEffect), 0.0001), 0.9999);
  if (p1 === p2) return Number.POSITIVE_INFINITY;
  const za = normalQuantile(1 - alpha / 2); const zb = normalQuantile(power);
  return Math.ceil(((za + zb) ** 2 * (p1 * (1 - p1) + p2 * (1 - p2))) / (p1 - p2) ** 2);
}

/**
 * Sample ratio mismatch: are visitors split between variants the way the weights say?
 * A tiny p-value (under 0.001) means assignment or counting is broken and the results
 * can't be trusted, whatever they show.
 */
export function sampleRatioCheck(observed: number[], weights: number[]): { pValue: number; mismatch: boolean } {
  const total = observed.reduce((sum, value) => sum + value, 0);
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  if (total < 50 || weightTotal <= 0 || observed.length < 2) return { pValue: 1, mismatch: false };
  let statistic = 0;
  observed.forEach((value, index) => {
    const expected = total * weights[index] / weightTotal;
    if (expected > 0) statistic += (value - expected) ** 2 / expected;
  });
  const pValue = chiSquarePValue(statistic, observed.length - 1);
  return { pValue, mismatch: pValue < 0.001 };
}

export type MetricResult = {
  metric: string;
  role: 'primary' | 'guardrail';
  variants: Array<{ key: string; units: number; converted: number; rate: number; comparison: Comparison | null; significant: boolean }>;
};

export type Verdict =
  | { kind: 'collecting'; text: string }
  | { kind: 'winner'; variant: string; text: string }
  | { kind: 'no_difference'; text: string }
  | { kind: 'control_better'; text: string }
  | { kind: 'broken'; text: string };

/**
 * One plain sentence a non-statistician can act on. It refuses to call a winner before
 * the planned sample is reached, because stopping as soon as a result looks good
 * ("peeking") makes false wins much more likely.
 */
export function verdictFor(input: {
  primary: MetricResult; guardrails: MetricResult[]; plannedUnitsPerVariant: number;
  srmMismatch: boolean; stopped: boolean; names?: Record<string, string>;
}): Verdict {
  const name = (key: string) => input.names?.[key] ?? key;
  if (input.srmMismatch) return { kind: 'broken', text: 'Visitors are not split the way the weights say. Something is wrong with assignment or counting, so don’t trust these numbers. Ask a developer to check.' };
  const smallest = Math.min(...input.primary.variants.map((variant) => variant.units));
  if (smallest < input.plannedUnitsPerVariant && !input.stopped) {
    const percent = Math.floor(100 * smallest / Math.max(1, input.plannedUnitsPerVariant));
    return { kind: 'collecting', text: `Keep it running: ${percent}% of the planned ${input.plannedUnitsPerVariant.toLocaleString('en')} visitors per variant so far. Don’t decide early, even if one side looks ahead.` };
  }
  const harmed = input.guardrails.flatMap((metric) => metric.variants.filter((variant) => variant.significant && (variant.comparison?.difference ?? 0) < 0).map((variant) => `${name(variant.key)} lowers ${metric.metric.replaceAll('_', ' ')}`));
  const winners = input.primary.variants.filter((variant) => variant.significant && (variant.comparison?.difference ?? 0) > 0)
    .sort((left, right) => (right.comparison?.difference ?? 0) - (left.comparison?.difference ?? 0));
  const losers = input.primary.variants.filter((variant) => variant.significant && (variant.comparison?.difference ?? 0) < 0);
  const caveat = smallest < input.plannedUnitsPerVariant ? ' It stopped before the planned sample, so treat this as a hint, not proof.' : '';
  if (winners.length && !harmed.some((text) => text.startsWith(`${name(winners[0].key)} `))) {
    const lift = winners[0].comparison?.relativeLift;
    return { kind: 'winner', variant: winners[0].key, text: `“${name(winners[0].key)}” wins${lift !== null && lift !== undefined ? ` (${lift >= 0 ? '+' : ''}${(lift * 100).toFixed(1)}% relative)` : ''}, and none of the other measures is clearly worse.${caveat}` };
  }
  if (winners.length) return { kind: 'no_difference', text: `“${name(winners[0].key)}” raises the main measure but ${harmed.join('; ')}. Weigh the trade-off before switching.${caveat}` };
  if (losers.length === input.primary.variants.length - 1 && losers.length > 0) return { kind: 'control_better', text: `The current design does better. Keep it.${caveat}` };
  return { kind: 'no_difference', text: `No clear difference. Keep the simpler or cheaper design, or test a bolder change.${caveat}` };
}
