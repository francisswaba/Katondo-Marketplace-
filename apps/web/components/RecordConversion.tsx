'use client';

import { useEffect } from 'react';
import type { ExperimentMetric } from '@katondo/contracts';
import { recordConversion } from '../lib/experiments';

/** Counts one experiment conversion when a server-rendered page opens. Draws nothing. */
export default function RecordConversion({ metric, when = true }: { metric: ExperimentMetric; when?: boolean }) {
  useEffect(() => { if (when) recordConversion(metric); }, [metric, when]);
  return null;
}
