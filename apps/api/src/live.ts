import { randomUUID } from 'node:crypto';
import express, { type Router } from 'express';
import type { Pool } from 'pg';
import { requireAnyRole, type AuthenticatedRequest } from './access.js';
import { recordActivity } from './activity.js';
import { queueEmail } from './email.js';
import { findPlatformUserId } from './identity.js';
import { listingColumns, mapListingRow } from './listings.js';
import { allProviders, anyProviderConfigured, livekitRoom, livekitToken, livekitUrl, liveSettings, providerById, providerIds, saveLiveSettings, type LiveProvider, type ProviderId } from './liveProviders.js';

/**
 * Live video (LIVE_ENABLED=true) through the provider staff choose in /admin (Mux, Cloudflare Stream or LiveKit;
 * see liveProviders.ts).
 *
 * A verified seller starts a live session; Katondo asks the active provider for a private stream key. The seller sends
 * video to it from the Katondo app, a streaming app such as Larix Broadcaster, OBS on a computer, or (Cloudflare and
 * LiveKit) a web page. Buyers watch on Katondo, with the seller's chosen items and a pinned auction beside the video.
 * A background check asks the provider every few seconds whether each session is on air. Recordings (where the provider
 * keeps one) stay watchable for 7 days. Staff can stop any stream.
 *
 * Variables: LIVE_ENABLED, LIVE_PROVIDER (default until staff choose), and each provider's keys (see liveProviders.ts).
 */

export const liveEnabled = () => process.env.LIVE_ENABLED === 'true' && anyProviderConfigured();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const providerOf = (row: { provider?: string }): LiveProvider => providerById(row.provider) ?? providerById('mux')!;
const refOf = (row: { provider_stream_id: string | null; provider_data?: Record<string, any> | null }) => ({ providerStreamId: row.provider_stream_id ?? '', data: row.provider_data ?? {} });

async function stopProvider(row: { provider?: string; provider_stream_id: string | null; provider_data?: Record<string, any> | null }) {
  if (!row.provider_stream_id) return;
  await providerOf(row).stop(refOf(row)).catch(() => undefined);
}

/** Keeps each session's status in step with its provider. */
export async function checkLiveStreams(pool: Pool) {
  const streams = await pool.query(`
    SELECT ls.id, ls.status, ls.provider, ls.provider_data, ls.provider_stream_id, ls.idle_since, ls.created_at, ls.title, ls.seller_id, s.display_name
    FROM live_streams ls JOIN sellers s ON s.id = ls.seller_id
    WHERE ls.status IN ('waiting', 'live') OR (ls.status = 'ended' AND ls.recording_playback_id IS NULL AND ls.ended_at > NOW() - INTERVAL '2 hours')
    ORDER BY ls.created_at LIMIT 50
  `);
  for (const stream of streams.rows) {
    try {
      const provider = providerOf(stream);
      if (!provider.configured()) continue;
      const remote = await provider.status(refOf(stream), stream.status === 'ended');
      if (!remote) continue;
      await pool.query(`UPDATE live_streams SET checked_at = NOW() WHERE id = $1`, [stream.id]);
      if (stream.status === 'ended') {
        if (remote.recordingId) await pool.query(`UPDATE live_streams SET recording_playback_id = $2 WHERE id = $1`, [stream.id, remote.recordingId]);
        continue;
      }
      if (remote.active) {
        const started = await pool.query(`UPDATE live_streams SET status = 'live', started_at = COALESCE(started_at, NOW()), idle_since = NULL WHERE id = $1 AND status = 'waiting' RETURNING id`, [stream.id]);
        if (!started.rowCount) await pool.query(`UPDATE live_streams SET idle_since = NULL WHERE id = $1`, [stream.id]);
        if (started.rowCount) {
          const followers = await pool.query(`SELECT u.id, u.email FROM followed_shops f JOIN users u ON u.id = f.user_id LEFT JOIN user_preferences p ON p.user_id = u.id WHERE f.seller_id = $1 AND u.status = 'active' AND COALESCE(p.live_alerts, TRUE)`, [stream.seller_id]);
          for (const follower of followers.rows) await queueEmail(pool, { to: follower.email, userId: follower.id, template: 'live_started', preference: 'auction_emails', params: { sellerName: stream.display_name, title: stream.title, streamId: stream.id }, dedupe: { key: `live:${stream.id}:${follower.id}`, minutes: 240 } });
        }
      } else if (stream.status === 'live') {
        // The provider keeps a stream open for a short while after the signal drops, in case the seller reconnects.
        if (!stream.idle_since) await pool.query(`UPDATE live_streams SET idle_since = NOW() WHERE id = $1`, [stream.id]);
        else if (Date.now() - new Date(stream.idle_since).getTime() > 120_000) {
          await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'system', ended_reason = 'The video stopped.' WHERE id = $1`, [stream.id]);
          await stopProvider(stream);
        }
      } else if (Date.now() - new Date(stream.created_at).getTime() > 6 * 3_600_000) {
        await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'system', ended_reason = 'Never went live.' WHERE id = $1`, [stream.id]);
        await stopProvider(stream);
      }
    } catch (error) {
      console.error('Live check failed', stream.id, (error as Error).message);
    }
  }
}

