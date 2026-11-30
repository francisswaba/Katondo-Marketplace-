import express, { type Router } from 'express';
import type { Pool } from 'pg';
import { requireAnyRole, type AuthenticatedRequest, type UserRole } from './access.js';
import { queueEmail } from './email.js';
import { ensurePlatformUser } from './identity.js';

/**
 * Staff access managed inside Katondo. A top administrator (super_administrator, which is only
 * given in Entra) adds a person by email and picks their roles; the person signs in with that
 * email and gets the roles. Every change is audited and emailed to the person.
 */
export const grantableStaffRoles = [
  'administrator', 'seller_reviewer', 'customer_support', 'finance_operator', 'fulfilment_operator', 'platform_operator', 'auditor',
] as const satisfies readonly UserRole[];

const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function cleanRoles(value: unknown): UserRole[] | null {
  if (!Array.isArray(value) || !value.length) return null;
  const roles = [...new Set(value)];
  return roles.every((role) => (grantableStaffRoles as readonly string[]).includes(role as string)) ? roles as UserRole[] : null;
}

/** Roles granted in Katondo for a signed-in person (by account, or by verified email before the first link). */
export async function grantedStaffRoles(pool: Pool, userId: string | null, verifiedEmail: string | null): Promise<UserRole[]> {
  if (!userId && !verifiedEmail) return [];
  const result = await pool.query(`
    SELECT roles FROM staff_access
    WHERE status = 'active' AND (user_id = $1 OR (user_id IS NULL AND $2::text IS NOT NULL AND email = lower($2)))
  `, [userId, verifiedEmail]);
  return [...new Set(result.rows.flatMap((row) => row.roles as UserRole[]))];
}

/** Ties a grant made by email to the account that signed in with it. */
export async function linkStaffAccess(pool: Pool, userId: string, verifiedEmail: string | null) {
  if (!verifiedEmail) return;
  await pool.query(`UPDATE staff_access SET user_id = $1, updated_at = NOW() WHERE status = 'active' AND user_id IS NULL AND email = lower($2)`, [userId, verifiedEmail]);
}

