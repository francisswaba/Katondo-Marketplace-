import type { Pool } from 'pg';

/** The seller applications waiting for a decision, oldest first, one page at a time. */
export async function listSellerApplications(pool: Pool, countryCode: string, query: { page?: unknown; pageSize?: unknown; status?: unknown }) {
  const size = Math.min(Math.max(Math.floor(Number(query.pageSize)) || 10, 1), 25);
  const page = Math.max(Math.floor(Number(query.page)) || 1, 1);
  const status = query.status === 'pending' || query.status === 'in_review' ? String(query.status) : null;
  const filter = `s.verification_status IN ('pending', 'in_review') AND ($2::text IS NULL OR s.verification_status = $2) AND a.country_code = $1`;
  const total = Number((await pool.query(`SELECT COUNT(*) AS n FROM sellers s JOIN seller_applications a ON a.seller_id = s.id WHERE ${filter}`, [countryCode, status])).rows[0].n);
  const result = await pool.query(`
    SELECT s.id, s.user_id, s.seller_type, s.display_name, s.verification_status,
           a.legal_name, a.business_registration_number, a.nrc_number, a.contact_phone, a.city, a.country_code, a.accepted_at,
           u.email, u.phone,
           a.contact_confirmed_at, a.duplicate_flags, a.auto_reviewed_at,
           triage.recommendation AS agent_recommendation,
           triage.summary AS agent_summary,
           triage.created_at AS agent_recommended_at
    FROM sellers s
    JOIN seller_applications a ON a.seller_id = s.id
    JOIN users u ON u.id = s.user_id
    LEFT JOIN LATERAL (
      SELECT recommendation, summary, created_at
      FROM agent_triage_recommendations
      WHERE seller_id = s.id
      ORDER BY created_at DESC LIMIT 1
    ) triage ON TRUE
    WHERE ${filter}
    ORDER BY a.accepted_at ASC
    LIMIT $3 OFFSET $4
  `, [countryCode, status, size, (page - 1) * size]);
  return { rows: result.rows, total, page, size };
}