/**
 * Deletes the recording and the stream at the provider 7 days after a live video ended, as the privacy notice says.
 * A stream is marked done only once the provider has confirmed (or says it no longer has it), so a failure is retried.
 */
export async function purgeOldRecordings(pool: Pool) {
  const old = await pool.query(`
    SELECT id, provider, provider_data, provider_stream_id FROM live_streams
    WHERE status = 'ended' AND recording_deleted_at IS NULL AND provider_stream_id IS NOT NULL AND ended_at < NOW() - INTERVAL '7 days'
    ORDER BY ended_at LIMIT 20
  `);
  for (const stream of old.rows) {
    try {
      const provider = providerOf(stream);
      if (!provider.configured()) continue;
      await provider.purge(refOf(stream));
      await pool.query(`UPDATE live_streams SET recording_deleted_at = NOW(), recording_playback_id = NULL, stream_key = NULL, provider_data = '{}'::jsonb WHERE id = $1`, [stream.id]);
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
  const provider = providerOf(row);
  return {
    id: row.id, title: row.title, status: row.status, sellerId: row.seller_id, sellerName: row.display_name,
    startedAt: row.started_at, endedAt: row.ended_at,
    provider: provider.id, player: provider.features.hls ? 'hls' : 'livekit',
    playbackUrl: live ? provider.playbackUrl(row.playback_id) : provider.playbackUrl(row.recording_playback_id),
    posterUrl: live ? provider.posterUrl(row.playback_id) : provider.posterUrl(row.recording_playback_id),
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

  // Public: a pass to watch a LiveKit session (LiveKit has no standard player address; viewers join a room).
  router.get('/api/live/:streamId/watch-token', requireLive, async (request, response) => {
    const streamId = String(request.params.streamId);
    if (!uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    const row = (await pool.query(`SELECT status, provider, provider_data FROM live_streams WHERE id = $1`, [streamId]).catch(() => null))?.rows[0];
    if (!row || row.provider !== 'livekit' || !['waiting', 'live'].includes(row.status) || !row.provider_data?.room) return void response.status(404).json({ error: 'This live video isn’t available.' });
    response.json({ url: livekitUrl(), token: await livekitToken(row.provider_data.room, `viewer-${randomUUID()}`, false) });
  });

  const sessionFor = async (request: AuthenticatedRequest, streamId: string) => {
    const seller = await sellerFor(request).catch(() => undefined);
    if (!seller || !uuidPattern.test(streamId)) return null;
    const row = (await pool.query(`${select} WHERE ls.id = $1 AND ls.seller_id = $2`, [streamId, seller.id]).catch(() => null))?.rows[0];
    return row ? { seller, row } : null;
  };

  // Seller: their current session, with the private stream key.
  router.get('/api/seller/live', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const seller = await sellerFor(request).catch(() => undefined);
    if (!seller) return void response.status(404).json({ error: 'Apply to sell first.' });
    const row = (await pool.query(`${select} WHERE ls.seller_id = $1 ORDER BY ls.created_at DESC LIMIT 1`, [seller.id])).rows[0];
    const settings = await liveSettings(pool);
    const active = providerById(settings.provider)!;
    // What a new session would offer, so the screen can show the right options before one is created.
    const options = { provider: active.id, browser: active.features.browser, simulcast: active.features.simulcast && settings.simulcastEnabled, recording: active.features.recording };
    if (!row) return void response.json({ session: null, options });
    const open = row.status !== 'ended';
    const provider = providerOf(row);
    response.json({
      options,
      session: {
        ...(await publicStream(pool, row)),
        streamKey: open ? row.stream_key : null, server: open ? row.provider_data?.server ?? null : null, secureServer: open ? row.provider_data?.secureServer ?? null : null,
        browser: open && provider.features.browser, destinations: open ? row.provider_data?.destinations ?? [] : [], endedReason: row.ended_reason,
      },
    });
  });

  router.post('/api/seller/live', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const title = typeof request.body?.title === 'string' ? request.body.title.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120) : '';
    const auctionId = typeof request.body?.auctionId === 'string' && uuidPattern.test(request.body.auctionId) ? request.body.auctionId : null;
    const listingIds = Array.isArray(request.body?.listingIds) ? request.body.listingIds.filter((id: unknown) => typeof id === 'string' && uuidPattern.test(id)).slice(0, 12) : [];
    if (title.length < 3) return void response.status(400).json({ error: 'Give your live video a title, like “New stock: Saturday sale”.' });
    const wanted = Array.isArray(request.body?.destinations) ? request.body.destinations.slice(0, 3) : [];
    const destinations: Array<{ label: string; url: string; streamKey: string }> = [];
    for (const item of wanted) {
      const label = typeof item?.label === 'string' ? item.label.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40) : '';
      const url = typeof item?.url === 'string' ? item.url.trim().slice(0, 500) : '';
      const streamKey = typeof item?.streamKey === 'string' ? item.streamKey.trim().slice(0, 500) : '';
      if (!label && !url && !streamKey) continue;
      if (!label || !/^rtmps?:\/\/[^\s]+$/i.test(url) || !streamKey) return void response.status(400).json({ error: 'For each extra place to stream to, fill in a name, the server address (starting with rtmp:// or rtmps://) and the stream key.' });
      destinations.push({ label, url, streamKey });
    }
    let created: Awaited<ReturnType<LiveProvider['create']>> | null = null;
    let provider: LiveProvider | null = null;
    try {
      const seller = await sellerFor(request);
      if (!seller) return void response.status(403).json({ error: 'Apply to sell first.' });
      if (seller.verification_status !== 'verified') return void response.status(403).json({ error: 'You can go live once your seller account is approved.' });
      if (auctionId && !(await pool.query(`SELECT 1 FROM auctions WHERE id = $1 AND seller_id = $2 AND status IN ('scheduled', 'live')`, [auctionId, seller.id])).rowCount) return void response.status(400).json({ error: 'Choose one of your open auctions to pin.' });
      const owned = listingIds.length ? (await pool.query(`SELECT id FROM listings WHERE id = ANY($1::uuid[]) AND seller_id = $2 AND status = 'published'`, [listingIds, seller.id])).rows.map((row) => row.id) : [];
      const existing = (await pool.query(`SELECT id FROM live_streams WHERE seller_id = $1 AND status IN ('waiting', 'live')`, [seller.id])).rows[0];
      if (existing) return void response.status(409).json({ error: 'You already have a live session open. End it first.', id: existing.id });
      const settings = await liveSettings(pool);
      provider = providerById(settings.provider)!;
      if (!provider.configured()) {
        console.error(`Live provider ${provider.id} is chosen in /admin but its keys are not set`);
        return void response.status(503).json({ error: 'Live video isn’t ready yet. Try again later.' });
      }
      if (destinations.length && !(settings.simulcastEnabled && provider.addDestination)) return void response.status(400).json({ error: 'Sending your video to other sites isn’t available right now.' });
      const streamId = randomUUID();
      created = await provider.create({ streamId, sellerId: seller.id, title });
      const ref = { providerStreamId: created.providerStreamId, data: created.data };
      const sent: string[] = [];
      const failed: string[] = [];
      for (const destination of destinations) {
        try { await provider.addDestination!(ref, destination); sent.push(destination.label); } catch { failed.push(destination.label); }
      }
      const data = { ...created.data, server: created.server, secureServer: created.secureServer, destinations: sent };
      await pool.query(`
        INSERT INTO live_streams (id, seller_id, title, provider, provider_stream_id, stream_key, playback_id, provider_data, auction_id, listing_ids)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [streamId, seller.id, title, provider.id, created.providerStreamId, created.streamKey, created.playbackId, JSON.stringify(data), auctionId, owned]);
      if (auctionId) await pool.query(`UPDATE auctions SET live_stream_id = $2 WHERE id = $1`, [auctionId, streamId]);
      void recordActivity(pool, request, 'seller', 'seller.live_created', { subjectType: 'live_stream', subjectId: streamId });
      response.status(201).json({ id: streamId, streamKey: created.streamKey, server: created.server, secureServer: created.secureServer, failedDestinations: failed });
    } catch (error) {
      // The provider made a stream but we couldn't save it: shut it down so it isn't left running.
      if (created && provider) await provider.purge({ providerStreamId: created.providerStreamId, data: created.data }).catch(() => undefined);
      if ((error as { code?: string }).code === '23505') return void response.status(409).json({ error: 'You already have a live session open. End it first.' });
      console.error('Live create failed', (error as Error).message);
      response.status(503).json({ error: 'Your live session couldn’t be set up. Try again.' });
    }
  });

  // Seller: a pass to go live from a web page (LiveKit), or the private address to broadcast to (Cloudflare).
  router.post('/api/seller/live/:streamId/browser', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const found = await sessionFor(request, String(request.params.streamId));
    if (!found) return void response.status(404).json({ error: 'Not found.' });
    const { seller, row } = found;
    if (row.status === 'ended') return void response.status(409).json({ error: 'This live session has already ended.' });
    if (row.provider === 'livekit' && row.provider_data?.room) return void response.json({ kind: 'livekit', url: livekitUrl(), token: await livekitToken(row.provider_data.room, `seller-${seller.id}`, true) });
    if (row.provider === 'cloudflare' && row.provider_data?.whipUrl) return void response.json({ kind: 'whip', url: row.provider_data.whipUrl });
    response.status(400).json({ error: 'This live session can’t be started from a web page. Use the Katondo app or OBS.' });
  });

  router.post('/api/seller/live/:streamId/end', authenticate, requireLive, async (request: AuthenticatedRequest, response) => {
    const streamId = String(request.params.streamId);
    const seller = await sellerFor(request).catch(() => undefined);
    if (!seller || !uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    const row = (await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'seller', ended_reason = 'Ended by the seller.' WHERE id = $1 AND seller_id = $2 AND status IN ('waiting', 'live') RETURNING provider, provider_data, provider_stream_id`, [streamId, seller.id])).rows[0];
    if (!row) return void response.status(409).json({ error: 'This live session has already ended.' });
    await stopProvider(row);
    response.json({ ok: true });
  });

  router.get('/api/admin/live', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator', 'auditor']), async (_request, response) => {
    const rows = await pool.query(`${select} WHERE ls.created_at > NOW() - INTERVAL '7 days' ORDER BY (ls.status = 'live') DESC, ls.created_at DESC LIMIT 50`).catch(() => null);
    if (!rows) return void response.status(503).json({ error: 'Live video is temporarily unavailable.' });
    response.json({ streams: rows.rows.map((row) => ({ id: row.id, title: row.title, status: row.status, sellerName: row.display_name, startedAt: row.started_at, endedAt: row.ended_at, endedBy: row.ended_by, endedReason: row.ended_reason, provider: row.provider, playbackUrl: providerOf(row).playbackUrl(row.status === 'live' ? row.playback_id : row.recording_playback_id) })) });
  });

  router.post('/api/admin/live/:streamId/stop', authenticate, requireAnyRole(['super_administrator', 'administrator', 'customer_support', 'platform_operator']), async (request: AuthenticatedRequest, response) => {
    const streamId = String(request.params.streamId);
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 500) : '';
    if (!uuidPattern.test(streamId)) return void response.status(404).json({ error: 'Not found.' });
    if (reason.length < 5) return void response.status(400).json({ error: 'Say why, in a few words. The seller sees this.' });
    const row = (await pool.query(`UPDATE live_streams SET status = 'ended', ended_at = NOW(), ended_by = 'staff', ended_reason = $2, recording_playback_id = NULL WHERE id = $1 RETURNING provider, provider_data, provider_stream_id`, [streamId, reason])).rows[0];
    if (!row) return void response.status(404).json({ error: 'Not found.' });
    await stopProvider(row);
    void recordActivity(pool, request, 'staff', 'staff.live_stopped', { subjectType: 'live_stream', subjectId: streamId, metadata: { reason } });
    response.json({ ok: true });
  });

  // Staff: which provider runs live video. Keys stay in environment variables; here staff only choose.
  const liveSettingsPayload = async () => {
    const settings = await liveSettings(pool);
    const open = (await pool.query(`SELECT COUNT(*)::int AS count FROM live_streams WHERE status IN ('waiting', 'live')`)).rows[0]?.count ?? 0;
    const changes = (await pool.query(`
      SELECT e.key, e.new_value, e.created_at, m.display_name FROM platform_setting_events e LEFT JOIN staff_members m ON m.user_id = e.actor_user_id
      WHERE e.key LIKE 'live.%' ORDER BY e.created_at DESC LIMIT 8
    `).catch(() => ({ rows: [] }))).rows;
    return {
      switchedOn: process.env.LIVE_ENABLED === 'true', provider: settings.provider, simulcastEnabled: settings.simulcastEnabled, openSessions: open,
      providers: allProviders().map((provider) => ({ id: provider.id, label: provider.label, summary: provider.summary, configured: provider.configured(), features: provider.features })),
      changes: changes.map((change) => ({ what: change.key === 'live.provider' ? `Provider set to ${providerById(change.new_value?.provider)?.label ?? 'unknown'}` : `Sending to other sites ${change.new_value?.enabled ? 'allowed' : 'turned off'}`, by: change.display_name ?? 'Staff', at: change.created_at })),
    };
  };
  router.get('/api/admin/settings/live', authenticate, requireAnyRole(['super_administrator', 'administrator', 'platform_operator', 'auditor']), async (_request, response) => {
    try { response.json(await liveSettingsPayload()); } catch (error) { console.error('Live settings failed', error); response.status(503).json({ error: 'Live settings are temporarily unavailable.' }); }
  });
  router.put('/api/admin/settings/live', authenticate, requireAnyRole(['super_administrator', 'administrator']), async (request: AuthenticatedRequest, response) => {
    const provider = request.body?.provider === undefined ? undefined : providerById(String(request.body.provider));
    if (request.body?.provider !== undefined && !provider) return void response.status(400).json({ error: `Choose one of: ${providerIds.join(', ')}.` });
    if (provider && !provider.configured()) return void response.status(400).json({ error: `${provider.label} isn’t set up yet. Add its keys to the server first.` });
    if (request.body?.simulcastEnabled !== undefined && typeof request.body.simulcastEnabled !== 'boolean') return void response.status(400).json({ error: 'Choose on or off.' });
    if (!provider && request.body?.simulcastEnabled === undefined) return void response.status(400).json({ error: 'Nothing to change.' });
    try {
      const actor = await findPlatformUserId(pool, request.user!);
      await saveLiveSettings(pool, actor ?? null, { provider: provider?.id as ProviderId | undefined, simulcastEnabled: request.body?.simulcastEnabled });
      response.json(await liveSettingsPayload());
    } catch (error) {
      console.error('Live settings update failed', error);
      response.status(503).json({ error: 'Live settings couldn’t be saved.' });
    }
  });

  return router;
}
