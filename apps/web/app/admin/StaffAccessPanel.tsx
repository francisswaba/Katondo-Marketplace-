'use client';

import { useEffect, useState, type FormEvent } from 'react';

type Access = {
  id: string;
  email: string;
  roles: string[];
  status: 'active' | 'removed';
  created_at: string;
  removed_at: string | null;
  signed_in: boolean;
  staff_number: string | null;
  display_name: string | null;
  granted_by: string | null;
};

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

/** What each role can do, in the words staff see when they're given one. */
const roleInfo: Record<string, { name: string; does: string }> = {
  administrator: { name: 'Administrator', does: 'Runs the marketplace day to day: listings, shops, orders and help requests.' },
  seller_reviewer: { name: 'Seller reviewer', does: 'Checks seller applications (NRC, phone, PACRA) and approves or declines them.' },
  customer_support: { name: 'Customer support', does: 'Answers help requests and complaints, and reviews reported messages.' },
  finance_operator: { name: 'Finance', does: 'Payments, payouts and refunds, once payments are switched on.' },
  fulfilment_operator: { name: 'Delivery', does: 'Delivery and order fulfilment, once delivery is switched on.' },
  platform_operator: { name: 'Platform operations', does: 'Marketplace health and operations figures.' },
  auditor: { name: 'Auditor', does: 'Can look at records and activity but can’t change anything.' },
};

async function call<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error || 'That didn’t work. Try again.');
  return payload as T;
}

export default function StaffAccessPanel({ token, canManage }: { token: string; canManage: boolean }) {
  const [access, setAccess] = useState<Access[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; roles: string[] } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [showRemoved, setShowRemoved] = useState(false);

  async function load() {
    const payload = await call<{ access: Access[]; grantableRoles: string[] }>('/api/admin/staff-access', token);
    setAccess(payload.access);
    setRoles(payload.grantableRoles);
  }
  useEffect(() => { load().catch((error: Error) => setMessage(error.message)); }, [token]);

  function toggle(list: string[], role: string) {
    return list.includes(role) ? list.filter((item) => item !== role) : [...list, role];
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy('add'); setMessage('');
    try {
      await call('/api/admin/staff-access', token, { method: 'POST', body: JSON.stringify({ email, roles: chosen }) });
      setMessage(`Added ${email}. We’ve emailed them to sign in with that address.`);
      setEmail(''); setChosen([]);
      await load();
    } catch (error) { setMessage((error as Error).message); } finally { setBusy(''); }
  }

  async function saveRoles() {
    if (!editing) return;
    setBusy(editing.id); setMessage('');
    try {
      await call(`/api/admin/staff-access/${editing.id}`, token, { method: 'PATCH', body: JSON.stringify({ roles: editing.roles }) });
      setMessage('Roles changed. They’ve been emailed, and it applies the next time they open the staff workspace.');
      setEditing(null);
      await load();
    } catch (error) { setMessage((error as Error).message); } finally { setBusy(''); }
  }

  async function remove(item: Access) {
    if (!window.confirm(`Remove all staff access for ${item.email}? They keep their Katondo account as a customer.`)) return;
    setBusy(item.id); setMessage('');
    try {
      await call(`/api/admin/staff-access/${item.id}`, token, { method: 'DELETE' });
      setMessage(`Removed staff access for ${item.email}. It stops on their next request.`);
      await load();
    } catch (error) { setMessage((error as Error).message); } finally { setBusy(''); }
  }

  const active = access.filter((item) => item.status === 'active');
  const removed = access.filter((item) => item.status === 'removed');

  return (
    <section className="admin-section staff-access" aria-labelledby="staff-access-title">
      <div className="admin-section-title"><div><p className="eyebrow">Access control</p><h2 id="staff-access-title">Staff access</h2></div><span>{active.length} with access</span></div>
      <p className="section-copy">Give someone a staff role by the email they sign in to Katondo with. Top administrator can only be given in Entra, so one compromised account can’t create more.</p>
      {message && <p className="admin-flash" role="status">{message}</p>}

      {canManage && (
        <form className="staff-access-form" onSubmit={add}>
          <label>Email address<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
          <fieldset>
            <legend>Roles</legend>
            {roles.map((role) => (
              <label key={role} className="role-choice">
                <input type="checkbox" checked={chosen.includes(role)} onChange={() => setChosen(toggle(chosen, role))} />
                <span><strong>{roleInfo[role]?.name ?? role}</strong><small>{roleInfo[role]?.does}</small></span>
              </label>
            ))}
          </fieldset>
          <button type="submit" className="button-primary" disabled={busy === 'add' || !chosen.length}>{busy === 'add' ? 'Adding…' : 'Add staff member'}</button>
        </form>
      )}

      <ul className="staff-access-list">
        {active.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.display_name || item.email}</strong>
              {item.staff_number && <span className="staff-number">{item.staff_number}</span>}
              {!item.signed_in && <span className="status-pill disabled">Hasn’t signed in yet</span>}
              {item.display_name && <p>{item.email}</p>}
              {editing?.id === item.id
                ? (
                  <div className="role-edit">
                    {roles.map((role) => (
                      <label key={role} className="role-choice compact">
                        <input type="checkbox" checked={editing.roles.includes(role)} onChange={() => setEditing({ ...editing, roles: toggle(editing.roles, role) })} />
                        <span>{roleInfo[role]?.name ?? role}</span>
                      </label>
                    ))}
                  </div>
                )
                : <small>{item.roles.map((role) => roleInfo[role]?.name ?? role).join(', ')}{item.granted_by ? `. Added by ${item.granted_by}` : ''} on {new Date(item.created_at).toLocaleDateString('en-ZM')}</small>}
            </div>
            {canManage && (
              <div className="staff-actions">
                {editing?.id === item.id
                  ? <><button type="button" disabled={busy === item.id || !editing.roles.length} onClick={saveRoles}>Save roles</button><button type="button" onClick={() => setEditing(null)}>Cancel</button></>
                  : <><button type="button" onClick={() => setEditing({ id: item.id, roles: item.roles })}>Change roles</button><button type="button" className="danger-button" disabled={busy === item.id} onClick={() => remove(item)}>Remove access</button></>}
              </div>
            )}
          </li>
        ))}
        {active.length === 0 && <li className="admin-empty">No one has been given staff access here yet. People with roles from Entra appear in the staff directory.</li>}
      </ul>
      {removed.length > 0 && (
        <>
          <button type="button" className="text-button" onClick={() => setShowRemoved(!showRemoved)}>{showRemoved ? 'Hide' : 'Show'} removed access ({removed.length})</button>
          {showRemoved && <ul className="staff-access-list removed">{removed.map((item) => <li key={item.id}><div><strong>{item.email}</strong><small>{item.roles.map((role) => roleInfo[role]?.name ?? role).join(', ')}. Removed {item.removed_at ? new Date(item.removed_at).toLocaleDateString('en-ZM') : ''}</small></div></li>)}</ul>}
        </>
      )}
    </section>
  );
}
