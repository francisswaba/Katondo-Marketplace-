import express, { type Router } from 'express';
import type { Pool } from 'pg';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { recordActivity } from './activity.js';
import { queueEmail } from './email.js';
import { findPlatformUserId } from './identity.js';
import { listingColumns, mapListingRow } from './listings.js';

/**
 * Live video (LIVE_ENABLED=true) through Mux.
 *
 * A verified seller starts a live session; Katondo asks Mux for a private stream key. The seller sends
 * video to it from a streaming app on their phone (such as Larix Broadcaster) or from OBS on a computer.
 * Buyers watch on Katondo, with the seller's chosen items and a pinned auction beside the video.
 * A background check asks Mux every few seconds whether each session is on air. Recordings stay
 * watchable for 7 days. Staff can stop any stream.
 *
 * Variables: LIVE_ENABLED, MUX_TOKEN_ID and MUX_TOKEN_SECRET (secret), MUX_BASE_URL (tests only).
 */

export const liveEnabled = () => process.env.LIVE_ENABLED === 'true' && Boolean(process.env.MUX_TOKEN_ID && process.env.MUX_TOKEN_SECRET);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ingest = { rtmp: 'rtmp://global-live.mux.com:5222/app', rtmps: 'rtmps://global-live.mux.com:443/app' };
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

const playbackUrl = (id: string | null) => (id ? `https://stream.mux.com/${id}.m3u8` : null);
const posterUrl = (id: string | null) => (id ? `https://image.mux.com/${id}/thumbnail.jpg?width=640` : null);

async function stopProvider(providerId: string | null) {
  if (!providerId) return;
  await mux('PUT', `/video/v1/live-streams/${providerId}/complete`).catch(() => undefined);
  await mux('PUT', `/video/v1/live-streams/${providerId}/disable`).catch(() => undefined);
}

/** Keeps each session's status in step with Mux. */
export async function checkLiveStreams(pool: Pool) {
  const streams = await pool.query(`
    SELECT ls.id, ls.status, ls.provider_stream_id, ls.idle_since, ls.created_at, ls.title, ls.seller_id, s.display_name
    FROM live_streams ls JOIN sellers s ON s.id = ls.seller_id
    WHERE ls.status IN ('waiting', 'live') OR (ls.status = 'ended' AND ls.recording_playback_id IS NULL AND ls.ended_at > NOW() - INTERVAL '2 hours')
    ORDER BY ls.created_at LIMIT 50
  `);
  for (const stream of streams.rows) {
    try {
      const remote = await mux<MuxStream>('GET', `/video/v1/live-streams/${stream.provider_stream_id}`);
      if (!remote) continue;
      await pool.query(`UPDATE live_streams SET checked_at = NOW() WHERE id = $1`, [stream.id]);
      if (stream.status === 'ended') {
        const assetId = remote.active_asset_id ?? remote.recent_asset_ids?.at(-1);
        if (assetId) {
          const asset = await mux<MuxAsset>('GET', `/video/v1/assets/${assetId}`).catch(() => null);
          const playback = asset?.playback_ids?.[0]?.id;
          if (playback && asset?.status === 'ready') await pool.query(`UPDATE live_streams SET recording_playback_id = $2 WHERE id = $1`, [stream.id, playback]);
        }
        continue;
      }
      if (remote.status === 'active') {
        const started = await pool.query(`UPDATE live_streams SET status = 'live', started_at = COALESCE(started_at, NOW()), idle_since = NULL WHERE id = $1 AND status = 'waiting' RETURNING id`, [stream.id]);
        if (!started.rowCount) await pool.query(`UPDATE live_streams SET idle_since = NULL WHERE id = $1`, [stream.id]);
        if (started.rowCount) {
          const followers = await pool.query(`SELECT u.id, u.email FROM followed_shops f JOIN users u ON u.id = f.user_id LEFT JOIN user_preferences p ON p.user_id = u.id WHERE f.seller_id = $1 AND u.status = 'active' AND COALESCE(p.live_alerts, TRUE)`, [stream.seller_id]);
          for (const follower of followers.rows) await queueEmail(pool, { to: follower.email, userId: follower.id, template: 'live_started', preference: 'auction_emails', params: { sellerName: stream.display_name, title: stream.title, streamId: stream.id }, dedupe: { key: `live:${stream.id}:${follower.id}`, minutes: 240 } });
        }
      } else if (stream.status === 'live') {
        // Mux keeps a stream open for 60 seconds after the signal drops, in case the seller reconnects.
        if (!stream.idle_since) await pool.query(`UPDATE live_streams SET idle_since = NOW() WHERE id = $1`, [stream.id]);
        else if (Date.now() - new Date(stream.idle_since).getTime() > 120_000) {
          await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'system', ended_reason = 'The video stopped.' WHERE id = $1`, [stream.id]);
          await stopProvider(stream.provider_stream_id);
        }
      } else if (Date.now() - new Date(stream.created_at).getTime() > 6 * 3_600_000) {
        await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'system', ended_reason = 'Never went live.' WHERE id = $1`, [stream.id]);
        await stopProvider(stream.provider_stream_id);
      }
    } catch (error) {
      console.error('Live check failed', stream.id, (error as Error).message);
    }
  }
}

