import { randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import sharp, { type Metadata, type Sharp } from 'sharp';
import type { AuthenticatedRequest } from './access.js';
import { findPlatformUserId } from './identity.js';
import { assessPhoto, type PhotoQuality } from './photoQuality.js';

/**
 * Listing photos and videos.
 *
 * Sellers upload through the API (POST /api/seller/media). Photos are checked, turned upright,
 * shrunk to at most 1600 px, re-encoded as WebP and stripped of hidden details such as GPS
 * location; a 480 px thumbnail is made too. Videos (MP4, MOV, WebM, up to 60 MB) are stored as
 * sent. Files go to a private S3-compatible bucket (Railway). Anyone can view them through
 * GET /media/<key>, which redirects to a short-lived signed link, so the bucket stays private.
 *
 * Variables: MEDIA_S3_ENDPOINT, MEDIA_S3_BUCKET, MEDIA_S3_ACCESS_KEY_ID, MEDIA_S3_SECRET_ACCESS_KEY,
 * MEDIA_S3_REGION (optional), MEDIA_BASE_URL (public address of /media, e.g. https://api.example/media).
 */

type Database = Pool | PoolClient;
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const videoTypes = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
export const mediaLimits = { imageBytes: 15 * 1024 * 1024, videoBytes: 60 * 1024 * 1024, imagesPerListing: 10, videosPerListing: 1, uploadsPerDay: 200 };
const keyPattern = /^listings\/[0-9a-f-]{36}\/[0-9a-f-]{36}(_thumb)?\.(webp|mp4|mov|webm)$/;

export function mediaEnabled() {
  return Boolean(process.env.MEDIA_S3_ENDPOINT && process.env.MEDIA_S3_BUCKET && process.env.MEDIA_S3_ACCESS_KEY_ID && process.env.MEDIA_S3_SECRET_ACCESS_KEY);
}

let client: S3Client | null = null;
function s3() {
  client ??= new S3Client({
    endpoint: process.env.MEDIA_S3_ENDPOINT,
    region: process.env.MEDIA_S3_REGION || 'auto',
    forcePathStyle: process.env.MEDIA_S3_PATH_STYLE === 'true',
    credentials: { accessKeyId: process.env.MEDIA_S3_ACCESS_KEY_ID!, secretAccessKey: process.env.MEDIA_S3_SECRET_ACCESS_KEY! },
  });
  return client;
}
const bucket = () => process.env.MEDIA_S3_BUCKET!;

/** Stores one private object (for example a proof-of-delivery photo). Not reachable through /media. */
export async function putPrivateObject(key: string, body: Buffer, contentType: string) {
  await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

/** A 15-minute signed link for a private object. */
export function privateObjectUrl(key: string) {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 900 });
}

/** Removes files from the bucket. Never throws: a leftover file is better than a failed request. */
export async function deleteMediaObjects(keys: Array<string | null | undefined>) {
  const objects = keys.filter((key): key is string => Boolean(key)).map((Key) => ({ Key }));
  if (!objects.length || !mediaEnabled()) return;
  for (let start = 0; start < objects.length; start += 1000) {
    await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: objects.slice(start, start + 1000), Quiet: true } }))
      .catch((error) => console.error('Media delete failed', (error as Error).message));
  }
}

