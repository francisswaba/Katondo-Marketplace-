import express, { type Router } from 'express';
import type { Pool } from 'pg';
import { capabilitiesForRoles, requireAnyRole, staffRoles, type AuthenticatedRequest } from './access.js';
import { getMarketConfiguration } from './market.js';
import { cachedReconciliation } from './reconciliation.js';

/**
 * GET /api/admin/summary: what needs a person's attention, in a handful of cheap counts.
 * Each group is only worked out (and only returned) for staff whose roles can see it.
 * The staff Overview asks for this every 30 seconds while it is on screen, and not at all otherwise.
 */
export function createAdminSummaryRouter(pool: Pool, authenticate: express.RequestHandler): Router {
  const router = express.Router();
  router.get('/api/admin/summary', authenticate, requireAnyRole(staffRoles), async (request: AuthenticatedRequest, response) => {
    const market = getMarketConfiguration();
    const can = capabilitiesForRoles(request.user!.roles);
    const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0] as Record<string, string>;
    try {
      const [sellers, support, reports, money, live] = await Promise.all([
        can.viewSellerApplications ? one(`
          SELECT COUNT(*) AS waiting, COUNT(*) FILTER (WHERE a.accepted_at < NOW() - INTERVAL '24 hours') AS over_day
          FROM sellers s JOIN seller_applications a ON a.seller_id = s.id
          WHERE s.verification_status IN ('pending', 'in_review') AND a.country_code = $1`, [market.countryCode]) : null,
        can.viewSupportCases ? one(`
          SELECT COUNT(*) FILTER (WHERE status <> 'resolved') AS open,
            COUNT(*) FILTER (WHERE status <> 'resolved' AND ((first_response_at IS NULL AND first_response_due_at < NOW()) OR resolution_due_at < NOW())) AS overdue,
            COUNT(*) FILTER (WHERE status <> 'resolved' AND assigned_to_user_id IS NULL) AS unassigned
          FROM support_cases WHERE status <> 'resolved'`) : null,
        can.handleMessageReports ? one(`SELECT COUNT(*) AS open FROM conversation_reports WHERE status = 'open'`) : null,
        can.viewPayments ? (async () => {
          const counts = await one(`
            SELECT (SELECT COUNT(*) FROM payout_records WHERE status IN ('queued', 'on_hold', 'failed')) AS payouts,
                   (SELECT COUNT(*) FROM refund_records WHERE status = 'manual') AS card_refunds`);
          const { checks } = await cachedReconciliation(pool);
          return { payouts: counts.payouts, card_refunds: counts.card_refunds, flagged: String(checks.reduce((sum, check) => sum + check.count, 0)), flagged_high: String(checks.filter((check) => check.severity === 'high').reduce((sum, check) => sum + check.count, 0)) };
        })() : null,
        (can.viewAuctions || can.viewLive) ? one(`
          SELECT (SELECT COUNT(*) FROM auctions WHERE status = 'live') AS auctions,
                 (SELECT COUNT(*) FROM live_streams WHERE status = 'live') AS streams`) : null,
      ]);
      const n = (value: unknown) => Number(value ?? 0);
      response.json({
        generatedAt: new Date().toISOString(),
        sellers: sellers && { waiting: n(sellers.waiting), overDay: n(sellers.over_day) },
        support: support && { open: n(support.open), overdue: n(support.overdue), unassigned: n(support.unassigned) },
        reports: reports && { open: n(reports.open) },
        money: money && { payoutsNeedAttention: n(money.payouts), cardRefundsToSend: n(money.card_refunds), checksFlagged: n(money.flagged), checksHigh: n(money.flagged_high) },
        live: live && { auctionsLive: n(live.auctions), streamsLive: n(live.streams) },
      });
    } catch (error) {
      console.error('Admin summary failed', (error as Error).message);
      response.status(503).json({ error: 'The overview is temporarily unavailable.' });
    }
  });
  return router;
}
