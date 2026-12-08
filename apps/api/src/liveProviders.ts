import { AccessToken, IngressClient, IngressInput, RoomServiceClient } from 'livekit-server-sdk';
import type { Pool } from 'pg';

/**
 * Live video providers.
 *
 * Katondo can run live video on Mux, Cloudflare Stream or LiveKit. Each one is an adapter with the same
 * few functions; staff pick the active provider in /admin (stored in `platform_settings`, key `live.provider`).
 * Every live session records which provider ran it, so switching never breaks a session that is already open
 * or a recording that can still be watched. Keys stay in environment variables, never in the database.
 *
 * Variables:
 *  - Mux: MUX_TOKEN_ID, MUX_TOKEN_SECRET (secret), MUX_BASE_URL (tests only)
 *  - Cloudflare Stream: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_STREAM_TOKEN (secret, "Stream: Edit"),
 *    CLOUDFLARE_STREAM_CODE (the "customer-xxxx" part of playback addresses), CLOUDFLARE_API_BASE (tests only)
 *  - LiveKit: LIVEKIT_URL (wss://…), LIVEKIT_API_KEY, LIVEKIT_API_SECRET (secret)
 *  - LIVE_PROVIDER: the provider to use until staff choose one (default mux)
 */

export type ProviderId = 'mux' | 'cloudflare' | 'livekit';
export const providerIds: ProviderId[] = ['mux', 'cloudflare', 'livekit'];

export type RemoteRef = { providerStreamId: string; data: Record<string, any> };
export type Created = { providerStreamId: string; streamKey: string | null; playbackId: string | null; server: string | null; secureServer: string | null; data: Record<string, unknown> };
export type RemoteStatus = { active: boolean; recordingId?: string | null };
export type Destination = { url: string; streamKey: string; label: string };

export interface LiveProvider {
  id: ProviderId;
  label: string;
  /** One plain sentence for the admin screen. */
  summary: string;
  features: {
    /** Sellers can send video from a phone app or OBS. */
    rtmp: boolean;
    /** Sellers can go live from a web page. */
    browser: boolean;
    /** The session is recorded and watchable afterwards. */
    recording: boolean;
    /** Video can also be sent on to YouTube, Facebook or TikTok. */
    simulcast: boolean;
    /** Viewers watch with the standard HLS player. Otherwise they use LiveKit's player. */
    hls: boolean;
  };
  configured(): boolean;
  create(context: { streamId: string; sellerId: string; title: string }): Promise<Created>;
  status(ref: RemoteRef, wantRecording: boolean): Promise<RemoteStatus | null>;
  stop(ref: RemoteRef): Promise<void>;
  /** Deletes the recording and the stream. Already gone counts as done. */
  purge(ref: RemoteRef): Promise<void>;
  playbackUrl(id: string | null): string | null;
  posterUrl(id: string | null): string | null;
  addDestination?(ref: RemoteRef, destination: Destination): Promise<void>;
}

const notFound = (error: unknown) => /\b404\b|not[ _]?found/i.test((error as Error)?.message ?? '');

/* ---------------------------------------------------------------- Mux */

