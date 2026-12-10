'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminPager, adminFetch, friendly } from './adminKit';

type Application = {
  id: string; seller_type: string; display_name: string; verification_status: string; legal_name: string;
  business_registration_number?: string; nrc_number?: string; contact_phone?: string; city: string; accepted_at: string;
  email?: string; phone?: string; agent_recommendation?: string; agent_summary?: string;
  contact_confirmed_at?: string | null; auto_reviewed_at?: string | null;
  duplicate_flags?: Array<{ field: string; sellerId: string; shopName: string; status: string }>;
};
const pageSize = 10;

/** Seller applications waiting for a decision, ten at a time, oldest first. */
export default function SellerApplicationsPanel({ token, canReview }: { token: string; canReview: boolean }) {
  const [items, setItems] = useState<Application[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<'all' | 'pending' | 'in_review'>('all');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await adminFetch<{ applications: Application[]; total: number }>(token, `/api/admin/seller-applications?page=${page}&pageSize=${pageSize}${status === 'all' ? '' : `&status=${status}`}`);
      setItems(data.applications); setTotal(data.total);
      if (data.applications.length === 0 && data.total > 0 && page > 1) setPage(page - 1);
    } catch (error) { setMessage((error as Error).message); }
  }, [token, page, status]);
  useEffect(() => { void load(); }, [load]);

  async function review(sellerId: string, next: 'in_review' | 'verified' | 'rejected') {
    const reason = reasons[sellerId]?.trim() || '';
    if (reason.length < 3) return setMessage('Add a review reason of at least three characters.');
    setSaving(sellerId); setMessage('');
    try {
      await adminFetch(token, `/api/admin/seller-applications/${sellerId}/review`, { body: { status: next, reason } });
      setReasons((current) => ({ ...current, [sellerId]: '' }));
      setMessage(next === 'verified' ? 'Seller approved. They’ve been emailed and can publish listings now.' : next === 'rejected' ? 'Application declined. The applicant has been emailed the reason.' : 'Moved to review. Check the details, then approve or decline.');
      await load();
    } catch (error) { setMessage((error as Error).message); } finally { setSaving(''); }
  }

  return (
    <section className="admin-section" aria-labelledby="applications-title">
      <div className="admin-section-title"><div><p className="eyebrow">Trust and safety</p><h2 id="applications-title">Seller applications</h2></div><span>{total} awaiting action</span></div>
      <div className="admin-filters" role="group" aria-label="Show">
        {([['all', 'All waiting'], ['pending', 'New'], ['in_review', 'In review']] as const).map(([value, label]) => (
          <button key={value} type="button" className={status === value ? 'on' : ''} onClick={() => { setStatus(value); setPage(1); }}>{label}</button>
        ))}
      </div>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <div className="application-table">
        {items.map((application) => (
          <article className="review-card" key={application.id}>
            <div className="review-card-head"><div><span>{friendly(application.seller_type)}</span><h3>{application.display_name}</h3><p>{application.legal_name} · {application.city}</p></div><strong>{friendly(application.verification_status)}</strong></div>
            <div className="check-flags">
              <span className={application.contact_confirmed_at ? 'passed' : 'failed'}>{application.contact_confirmed_at ? '✓ Contact confirmed' : '× Contact not confirmed'}</span>
              {application.auto_reviewed_at && <span className="passed">✓ Moved to review automatically</span>}
              {(application.duplicate_flags ?? []).map((flag) => <span className="failed" key={`${flag.field}-${flag.sellerId}`}>× Same {flag.field === 'nrc_number' ? 'NRC number' : flag.field === 'contact_phone' ? 'phone number' : 'registration number'} as “{flag.shopName}” ({friendly(flag.status)})</span>)}
              {(application.duplicate_flags ?? []).length === 0 && <span className="passed">✓ No matching NRC, phone or registration number</span>}
            </div>
            <dl>
              <div><dt>Contact</dt><dd>{application.email || application.phone || 'Verified in identity account'}</dd></div>
              {application.business_registration_number && <div><dt>PACRA number</dt><dd>{application.business_registration_number}</dd></div>}
              {application.nrc_number && <div><dt>NRC</dt><dd>{application.nrc_number}</dd></div>}
              {application.contact_phone && <div><dt>Phone</dt><dd>{application.contact_phone}</dd></div>}
              <div><dt>Submitted</dt><dd>{new Date(application.accepted_at).toLocaleString('en-ZM')}</dd></div>
            </dl>
            {application.agent_recommendation && <div className="agent-note"><strong>AI triage: {friendly(application.agent_recommendation)}</strong><p>{application.agent_summary}</p><span>Advisory only — a person must decide.</span></div>}
            {canReview && (
              <div className="review-actions">
                <label>Review reason<textarea value={reasons[application.id] || ''} maxLength={500} onChange={(event) => setReasons((current) => ({ ...current, [application.id]: event.target.value }))} /></label>
                <div>
                  {application.verification_status === 'in_review'
                    ? <button type="button" disabled={saving === application.id} onClick={() => review(application.id, 'verified')}>Approve seller</button>
                    : <button type="button" disabled={saving === application.id} onClick={() => review(application.id, 'in_review')}>Move to review</button>}
                  <button className="danger-button" type="button" disabled={saving === application.id} onClick={() => review(application.id, 'rejected')}>Decline</button>
                </div>
              </div>
            )}
          </article>
        ))}
        {items.length === 0 && <div className="admin-empty">No seller applications are waiting for action.</div>}
      </div>
      <AdminPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
    </section>
  );
}