/**
 * Deletes the recording and the stream at Mux 7 days after a live video ended, as the privacy notice says.
 * A stream is marked done only once Mux has confirmed (or says it no longer has it), so a failure is retried.
 */
export async function purgeOldRecordings(pool: Pool) {
  const old = await pool.query(`
    SELECT id, provider_stream_id FROM live_streams
    WHERE status = 'ended' AND recording_deleted_at IS NULL AND provider_stream_id IS NOT NULL AND ended_at < NOW() - INTERVAL '7 days'
    ORDER BY ended_at LIMIT 20
  `);
  for (const stream of old.rows) {
    try {
      const remote = await mux<MuxStream>('GET', `/video/v1/live-streams/${stream.provider_stream_id}`).catch((error: Error) => { if (error.message.endsWith('404')) return null; throw error; });
      if (remote) {
        const assets = new Set([...(remote.recent_asset_ids ?? []), ...(remote.active_asset_id ? [remote.active_asset_id] : [])]);
        for (const assetId of assets) await mux('DELETE', `/video/v1/assets/${assetId}`).catch((error: Error) => { if (!error.message.endsWith('404')) throw error; });
        await mux('DELETE', `/video/v1/live-streams/${stream.provider_stream_id}`).catch((error: Error) => { if (!error.message.endsWith('404')) throw error; });
      }
      await pool.query(`UPDATE live_streams SET recording_deleted_at = NOW(), recording_playback_id = NULL, stream_key = NULL WHERE id = $1`, [stream.id]);
    } catch (error) {
      console.error('Live recording clean-up failed', stream.id, (error as Error).message);
    }
  }
}

export function startLiveJobs(pool: Pool) {
  let running = false;
  let purging = false;
  const purge = () => {
    if (purging || !liveEnabled()) return;
    purging = true;
    purgeOldRecordings(pool).catch((error) => console.error('Live clean-up failed', (error as Error).message)).finally(() => { purging = false; });
  };
  setInterval(purge, 30 * 60_000).unref();
  setTimeout(purge, 60_000).unref();
  setInterval(() => {
    if (running || !liveEnabled()) return;
    running = true;
    checkLiveStreams(pool).catch((error) => console.error('Live checks failed', (error as Error).message)).finally(() => { running = false; });
  }, Number(process.env.LIVE_CHECK_MS || 10_000)).unref();
}

async function publicStream(pool: Pool, row: Record<string, any>) {
  const listings = row.listing_ids?.length ? (await pool.query(`
    SELECT ${listingColumns} FROM listings l JOIN categories c ON c.id = l.category_id WHERE l.id = ANY($1::uuid[]) AND l.status = 'published'
  `, [row.listing_ids])).rows.map(mapListingRow) : [];
  const live = row.status === 'live';
  return {
    id: row.id, title: row.title, status: row.status, sellerId: row.seller_id, sellerName: row.display_name,
    startedAt: row.started_at, endedAt: row.ended_at,
    playbackUrl: live ? playbackUrl(row.playback_id) : playbackUrl(row.recording_playback_id),
    posterUrl: live ? posterUrl(row.playback_id) : posterUrl(row.recording_playback_id),
    isRecording: !live && Boolean(row.recording_playback_id),
    auctionId: row.auction_id, listings,
  };
}

