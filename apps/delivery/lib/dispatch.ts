import { useEffect, useState } from 'react';

export type Place = { name: string | null; address: string | null; phone: string | null; landmark: string | null; pin: { lat: number; lng: number } | null };
export type Job = {
  id: string; reference: string; orderReference: string; status: string; itemSummary: string | null; currency: string; late: boolean;
  driverId: string | null; driverName: string | null; driverPhone: string | null; pickup: Place; dropoff: Place; dropoffArea: string | null;
  deliveryFeeMinor: number; driverPayMinor: number; cashToCollectMinor: number; cashCollectedMinor: number; codeLocked: boolean; hasProof: boolean; failureReason: string | null;
  sellerFeeMinor?: number; handedOverBySeller?: boolean;
  createdAt: string; assignedAt: string | null; pickedUpAt: string | null; deliveredAt: string | null;
};
export type Balances = { earnedMinor: number; paidMinor: number; owedToDriverMinor: number; cashCollectedMinor: number; cashHandedInMinor: number; cashHeldMinor: number; deliveries: number };
export type Driver = { id: string; name: string; email: string; phone: string; vehicle: string; plate: string | null; status: string; onDuty: boolean; signedIn: boolean; activeJobs: number; balances: Balances };
export type Detail = { job: Job; proofUrl: string | null; events: Array<{ status: string; actor: string; note: string | null; at: string }> };
export type Summary = {
  counts: Record<string, number>; today: { created: number; delivered: number; failed: number }; week: Array<{ day: string; delivered: number; failed: number }>;
  drivers: { active: number; onDuty: number; suspended: number }; cashHeldMinor: number; owedToDriversMinor: number; attention: { total: number; jobs: Job[] };
};
export type Act = (path: string, body?: unknown, done?: string, method?: string) => Promise<boolean>;
export type Api = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

export const pageSize = 25;

/** The value after the person stops typing for a moment, so a search isn't sent on every key. */
export function useDebounced<T>(value: T, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setSettled(value), delay); return () => window.clearTimeout(timer); }, [value, delay]);
  return settled;
}

export const openCount = (counts: Record<string, number>) => (counts.unassigned ?? 0) + (counts.assigned ?? 0) + (counts.accepted ?? 0) + (counts.picked_up ?? 0);
export const jobTone = (job: Pick<Job, 'status' | 'late' | 'codeLocked'>) => (job.status === 'failed' || job.late || job.codeLocked ? 'bad' : job.status === 'unassigned' ? 'warn' : '');
