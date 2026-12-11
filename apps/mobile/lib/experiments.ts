import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { assignVariant, type ExperimentMetric, type RunningExperiment } from '@katondo/contracts';
import { apiUrl } from '../components/kit';

/**
 * A/B experiments in the phone app. Same rules as the website (apps/web/lib/experiments.ts):
 * a random visitor key kept on the phone, the variant worked out on the phone, and the API
 * decides whether anything is stored. Anyone outside an experiment sees the normal design.
 */

const VISITOR = 'katondo.exp.visitor';
let visitor: string | null = null;
let visitorLoading: Promise<string | null> | null = null;

function loadVisitor(): Promise<string | null> {
  if (visitor) return Promise.resolve(visitor);
  if (!visitorLoading) {
    visitorLoading = (async () => {
      try {
        let key = Platform.OS === 'web' ? globalThis.localStorage?.getItem(VISITOR) ?? null : await SecureStore.getItemAsync(VISITOR);
        if (!key || !/^[A-Za-z0-9]{16,64}$/.test(key)) {
          key = Crypto.randomUUID().replace(/-/g, '');
          if (Platform.OS === 'web') globalThis.localStorage?.setItem(VISITOR, key); else await SecureStore.setItemAsync(VISITOR, key);
        }
        visitor = key;
      } catch { visitor = null; }
      return visitor;
    })();
  }
  return visitorLoading;
}

let running: RunningExperiment[] | null = null;
let loadingRunning: Promise<RunningExperiment[]> | null = null;
function loadRunning(): Promise<RunningExperiment[]> {
  if (running) return Promise.resolve(running);
  if (!loadingRunning) {
    loadingRunning = fetch(`${apiUrl}/api/experiments?surface=app`)
      .then((response) => (response.ok ? response.json() : { experiments: [] }) as Promise<{ experiments: RunningExperiment[] }>)
      .then((payload) => { running = payload.experiments ?? []; return running; })
      .catch(() => { running = []; return running; })
      // Fetch again on the next screen that asks after five minutes, so a pause in /admin reaches the app.
      .finally(() => setTimeout(() => { running = null; loadingRunning = null; }, 5 * 60_000));
  }
  return loadingRunning;
}

type ExperimentEvent = { type: 'exposure'; experiment: string } | { type: 'conversion'; metric: ExperimentMetric };
let queue: ExperimentEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const exposed = new Set<string>();

async function flush() {
  timer = null;
  const events = queue; queue = [];
  const key = await loadVisitor();
  if (!events.length || !key) return;
  fetch(`${apiUrl}/api/experiments/events`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ visitorKey: key, surface: 'app', events }),
  }).catch(() => undefined);
}

function send(event: ExperimentEvent) {
  queue.push(event);
  if (queue.length >= 10) { void flush(); return; }
  if (!timer) timer = setTimeout(() => void flush(), 1000);
}

export function markExposed(key: string) {
  if (exposed.has(key)) return;
  void Promise.all([loadRunning(), loadVisitor()]).then(([list, id]) => {
    const experiment = list.find((item) => item.key === key);
    if (!experiment || !id || !assignVariant(experiment, id) || exposed.has(key)) return;
    exposed.add(key);
    send({ type: 'exposure', experiment: key });
  });
}

export function recordConversion(metric: ExperimentMetric) {
  void loadRunning().then((list) => { if (list.length) send({ type: 'conversion', metric }); });
}

/** The variant this person sees ('control' until known, and for everyone outside the experiment). */
export function useVariant(key: string, options: { exposeOnRender?: boolean } = {}) {
  const [variant, setVariant] = useState('control');
  useEffect(() => {
    let active = true;
    void Promise.all([loadRunning(), loadVisitor()]).then(([list, id]) => {
      if (!active) return;
      const experiment = list.find((item) => item.key === key);
      setVariant(experiment && id ? assignVariant(experiment, id) ?? 'control' : 'control');
      if (options.exposeOnRender) markExposed(key);
    });
    return () => { active = false; };
  }, [key, options.exposeOnRender]);
  return variant;
}