export function createLiveRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const requireLive: express.RequestHandler = (_request, response, next) => {
    if (!liveEnabled()) return void response.status(503).json({ error: 'Live video isn’t switched on yet.', code: 'live_disabled' });
    next();
  };
  const select = `SELECT ls.*, s.display_name FROM live_streams ls JOIN sellers s ON s.id = ls.seller_id`;

  router.get('/api/live', requireLive, async (_request, response) => {
    try {
      const rows = await pool.query(`${select} WHERE ls.status = 'live' OR (ls.status = 'ended' AND ls.recording_playback_id IS NOT NULL AND ls.ended_at > NOW() - INTERVAL '7 days') ORDER BY (ls.status = 'live') DESC, COALESCE(ls.started_at, ls.created_at) DESC LIMIT 40`);
      response.json({ streams: await Promise.all(rows.rows.map((row) => publicStream(pool, row))) });
    } catch (error) {
      console.error('Live list failed', error);
      response.status(503).json({ error: 'Live video is temporarily unavailable.' });
    }
  });

  router.get('/api/live/:streamId', requireLive, async (request, response) => {
    const streamId = String(request.params.streamId);
    if (!uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    const row = (await pool.query(`${select} WHERE ls.id = $1`, [streamId]).catch(() => null))?.rows[0];
    if (!row) return void response.status(404).json({ error: 'This live video isn’t available.' });
    response.json({ stream: await publicStream(pool, row) });
  });

  async function sellerFor(request: AuthenticatedRequest) {
    const userId = await findPlatformUserId(pool, request.user!);
    return userId ? (await pool.query(`SELECT id, display_name, verification_status FROM sellers WHERE user_id = $1`, [userId])).rows[0] as { id: string; display_name: string; verification_status: string } | undefined : undefined;
  }

  // Seller: their current session, with the private stream key.
  router.get('/api/seller/live', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const seller = await sellerFor(request).catch(() => undefined);
    if (!seller) return void response.status(404).json({ error: 'Apply to sell first.' });
    const row = (await pool.query(`${select} WHERE ls.seller_id = $1 ORDER BY ls.created_at DESC LIMIT 1`, [seller.id])).rows[0];
    if (!row) return void response.json({ session: null });
    const open = row.status !== 'ended';
    response.json({ session: { ...(await publicStream(pool, row)), streamKey: open ? row.stream_key : null, server: open ? ingest.rtmp : null, secureServer: open ? ingest.rtmps : null, endedReason: row.ended_reason } });
  });

  router.post('/api/seller/live', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const title = typeof request.body?.title === 'string' ? request.body.title.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120) : '';
    const auctionId = typeof request.body?.auctionId === 'string' && uuidPattern.test(request.body.auctionId) ? request.body.auctionId : null;
    const listingIds = Array.isArray(request.body?.listingIds) ? request.body.listingIds.filter((id: unknown) => typeof id === 'string' && uuidPattern.test(id)).slice(0, 12) : [];
    if (title.length < 3) return void response.status(400).json({ error: 'Give your live video a title, like “New stock: Saturday sale”.' });
    try {
      const seller = await sellerFor(request);
      if (!seller) return void response.status(403).json({ error: 'Apply to sell first.' });
      if (seller.verification_status !== 'verified') return void response.status(403).json({ error: 'You can go live once your seller account is approved.' });
      if (auctionId && !(await pool.query(`SELECT 1 FROM auctions WHERE id = $1 AND seller_id = $2 AND status IN ('scheduled', 'live')`, [auctionId, seller.id])).rowCount) return void response.status(400).json({ error: 'Choose one of your open auctions to pin.' });
      const owned = listingIds.length ? (await pool.query(`SELECT id FROM listings WHERE id = ANY($1::uuid[]) AND seller_id = $2 AND status = 'published'`, [listingIds, seller.id])).rows.map((row) => row.id) : [];
      const existing = (await pool.query(`SELECT id FROM live_streams WHERE seller_id = $1 AND status IN ('waiting', 'live')`, [seller.id])).rows[0];
      if (existing) return void response.status(409).json({ error: 'You already have a live session open. End it first.', id: existing.id });
      const remote = await mux<MuxStream>('POST', '/video/v1/live-streams', {
        playback_policies: ['public'], new_asset_settings: { playback_policies: ['public'] },
        latency_mode: 'low', reconnect_window: 60, max_continuous_duration: 14_400,
        passthrough: `katondo:${seller.id}`.slice(0, 255),
      });
      if (!remote?.stream_key) throw new Error('Mux returned no stream key');
      const created = (await pool.query(`
        INSERT INTO live_streams (seller_id, title, provider_stream_id, stream_key, playback_id, auction_id, listing_ids)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
      `, [seller.id, title, remote.id, remote.stream_key, remote.playback_ids?.[0]?.id ?? null, auctionId, owned])).rows[0];
      if (auctionId) await pool.query(`UPDATE auctions SET live_stream_id = $2 WHERE id = $1`, [auctionId, created.id]);
      void recordActivity(pool, request, 'seller', 'seller.live_created', { subjectType: 'live_stream', subjectId: created.id });
      response.status(201).json({ id: created.id, streamKey: remote.stream_key, server: ingest.rtmp, secureServer: ingest.rtmps });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return void response.status(409).json({ error: 'You already have a live session open. End it first.' });
      console.error('Live create failed', (error as Error).message);
      response.status(503).json({ error: 'Your live session couldn’t be set up. Try again.' });
    }
  });

  router.post('/api/seller/live/:streamId/end', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const streamId = String(request.params.streamId);
    const seller = await sellerFor(request).catch(() => undefined);
    if (!seller || !uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    const row = (await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'seller', ended_reason = 'Ended by the seller.' WHERE id = $1 AND seller_id = $2 AND status IN ('waiting', 'live') RETURNING provider_stream_id`, [streamId, seller.id])).rows[0];
    if (!row) return void response.status(409).json({ error: 'This live session has already ended.' });
    await stopProvider(row.provider_stream_id);
    response.json({ ok: true });
  });

  router.get('/api/admin/live', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator', 'auditor']), async (_request, response) => {
    const rows = await pool.query(`${select} WHERE ls.created_at > NOW() - INTERVAL '7 days' ORDER BY (ls.status = 'live') DESC, ls.created_at DESC LIMIT 50`).catch(() => null);
    if (!rows) return void response.status(503).json({ error: 'Live video is temporarily unavailable.' });
    response.json({ streams: rows.rows.map((row) => ({ id: row.id, title: row.title, status: row.status, sellerName: row.display_name, startedAt: row.started_at, endedAt: row.ended_at, endedBy: row.ended_by, endedReason: row.ended_reason, playbackUrl: playbackUrl(row.status === 'live' ? row.playback_id : row.recording_playback_id) })) });
  });

  router.post('/api/admin/live/:streamId/stop', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator']), async (request: AuthenticatedRequest, response) => {
    const streamId = String(request.params.streamId);
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 500) : '';
    if (!uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    if (reason.length < 5) return void response.status(400).json({ error: 'Say why, in a few words. The seller sees this.' });
    const row = (await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'staff', ended_reason = $2, recording_playback_id = NULL WHERE id = $1 RETURNING provider_stream_id`, [streamId, reason])).rows[0];
    if (!row) return void response.status(404).json({ error: 'Not found.' });
    await stopProvider(row.provider_stream_id);
    void recordActivity(pool, request, 'staff', 'staff.live_stopped', { subjectType: 'live_stream', subjectId: streamId, metadata: { reason } });
    response.json({ ok: true });
  });

  return router;
}