function detectVideo(buffer: Buffer): string | null {
  if (buffer.length > 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    return buffer.toString('ascii', 8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4';
  }
  if (buffer.length > 4 && buffer.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  return null;
}

/** Attaches uploads to a listing in the given order (replacing what it had). Call inside a transaction. */
export async function attachMediaToListing(database: Database, sellerId: string, listingId: string, uploadIds: string[]) {
  const unique = [...new Set(uploadIds)];
  const found = unique.length
    ? (await database.query(`SELECT id, media_type, object_key, thumbnail_key, listing_id FROM media_uploads WHERE seller_id = $1 AND id = ANY($2::uuid[])`, [sellerId, unique])).rows
    : [];
  if (found.length !== unique.length || found.some((row) => row.listing_id && row.listing_id !== listingId)) {
    return { error: 'One of the photos or videos wasn’t found. Upload it again.' };
  }
  const byId = new Map(found.map((row) => [row.id, row]));
  const ordered = unique.map((id) => byId.get(id)!);
  if (ordered.filter((row) => row.media_type === 'image').length > mediaLimits.imagesPerListing) return { error: `Add up to ${mediaLimits.imagesPerListing} photos.` };
  if (ordered.filter((row) => row.media_type === 'video').length > mediaLimits.videosPerListing) return { error: 'Add one video at most.' };
  const removed = (await database.query(`
    SELECT id, object_key, thumbnail_key FROM media_uploads WHERE listing_id = $1 AND NOT (id = ANY($2::uuid[]))
  `, [listingId, unique])).rows;
  await database.query(`DELETE FROM listing_media WHERE listing_id = $1`, [listingId]);
  for (const [index, row] of ordered.entries()) {
    await database.query(`
      INSERT INTO listing_media (listing_id, media_type, object_key, thumbnail_key, sort_order, upload_id)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [listingId, row.media_type, row.object_key, row.thumbnail_key, index, row.id]);
  }
  if (unique.length) await database.query(`UPDATE media_uploads SET listing_id = $1 WHERE id = ANY($2::uuid[])`, [listingId, unique]);
  if (removed.length) await database.query(`DELETE FROM media_uploads WHERE id = ANY($1::uuid[])`, [removed.map((row) => row.id)]);
  return { removedKeys: removed.flatMap((row) => [row.object_key, row.thumbnail_key]) };
}

/** Deletes uploads never attached to a listing within a day, and their files. */
export async function purgeUnattachedMedia(pool: Pool) {
  const stale = await pool.query(`DELETE FROM media_uploads WHERE listing_id IS NULL AND created_at < NOW() - INTERVAL '1 day' RETURNING object_key, thumbnail_key`);
  await deleteMediaObjects(stale.rows.flatMap((row) => [row.object_key, row.thumbnail_key]));
  return stale.rowCount ?? 0;
}

export function createMediaRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();

  // Viewing: a stable address that sends the browser to a fresh signed link.
  router.get(/^\/media\/(.+)$/, async (request, response) => {
    const key = decodeURIComponent((request.params as Record<string, string>)[0] ?? '');
    if (!mediaEnabled() || !keyPattern.test(key)) return void response.status(404).end();
    try {
      const url = await getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 3600 });
      response.set('Cache-Control', 'public, max-age=1800');
      response.redirect(302, url);
    } catch (error) {
      console.error('Media link failed', (error as Error).message);
      response.status(503).end();
    }
  });

  async function sellerFor(request: AuthenticatedRequest) {
    const userId = await findPlatformUserId(pool, request.user!);
    if (!userId) return null;
    const result = await pool.query(`SELECT id, verification_status FROM sellers WHERE user_id = $1`, [userId]);
    return result.rows[0] as { id: string; verification_status: string } | undefined ?? null;
  }

  const rawBody = express.raw({ type: () => true, limit: mediaLimits.videoBytes });

  router.post('/api/seller/media', authenticate, rawBody, async (request: AuthenticatedRequest, response) => {
    if (!mediaEnabled()) return void response.status(503).json({ error: 'Photo uploads aren’t switched on yet.' });
    const body = request.body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) return void response.status(400).json({ error: 'Choose a photo or video to upload.' });
    try {
      const seller = await sellerFor(request);
      if (!seller) return void response.status(403).json({ error: 'Apply to sell before adding photos.' });
      if (['rejected', 'suspended'].includes(seller.verification_status)) return void response.status(403).json({ error: 'Your seller account can’t add photos right now.' });
      const today = await pool.query(`SELECT COUNT(*)::int AS count FROM media_uploads WHERE seller_id = $1 AND created_at > NOW() - INTERVAL '1 day'`, [seller.id]);
      if (today.rows[0].count >= mediaLimits.uploadsPerDay) return void response.status(429).json({ error: 'You’ve uploaded a lot today. Try again tomorrow.' });

      const id = randomUUID();
      const prefix = `listings/${seller.id}/${id}`;
      const declared = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      let quality: PhotoQuality | null = null;
      let record: { mediaType: 'image' | 'video'; key: string; thumbKey: string | null; contentType: string; size: number; width: number | null; height: number | null };

      if (imageTypes.has(declared) || declared.startsWith('image/')) {
        if (body.length > mediaLimits.imageBytes) return void response.status(413).json({ error: 'That photo is too large. Photos can be up to 15 MB.' });
        let image: Sharp;
        let meta: Metadata;
        try {
          image = sharp(body, { failOn: 'error', limitInputPixels: 50_000_000 });
          meta = await image.metadata();
        } catch {
          return void response.status(415).json({ error: 'That file isn’t a photo we can read. Use a JPEG, PNG or WebP photo.' });
        }
        if (!meta.format || !['jpeg', 'png', 'webp'].includes(meta.format)) {
          return void response.status(415).json({ error: 'Use a JPEG, PNG or WebP photo.' });
        }
        // Advice only: never blocks the upload, and a failed check is ignored.
        quality = await assessPhoto(body).catch(() => null);
        // rotate() turns the photo upright; sharp drops hidden details (such as GPS) unless told to keep them.
        const main = await image.clone().rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
        const thumb = await image.clone().rotate().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
        record = { mediaType: 'image', key: `${prefix}.webp`, thumbKey: `${prefix}_thumb.webp`, contentType: 'image/webp', size: main.data.length, width: main.info.width, height: main.info.height };
        await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: record.key, Body: main.data, ContentType: 'image/webp', CacheControl: 'public, max-age=31536000, immutable' }));
        await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: record.thumbKey!, Body: thumb, ContentType: 'image/webp', CacheControl: 'public, max-age=31536000, immutable' }));
      } else {
        const detected = detectVideo(body);
        if (!detected || !videoTypes.has(detected)) return void response.status(415).json({ error: 'Use an MP4, MOV or WebM video, or a JPEG, PNG or WebP photo.' });
        if (body.length > mediaLimits.videoBytes) return void response.status(413).json({ error: 'That video is too large. Videos can be up to 60 MB.' });
        const extension = detected === 'video/quicktime' ? 'mov' : detected === 'video/webm' ? 'webm' : 'mp4';
        record = { mediaType: 'video', key: `${prefix}.${extension}`, thumbKey: null, contentType: detected, size: body.length, width: null, height: null };
        await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: record.key, Body: body, ContentType: detected, CacheControl: 'public, max-age=31536000, immutable' }));
      }

      await pool.query(`
        INSERT INTO media_uploads (id, seller_id, media_type, object_key, thumbnail_key, content_type, byte_size, width, height)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [id, seller.id, record.mediaType, record.key, record.thumbKey, record.contentType, record.size, record.width, record.height]);
      const base = (process.env.MEDIA_BASE_URL ?? '').replace(/\/$/, '');
      response.status(201).json({
        upload: { id, type: record.mediaType, url: `${base}/${record.key}`, thumbnailUrl: record.thumbKey ? `${base}/${record.thumbKey}` : null, ...(quality && quality.warnings.length ? { quality: { warnings: quality.warnings, messages: quality.messages } } : {}) },
      });
    } catch (error) {
      console.error('Media upload failed', (error as Error).message);
      response.status(503).json({ error: 'That upload didn’t go through. Try again in a moment.' });
    }
  });

  // Remove an upload that isn't on a listing yet (on a listing, it's removed by saving the listing without it).
  router.delete('/api/seller/media/:uploadId', authenticate, async (request: AuthenticatedRequest, response) => {
    try {
      const seller = await sellerFor(request);
      if (!seller) return void response.status(404).json({ error: 'Not found.' });
      const removed = await pool.query(`
        DELETE FROM media_uploads WHERE id::text = $1 AND seller_id = $2 AND listing_id IS NULL RETURNING object_key, thumbnail_key
      `, [String(request.params.uploadId), seller.id]);
      if (!removed.rowCount) return void response.status(404).json({ error: 'Not found.' });
      await deleteMediaObjects([removed.rows[0].object_key, removed.rows[0].thumbnail_key]);
      response.json({ removed: true });
    } catch (error) {
      console.error('Media removal failed', (error as Error).message);
      response.status(503).json({ error: 'That didn’t work. Try again.' });
    }
  });

  return router;
}

/** Hourly clean-up of uploads that never made it onto a listing. */
export function startMediaCleanup(pool: Pool) {
  console.log(mediaEnabled() ? 'Photo and video storage on.' : 'Photo and video storage off (MEDIA_S3_* not set).');
  setInterval(() => { purgeUnattachedMedia(pool).catch(() => undefined); }, 3_600_000).unref();
}
