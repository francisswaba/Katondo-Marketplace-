'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminPager, adminFetch, friendly, useDebounced } from './adminKit';

type Member = {
  user_id: string; display_name: string; staff_number?: string; job_title?: string; department?: string; roles: string[];
  status: 'active' | 'suspended' | 'departed'; email?: string; phone?: string; last_sign_in_at?: string;
};
const pageSize = 20;

/** Everyone who has opened the staff workspace: searchable, twenty at a time. */
export default function StaffDirectoryPanel({ token, canManage }: { token: string; canManage: boolean }) {
  const [items, setItems] = useState<Member[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const [saving, setSaving] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { setPage(1); }, [search]);
  const load = useCallback(async () => {
    try {
      const data = await adminFetch<{ staff: Member[]; total: number }>(token, `/api/admin/staff?page=${page}&pageSize=${pageSize}&q=${encodeURIComponent(search)}`);
      setItems(data.staff); setTotal(data.total);
    } catch (error) { setMessage((error as Error).message); }
  }, [token, page, search]);
  useEffect(() => { void load(); }, [load]);

  async function patch(member: Member, path: 'profile' | 'status', body: unknown, done: string) {
    setSaving(member.user_id); setMessage('');
    try {
      const data = await adminFetch<{ staff: Member }>(token, `/api/admin/staff/${member.user_id}/${path}`, { method: 'PATCH', body });
      setItems((current) => current.map((item) => item.user_id === member.user_id ? { ...item, ...data.staff } : item));
      setMessage(done);
    } catch (error) { setMessage((error as Error).message); } finally { setSaving(''); }
  }
  function edit(member: Member) {
    const jobTitle = window.prompt(`Job title for ${member.display_name} (shown when customers check their staff number)`, member.job_title ?? '');
    if (jobTitle === null) return;
    const department = window.prompt(`Department for ${member.display_name}`, member.department ?? '');
    if (department === null) return;
    void patch(member, 'profile', { jobTitle, department }, `Saved details for ${member.display_name}.`);
  }
  function toggle(member: Member) {
    const status = member.status === 'active' ? 'suspended' : 'active';
    void patch(member, 'status', { status }, `Staff access ${status}.`);
  }

  return (
    <section className="admin-section" aria-labelledby="staff-directory-title">
      <div className="admin-section-title"><div><p className="eyebrow">Access control</p><h2 id="staff-directory-title">Staff directory</h2></div><span>Everyone who has opened the staff workspace</span></div>
      <div className="admin-search" role="search">
        <label className="visually-hidden" htmlFor="staff-search">Find staff</label>
        <input id="staff-search" value={text} onChange={(event) => setText(event.target.value)} placeholder="Name, email, staff number or department" />
      </div>
      {message && <p className="admin-flash" role="status">{message}</p>}
      <div className="agent-list">
        {items.map((member) => (
          <article key={member.user_id}>
            <div>
              <strong>{member.display_name}</strong>{member.staff_number && <span className="staff-number">{member.staff_number}</span>}
              <span className={`status-pill ${member.status === 'active' ? 'active' : 'disabled'}`}>{member.status}</span>
              <p>{[member.job_title, member.department].filter(Boolean).join(', ') || 'No job title yet'}</p>
              <p>{member.email || member.phone || 'Verified work identity'}</p>
              <small>{member.roles.map(friendly).join(', ')}{member.last_sign_in_at ? `. Last sign-in ${new Date(member.last_sign_in_at).toLocaleString('en-ZM')}` : ''}</small>
            </div>
            {canManage && member.status !== 'departed' && (
              <div className="staff-actions">
                <button type="button" disabled={saving === member.user_id} onClick={() => edit(member)}>Edit details</button>
                <button type="button" disabled={saving === member.user_id} onClick={() => toggle(member)}>{member.status === 'active' ? 'Suspend' : 'Reactivate'}</button>
              </div>
            )}
          </article>
        ))}
        {items.length === 0 && <div className="admin-empty">{search ? 'Nobody matches that search.' : 'Staff members appear after their first successful staff sign-in.'}</div>}
      </div>
      <AdminPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
    </section>
  );
}
