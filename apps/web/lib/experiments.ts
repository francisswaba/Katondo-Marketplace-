'use client';

import { useEffect, useState } from 'react';
import { assignVariant, type ExperimentMetric, type RunningExperiment } from '@katondo/contracts';
import { apiUrl } from './catalogue';

/**
 * A/B experiments on the website.
 *
 * The visitor key is a random value kept in this browser (localStorage), so a visitor
 * sees the same version on every visit. It never leaves the browser except inside an
 * experiment event, and the API turns it into a separate keyed hash per experiment, so
 * it can't be used to follow anyone from one experiment to another. Whether anything is
 * stored at all is decided by the API (activity measurement switches), not here.
 *
 * Everyone outside an experiment, and everyone when the list can't load, sees the normal
 * design ("control").
 */

const VISITOR = 'katondo.exp.visitor';
const CACHE = 'katondo.exp.running';

function visitorKey(): string | null {
  try {
    let key = window.localStorage.getItem(VISITOR);
    if (!key || !/^[A-Za-z0-9]{16,64}$/.test(key)) {
      key = (window.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
      window.localStorage.setItem(VISITOR, key);
    }
    return key;
  } catch { return null; }
}

let running: RunningExperiment[] | null = null;
let loading: Promise<RunningExperiment[]> | null = null;

function cached(): RunningExperiment[] | null {
  try {
    const raw = window.localStorage.getItem(CACHE);
    if (!raw) return null;
    const { at, list } = JSON.parse(raw) as { at: number; list: RunningExperiment[] };
    return Date.now() - at < 10 * 60_000 ? list : null;
  } catch { return null; }
}

function loadRunning(): Promise<RunningExperiment[]> {
  if (running) return Promise.resolve(running);
  if (!loading) {
    loading = fetch(`${apiUrl}/api/experiments?surface=web`)
      .then((response) => (response.ok ? response.json() : { experiments: [] }) as Promise<{ experiments: RunningExperiment[] }>)
      .then((payload) => {
        running = payload.experiments ?? [];
        try { window.localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), list: running })); } catch { /* storage off */ }
        return running;
      })
      .catch(() => { running = []; return running; });
  }
  return loading;
}

function variantFrom(list: RunningExperiment[] | null, key: string): string {
  const visitor = visitorKey();
  const experiment = list?.find((item) => item.key === key);
  if (!experiment || !visitor) return 'control';
  return assignVariant(experiment, visitor) ?? 'control';
}

/* ---------- Events, sent in small batches ---------- */

type ExperimentEvent = { type: 'exposure'; experiment: string } | { type: 'conversion'; metric: ExperimentMetric };
let queue: ExperimentEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const exposed = new Set<string>();

function flush() {
  timer = null;
  const events = queue; queue = [];
  const visitor = visitorKey();
  if (!events.length || !visitor) return;
  void fetch(`${apiUrl}/api/experiments/events`, {
    method: 'POST', keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visitorKey: visitor, surface: 'web', events }),
  }).catch(() => undefined);
}

function send(event: ExperimentEvent, now = false) {
  if (typeof window === 'undefined') return;
  queue.push(event);
  if (now || queue.length >= 10) { flush(); return; }
  if (!timer) timer = setTimeout(flush, 1000);
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flush);

/**
 * Record that this visitor saw the experiment's difference. Call it where the versions
 * actually differ, not on page load, so people who never reach that point aren't counted.
 */
export function markExposed(key: string) {
  if (typeof window === 'undefined' || exposed.has(key)) return;
  const experiment = running?.find((item) => item.key === key);
  const visitor = visitorKey();
  if (!experiment || !visitor || !assignVariant(experiment, visitor)) return;
  exposed.add(key);
  send({ type: 'exposure', experiment: key });
}

/** Something worth counting happened. The API credits it to every experiment this visitor saw. */
export function recordConversion(metric: ExperimentMetric, sendNow = false) {
  if (typeof window === 'undefined') return;
  void loadRunning().then((list) => { if (list.length) send({ type: 'conversion', metric }, sendNow); });
}

/** The variant this visitor sees, as a key such as 'control' or 'focused'. Renders 'control' until known. */
export function useVariant(key: string, options: { exposeOnRender?: boolean } = {}) {
  const [variant, setVariant] = useState('control');
  useEffect(() => {
    let active = true;
    const fromCache = cached();
    if (fromCache && !running) setVariant(variantFrom(fromCache, key));
    void loadRunning().then((list) => {
      if (!active) return;
      setVariant(variantFrom(list, key));
      if (options.exposeOnRender) markExposed(key);
    });
    return () => { active = false; };
  }, [key, options.exposeOnRender]);
  return variant;
}