const muxBase = () => (process.env.MUX_BASE_URL || 'https://api.mux.com').replace(/\/$/, '');
async function mux<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T | null> {
  const response = await fetch(`${muxBase()}${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${process.env.MUX_TOKEN_ID}:${process.env.MUX_TOKEN_SECRET}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // Mux explains a rejected request in the body; keep it in the server log (never sent to the browser) so a 400 can be fixed.
    const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`Mux ${method} ${path} answered ${response.status}: ${detail}`);
    throw new Error(`Mux answered ${response.status}`);
  }
  const payload = await response.json().catch(() => null) as { data?: T } | null;
  return payload?.data ?? null;
}
type MuxStream = { id: string; stream_key: string; status: 'idle' | 'active' | 'disabled'; playback_ids?: Array<{ id: string; policy: string }>; recent_asset_ids?: string[]; active_asset_id?: string };
type MuxAsset = { id: string; status: string; playback_ids?: Array<{ id: string }> };

const muxProvider: LiveProvider = {
  id: 'mux',
  label: 'Mux',
  summary: 'Reliable and simple. Sellers send video from the phone app or OBS. Billed per minute streamed.',
  features: { rtmp: true, browser: false, recording: true, simulcast: true, hls: true },
  configured: () => Boolean(process.env.MUX_TOKEN_ID && process.env.MUX_TOKEN_SECRET),
  async create({ sellerId }) {
    const remote = await mux<MuxStream>('POST', '/video/v1/live-streams', {
      playback_policies: ['public'], new_asset_settings: { playback_policies: ['public'] },
      latency_mode: 'low', reconnect_window: 60, max_continuous_duration: 14_400,
      passthrough: `katondo:${sellerId}`.slice(0, 255),
    });
    if (!remote?.stream_key) throw new Error('Mux returned no stream key');
    return { providerStreamId: remote.id, streamKey: remote.stream_key, playbackId: remote.playback_ids?.[0]?.id ?? null, server: 'rtmp://global-live.mux.com:5222/app', secureServer: 'rtmps://global-live.mux.com:443/app', data: {} };
  },
  async status(ref, wantRecording) {
    const remote = await mux<MuxStream>('GET', `/video/v1/live-streams/${ref.providerStreamId}`);
    if (!remote) return null;
    const active = remote.status === 'active';
    let recordingId: string | null = null;
    if (!active && wantRecording) {
      const assetId = remote.active_asset_id ?? remote.recent_asset_ids?.at(-1);
      if (assetId) {
        const asset = await mux<MuxAsset>('GET', `/video/v1/assets/${assetId}`).catch(() => null);
        if (asset?.status === 'ready') recordingId = asset.playback_ids?.[0]?.id ?? null;
      }
    }
    return { active, recordingId };
  },
  async stop(ref) {
    await mux('PUT', `/video/v1/live-streams/${ref.providerStreamId}/complete`).catch(() => undefined);
    await mux('PUT', `/video/v1/live-streams/${ref.providerStreamId}/disable`).catch(() => undefined);
  },
  async purge(ref) {
    const remote = await mux<MuxStream>('GET', `/video/v1/live-streams/${ref.providerStreamId}`).catch((error: Error) => { if (notFound(error)) return null; throw error; });
    if (!remote) return;
    const assets = new Set([...(remote.recent_asset_ids ?? []), ...(remote.active_asset_id ? [remote.active_asset_id] : [])]);
    for (const assetId of assets) await mux('DELETE', `/video/v1/assets/${assetId}`).catch((error: Error) => { if (!notFound(error)) throw error; });
    await mux('DELETE', `/video/v1/live-streams/${ref.providerStreamId}`).catch((error: Error) => { if (!notFound(error)) throw error; });
  },
  playbackUrl: (id) => (id ? `https://stream.mux.com/${id}.m3u8` : null),
  posterUrl: (id) => (id ? `https://image.mux.com/${id}/thumbnail.jpg?width=640` : null),
  async addDestination(ref, destination) {
    await mux('POST', `/video/v1/live-streams/${ref.providerStreamId}/simulcast-targets`, { url: destination.url, stream_key: destination.streamKey, passthrough: destination.label.slice(0, 255) });
  },
};

/* --------------------------------------------------------- Cloudflare */

const cfBase = () => (process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');
async function cf<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T | null> {
  const response = await fetch(`${cfBase()}/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/stream${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_STREAM_TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`Cloudflare Stream ${method} ${path} answered ${response.status}: ${detail}`);
    throw new Error(`Cloudflare answered ${response.status}`);
  }
  const payload = await response.json().catch(() => null) as { result?: T } | null;
  return payload?.result ?? null;
}
type CfInput = { uid: string; status?: string | null; rtmps?: { url?: string; streamKey?: string }; webRTC?: { url?: string } };
type CfVideo = { uid: string; readyToStream?: boolean; created?: string };

const cfPlayback = (id: string, file: string) => `https://customer-${process.env.CLOUDFLARE_STREAM_CODE}.cloudflarestream.com/${id}/${file}`;
const cloudflareProvider: LiveProvider = {
  id: 'cloudflare',
  label: 'Cloudflare Stream',
  summary: 'Free live encoding, billed for minutes watched and stored. Sellers can also go live from a web page.',
  features: { rtmp: true, browser: true, recording: true, simulcast: true, hls: true },
  configured: () => Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_STREAM_TOKEN && process.env.CLOUDFLARE_STREAM_CODE),
  async create({ streamId, sellerId }) {
    const input = await cf<CfInput>('POST', '/live_inputs', {
      meta: { name: `katondo:${streamId}`, seller: sellerId },
      // Cloudflare turns the recording into an ordinary video a minute after the signal stops; we delete it at 7 days.
      recording: { mode: 'automatic', timeoutSeconds: 60 },
      deleteRecordingAfterDays: 8,
    });
    if (!input?.uid || !input.rtmps?.streamKey) throw new Error('Cloudflare returned no stream key');
    const server = (input.rtmps.url ?? 'rtmps://live.cloudflare.com:443/live/').replace(/\/$/, '');
    return { providerStreamId: input.uid, streamKey: input.rtmps.streamKey, playbackId: input.uid, server, secureServer: server, data: input.webRTC?.url ? { whipUrl: input.webRTC.url } : {} };
  },
  async status(ref, wantRecording) {
    const input = await cf<CfInput>('GET', `/live_inputs/${ref.providerStreamId}`);
    if (!input) return null;
    const active = input.status === 'connected' || input.status === 'reconnected' || input.status === 'reconnecting';
    let recordingId: string | null = null;
    if (!active && wantRecording) {
      const videos = await cf<CfVideo[]>('GET', `/live_inputs/${ref.providerStreamId}/videos`).catch(() => null);
      const ready = (videos ?? []).filter((video) => video.readyToStream).sort((a, b) => String(a.created).localeCompare(String(b.created)));
      recordingId = ready.at(-1)?.uid ?? null;
    }
    return { active, recordingId };
  },
  async stop(ref) {
    await cf('PUT', `/live_inputs/${ref.providerStreamId}`, { enabled: false }).catch(() => undefined);
  },
  async purge(ref) {
    const videos = await cf<CfVideo[]>('GET', `/live_inputs/${ref.providerStreamId}/videos`).catch((error: Error) => { if (notFound(error)) return null; throw error; });
    for (const video of videos ?? []) await cf('DELETE', `/${video.uid}`).catch((error: Error) => { if (!notFound(error)) throw error; });
    await cf('DELETE', `/live_inputs/${ref.providerStreamId}`).catch((error: Error) => { if (!notFound(error)) throw error; });
  },
  playbackUrl: (id) => (id ? cfPlayback(id, 'manifest/video.m3u8') : null),
  posterUrl: (id) => (id ? cfPlayback(id, 'thumbnails/thumbnail.jpg?height=360') : null),
  async addDestination(ref, destination) {
    await cf('POST', `/live_inputs/${ref.providerStreamId}/outputs`, { url: destination.url, streamKey: destination.streamKey, enabled: true });
  },
};

/* ------------------------------------------------------------ LiveKit */

const livekitHost = () => (process.env.LIVEKIT_URL ?? '').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/$/, '');
const livekitKeys = () => [livekitHost(), process.env.LIVEKIT_API_KEY ?? '', process.env.LIVEKIT_API_SECRET ?? ''] as const;
export const livekitRoom = (streamId: string) => `katondo-${streamId}`;
export const livekitUrl = () => (process.env.LIVEKIT_URL ?? '').replace(/^http/, 'ws');

const livekitProvider: LiveProvider = {
  id: 'livekit',
  label: 'LiveKit',
  summary: 'Sub-second delay and going live from a web page, with a free monthly allowance. No recordings.',
  features: { rtmp: true, browser: true, recording: false, simulcast: false, hls: false },
  configured: () => Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET),
  async create({ streamId, sellerId }) {
    const room = livekitRoom(streamId);
    const ingress = await new IngressClient(...livekitKeys()).createIngress(IngressInput.RTMP_INPUT, { name: room, roomName: room, participantIdentity: `seller-${sellerId}`, participantName: 'Seller' });
    if (!ingress.ingressId || !ingress.streamKey) throw new Error('LiveKit returned no stream key');
    return { providerStreamId: ingress.ingressId, streamKey: ingress.streamKey, playbackId: null, server: ingress.url, secureServer: ingress.url, data: { room } };
  },
  async status(ref) {
    const room = String(ref.data.room ?? '');
    if (!room) return null;
    const participants = await new RoomServiceClient(...livekitKeys()).listParticipants(room).catch(() => []);
    return { active: participants.some((participant) => participant.identity.startsWith('seller-') && participant.tracks.length > 0) };
  },
  async stop(ref) {
    const room = String(ref.data.room ?? '');
    if (room) await new RoomServiceClient(...livekitKeys()).deleteRoom(room).catch(() => undefined);
    await new IngressClient(...livekitKeys()).deleteIngress(ref.providerStreamId).catch(() => undefined);
  },
  async purge(ref) {
    await new IngressClient(...livekitKeys()).deleteIngress(ref.providerStreamId).catch((error: Error) => { if (!notFound(error)) throw error; });
  },
  playbackUrl: () => null,
  posterUrl: () => null,
};

/** A short-lived pass for one person to join a session's room. Viewers can only watch. */
export async function livekitToken(room: string, identity: string, publish: boolean) {
  const token = new AccessToken(process.env.LIVEKIT_API_KEY ?? '', process.env.LIVEKIT_API_SECRET ?? '', { identity, ttl: publish ? '4h' : '2h' });
  token.addGrant({ roomJoin: true, room, canPublish: publish, canPublishData: false, canSubscribe: true });
  return token.toJwt();
}

/* ----------------------------------------------------------- Registry */

const registry: Record<ProviderId, LiveProvider> = { mux: muxProvider, cloudflare: cloudflareProvider, livekit: livekitProvider };
export const providerById = (id: string | null | undefined): LiveProvider | undefined => (providerIds as string[]).includes(id ?? '') ? registry[id as ProviderId] : undefined;
export const allProviders = () => providerIds.map((id) => registry[id]);
export const anyProviderConfigured = () => allProviders().some((provider) => provider.configured());

export type LiveSettings = { provider: ProviderId; simulcastEnabled: boolean };
let cached: { at: number; value: LiveSettings } | null = null;

/** The active provider and options. Cached for 15 seconds; a change in /admin clears the cache on this server. */
export async function liveSettings(pool: Pool): Promise<LiveSettings> {
  if (cached && Date.now() - cached.at < 15_000) return cached.value;
  const fallback = providerById(process.env.LIVE_PROVIDER)?.id ?? 'mux';
  const rows = await pool.query(`SELECT key, value FROM platform_settings WHERE key IN ('live.provider', 'live.simulcast')`).then((result) => result.rows).catch(() => [] as Array<{ key: string; value: any }>);
  const chosen = providerById(rows.find((row) => row.key === 'live.provider')?.value?.provider)?.id ?? fallback;
  const value = { provider: chosen, simulcastEnabled: rows.find((row) => row.key === 'live.simulcast')?.value?.enabled === true };
  cached = { at: Date.now(), value };
  return value;
}
export const clearLiveSettingsCache = () => { cached = null; };

/** Saves settings and records who changed them. Each key is written only when it is given. */
export async function saveLiveSettings(pool: Pool, actorUserId: string | null, change: { provider?: ProviderId; simulcastEnabled?: boolean }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const write = async (key: string, value: unknown) => {
      const previous = (await client.query(`SELECT value FROM platform_settings WHERE key = $1 FOR UPDATE`, [key])).rows[0]?.value ?? null;
      await client.query(`INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, NOW()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`, [key, JSON.stringify(value), actorUserId]);
      await client.query(`INSERT INTO platform_setting_events (key, previous_value, new_value, actor_user_id) VALUES ($1, $2, $3, $4)`, [key, previous === null ? null : JSON.stringify(previous), JSON.stringify(value), actorUserId]);
    };
    if (change.provider) await write('live.provider', { provider: change.provider });
    if (change.simulcastEnabled !== undefined) await write('live.simulcast', { enabled: change.simulcastEnabled });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  clearLiveSettingsCache();
}