export function createStaffAccessRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  const topAdmin = requireAnyRole(['super_administrator']);

  async function audit(actorUserId: string, event: string, accessId: string, details: Record<string, unknown>) {
    await pool.query(`INSERT INTO audit_events (actor_user_id, event_type, subject_type, subject_id, details) VALUES ($1, $2, 'staff_access', $3, $4)`, [actorUserId, event, accessId, JSON.stringify(details)]);
  }

  router.get('/api/admin/staff-access', authenticate, requireAnyRole(['super_administrator', 'auditor']), async (_request, response) => {
    try {
      const result = await pool.query(`
        SELECT a.id, a.email, a.roles, a.status, a.created_at, a.removed_at, a.user_id IS NOT NULL AS signed_in,
               sm.staff_number, sm.display_name, g.display_name AS granted_by
        FROM staff_access a
        LEFT JOIN staff_members sm ON sm.user_id = a.user_id
        LEFT JOIN staff_members g ON g.user_id = a.granted_by_user_id
        ORDER BY a.status, a.created_at DESC
        LIMIT 500
      `);
      response.json({ access: result.rows, grantableRoles: grantableStaffRoles });
    } catch (error) {
      console.error('Staff access list failed', error);
      response.status(503).json({ error: 'Staff access is temporarily unavailable.' });
    }
  });

  router.post('/api/admin/staff-access', authenticate, topAdmin, async (request: AuthenticatedRequest, response) => {
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const roles = cleanRoles(request.body?.roles);
    if (!emailPattern.test(email) || email.length > 254) return void response.status(400).json({ error: 'Enter the email address they sign in to Katondo with.' });
    if (!roles) return void response.status(400).json({ error: 'Choose at least one role. Top administrator can only be given in Entra.' });
    try {
      const actorUserId = await ensurePlatformUser(pool, request.user!);
      if (request.user!.email && email === request.user!.email.toLowerCase()) return void response.status(400).json({ error: 'You can’t change your own staff access.' });
      const existing = await pool.query(`SELECT id FROM staff_access WHERE email = $1 AND status = 'active'`, [email]);
      if (existing.rowCount) return void response.status(409).json({ error: 'That person already has staff access. Change their roles instead.' });
      const user = await pool.query(`SELECT id FROM users WHERE lower(email) = $1 AND status = 'active' LIMIT 1`, [email]);
      const created = await pool.query(`
        INSERT INTO staff_access (email, user_id, roles, granted_by_user_id) VALUES ($1, $2, $3, $4) RETURNING id
      `, [email, user.rows[0]?.id ?? null, roles, actorUserId]);
      await audit(actorUserId, 'staff.access_granted', created.rows[0].id, { email, roles });
      void queueEmail(pool, { to: email, userId: user.rows[0]?.id ?? null, template: 'staff_access_granted', params: { roles: roles.join(','), name: null } });
      response.status(201).json({ id: created.rows[0].id });
    } catch (error) {
      console.error('Staff access grant failed', error);
      response.status(503).json({ error: 'Staff access couldn’t be saved. Try again.' });
    }
  });

  router.patch('/api/admin/staff-access/:accessId', authenticate, topAdmin, async (request: AuthenticatedRequest, response) => {
    const roles = cleanRoles(request.body?.roles);
    if (!roles) return void response.status(400).json({ error: 'Choose at least one role. To take all access away, remove it instead.' });
    try {
      const actorUserId = await ensurePlatformUser(pool, request.user!);
      const result = await pool.query(`
        UPDATE staff_access SET roles = $2, updated_at = NOW()
        WHERE id::text = $1 AND status = 'active' AND (user_id IS NULL OR user_id <> $3)
        RETURNING id, email, user_id
      `, [String(request.params.accessId), roles, actorUserId]);
      if (!result.rowCount) return void response.status(404).json({ error: 'Staff access not found, or it’s your own.' });
      await audit(actorUserId, 'staff.access_changed', result.rows[0].id, { email: result.rows[0].email, roles });
      void queueEmail(pool, { to: result.rows[0].email, userId: result.rows[0].user_id, template: 'staff_access_changed', params: { roles: roles.join(',') } });
      response.json({ ok: true });
    } catch (error) {
      console.error('Staff access change failed', error);
      response.status(503).json({ error: 'Staff access couldn’t be saved. Try again.' });
    }
  });

  router.delete('/api/admin/staff-access/:accessId', authenticate, topAdmin, async (request: AuthenticatedRequest, response) => {
    try {
      const actorUserId = await ensurePlatformUser(pool, request.user!);
      const result = await pool.query(`
        UPDATE staff_access SET status = 'removed', removed_at = NOW(), removed_by_user_id = $2, updated_at = NOW()
        WHERE id::text = $1 AND status = 'active' AND (user_id IS NULL OR user_id <> $2)
        RETURNING id, email, user_id
      `, [String(request.params.accessId), actorUserId]);
      if (!result.rowCount) return void response.status(404).json({ error: 'Staff access not found, or it’s your own.' });
      if (result.rows[0].user_id) await pool.query(`UPDATE staff_members SET roles = '{}', updated_at = NOW() WHERE user_id = $1`, [result.rows[0].user_id]);
      await audit(actorUserId, 'staff.access_removed', result.rows[0].id, { email: result.rows[0].email });
      void queueEmail(pool, { to: result.rows[0].email, userId: result.rows[0].user_id, template: 'staff_access_removed', params: {} });
      response.json({ ok: true });
    } catch (error) {
      console.error('Staff access removal failed', error);
      response.status(503).json({ error: 'Staff access couldn’t be removed. Try again.' });
    }
  });

  return router;
}
