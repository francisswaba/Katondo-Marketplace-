'use client';

import Link from 'next/link';
import BrandMark from '../../components/BrandMark';
import ThemeToggle from '../../components/ThemeToggle';
import { FormEvent, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { getUserManager, isCurrentUser, isOidcConfigured } from '../../lib/oidc';
import ReleaseControlsPanel from './ReleaseControlsPanel';
import ReviewModerationPanel from './ReviewModerationPanel';
import ConversationReportsPanel from './ConversationReportsPanel';
import SupportQueuePanel from './SupportQueuePanel';
import StaffAccessPanel from './StaffAccessPanel';
import OrdersPanel from './OrdersPanel';
import AuctionsPanel from './AuctionsPanel';
import PaymentsPanel from './PaymentsPanel';
import LiveProviderPanel from './LiveProviderPanel';
import AnalyticsPanel from './AnalyticsPanel';
import SellerApplicationsPanel from './SellerApplicationsPanel';
import StaffDirectoryPanel from './StaffDirectoryPanel';
import RecentActivityPanel from './RecentActivityPanel';
import MoneyChecksPanel from './MoneyChecksPanel';
import ExperimentsPanel from './ExperimentsPanel';
import OverviewPanel, { type TabId } from './OverviewPanel';

type Capabilities = {
  accessWorkspace: boolean;
  viewSellerApplications: boolean;
  reviewSellerApplications: boolean;
  viewOperations: boolean;
  viewActivity: boolean;
  manageActivity: boolean;
  viewStaff: boolean;
  manageStaff: boolean;
  manageAgents: boolean;
  viewReleaseControls: boolean;
  manageReleaseControls: boolean;
  viewReviews?: boolean;
  moderateReviews?: boolean;
  handleMessageReports?: boolean;
  viewSupportCases?: boolean;
  handleSupportCases?: boolean;
  viewAuctions?: boolean;
  manageAuctions?: boolean;
  viewLive?: boolean;
  stopLive?: boolean;
  viewLiveSettings?: boolean;
  manageLive?: boolean;
  viewOrders?: boolean;
  viewDelivery?: boolean;
  manageDelivery?: boolean;
  manageDeliveryMoney?: boolean;
  viewPayments?: boolean;
  managePayments?: boolean;
  viewExperiments?: boolean;
  manageExperiments?: boolean;
};

type StaffSession = {
  staff: { display_name: string; job_title?: string; department?: string; staff_number?: string; status: string; roles: string[] };
  capabilities: Capabilities;
};

type ActivitySettings = {
  collectBuyerActivity: boolean;
  collectSellerActivity: boolean;
  collectStaffActivity: boolean;
  collectAiAgentActivity: boolean;
  collectSecurityActivity: boolean;
  collectTechnicalContext: boolean;
  retentionDays: number;
  updatedAt?: string;
};

type ServiceAgent = {
  id: string;
  client_id: string;
  name: string;
  description?: string;
  status: 'active' | 'disabled';
  permissions: string[];
  last_seen_at?: string;
};

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const agentPermissions = ['catalogue:read', 'seller_applications:read', 'seller_applications:triage'];

class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly authContext?: string) { super(message); }
}

async function readError(response: Response) {
  const payload = await response.json().catch(() => null) as { error?: string; code?: string; authContext?: string } | null;
  return new ApiError(payload?.error || 'The request could not be completed.', payload?.code, payload?.authContext);
}

/** Sends a staff member back through Entra for the second step the staff workspace needs (once per few minutes at most). */
async function stepUp(authContext: string) {
  const key = 'katondo-staff-step-up';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 120_000) return false;
  sessionStorage.setItem(key, String(Date.now()));
  await getUserManager()?.signinRedirect({
    state: { returnTo: '/admin' },
    extraQueryParams: { claims: JSON.stringify({ access_token: { acrs: { essential: true, value: authContext } } }) },
  });
  return true;
}

async function apiRequest<T>(path: string, token: string, init?: RequestInit) {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) throw await readError(response);
  return response.json() as Promise<T>;
}

function friendlyRole(role: string) {
  return role.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function AdminWorkspaceClient() {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<StaffSession | null>(null);
  const [settings, setSettings] = useState<ActivitySettings | null>(null);
  const [agents, setAgents] = useState<ServiceAgent[] | null>(null);
  const [tab, setTab] = useState<TabId>('overview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const manager = getUserManager();
    if (!manager) {
      setLoading(false);
      return;
    }
    manager.getUser()
      .then((nextUser) => setUser(isCurrentUser(nextUser) ? nextUser : null))
      .finally(() => setLoading(false));
  }, []);

  // Only the session is fetched up front. Each tab loads its own data when it opens.
  useEffect(() => {
    if (!user?.access_token) return;
    let active = true;
    setLoading(true);
    apiRequest<StaffSession>('/api/admin/session', user.access_token)
      .then((nextSession) => { if (active) setSession(nextSession); })
      .catch(async (error: Error) => {
        if (error instanceof ApiError && error.code === 'staff_step_up_required' && error.authContext && await stepUp(error.authContext)) return;
        if (active) setMessage(error.message);
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [user]);

  const caps = session?.capabilities;
  const isAuditor = Boolean(session?.staff.roles.includes('auditor'));
  const canSeeAgents = Boolean(caps && (caps.manageAgents || isAuditor));
  const tabs: Array<{ id: TabId; label: string }> = caps ? ([
    { id: 'overview', label: 'Overview', show: true },
    { id: 'sellers', label: 'Sellers', show: caps.viewSellerApplications },
    { id: 'orders', label: 'Orders', show: Boolean(caps.viewOrders) },
    { id: 'money', label: 'Money', show: Boolean(caps.viewPayments) },
    { id: 'live', label: 'Live and auctions', show: Boolean(caps.viewAuctions || caps.viewLive) },
    { id: 'support', label: 'Help and reviews', show: Boolean(caps.viewSupportCases || caps.handleMessageReports || caps.viewReviews) },
    { id: 'experiments', label: 'Experiments', show: Boolean(caps.viewExperiments) },
    { id: 'people', label: 'People', show: caps.viewStaff || canSeeAgents },
    { id: 'platform', label: 'Platform', show: caps.viewReleaseControls || caps.manageActivity || caps.viewActivity },
  ] as const).filter((item) => item.show).map(({ id, label }) => ({ id, label })) : [];

  // Open the tab named in the address (#money), if this person can see it.
  useEffect(() => {
    if (!session) return;
    const wanted = window.location.hash.replace('#', '') as TabId;
    if (tabs.some((item) => item.id === wanted)) setTab(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);
  function go(next: TabId) {
    setTab(next); setMessage('');
    window.history.replaceState(null, '', next === 'overview' ? window.location.pathname : `#${next}`);
  }

  // Settings and agents are fetched the first time their tab opens.
  useEffect(() => {
    if (!user?.access_token || !caps) return;
    if (tab === 'platform' && caps.manageActivity && !settings) {
      apiRequest<{ settings: ActivitySettings }>('/api/admin/settings/activity-collection', user.access_token).then((payload) => setSettings(payload.settings)).catch((error: Error) => setMessage(error.message));
    }
    if (tab === 'people' && canSeeAgents && !agents) {
      apiRequest<{ agents: ServiceAgent[] }>('/api/admin/agents', user.access_token).then((payload) => setAgents(payload.agents)).catch((error: Error) => setMessage(error.message));
    }
  }, [tab, user, caps, canSeeAgents, settings, agents]);

  async function signIn() {
    setMessage('');
    await getUserManager()?.signinRedirect({ state: { returnTo: '/admin' } });
  }

  async function signOut() {
    await getUserManager()?.signoutRedirect();
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.access_token || !settings) return;
    setSaving('settings');
    setMessage('');
    try {
      const payload = await apiRequest<{ settings: ActivitySettings }>('/api/admin/settings/activity-collection', user.access_token, {
        method: 'PUT', body: JSON.stringify(settings),
      });
      setSettings(payload.settings);
      setMessage('Activity collection settings saved and audited.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Settings could not be saved.');
    } finally {
      setSaving('');
    }
  }

  async function registerAgent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.access_token) return;
    const form = new FormData(event.currentTarget);
    const permissions = agentPermissions.filter((permission) => form.get(permission) === 'on');
    setSaving('agent');
    setMessage('');
    try {
      const payload = await apiRequest<{ agent: ServiceAgent }>('/api/admin/agents', user.access_token, {
        method: 'POST',
        body: JSON.stringify({ clientId: form.get('clientId'), name: form.get('name'), description: form.get('description'), permissions }),
      });
      setAgents((current) => [...(current ?? []), payload.agent].sort((left, right) => left.name.localeCompare(right.name)));
      event.currentTarget.reset();
      setMessage('AI service agent registered. Create its credentials only in the approved identity provider.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The agent could not be registered.');
    } finally {
      setSaving('');
    }
  }

  async function changeAgentStatus(agent: ServiceAgent) {
    if (!user?.access_token) return;
    const status = agent.status === 'active' ? 'disabled' : 'active';
    setSaving(`agent-${agent.id}`);
    try {
      const payload = await apiRequest<{ agent: ServiceAgent }>(`/api/admin/agents/${agent.id}/status`, user.access_token, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
      setAgents((current) => (current ?? []).map((item) => item.id === agent.id ? { ...item, ...payload.agent } : item));
      setMessage(`Agent ${status}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The agent status could not be changed.');
    } finally {
      setSaving('');
    }
  }

  const configured = isOidcConfigured();

  if (loading && !session) {
    return <main className="admin-gate"><Link className="wordmark" href="/"><BrandMark />katondo</Link><ThemeToggle /><p>Opening the staff workspace…</p></main>;
  }

  if (!configured || !user || !session || !caps) {
    return (
      <main className="admin-gate">
        <Link className="wordmark" href="/"><BrandMark />katondo</Link><ThemeToggle />
        <section className="admin-login-card">
          <p className="eyebrow">Katondo operations</p>
          <h1>Staff workspace</h1>
          <p>Employees sign in with their approved Katondo work account. Access is based on roles assigned by the identity administrator.</p>
          {configured && !user && <button className="primary-button button-reset" type="button" onClick={signIn}>Sign in with your work account</button>}
          {configured && user && <button className="button-quiet button-reset" type="button" onClick={signOut}>Sign out and use a staff account</button>}
          {!configured && <div className="admin-notice">Staff sign-in is not configured for this environment.</div>}
          {message && <div className="admin-notice error">{message}</div>}
          <Link className="text-link" href="/">Return to marketplace</Link>
        </section>
      </main>
    );
  }

  const token = user.access_token;
  return (
    <main className="admin-shell">
      <header className="admin-topbar"><div><Link className="wordmark" href="/"><BrandMark />katondo</Link><span className="admin-badge">Operations</span></div><div className="admin-user"><span>{session.staff.display_name}</span><Link className="text-link" href="/account">Account settings</Link><button className="text-button" type="button" onClick={signOut}>Sign out</button><ThemeToggle /></div></header>
      <section className="admin-heading"><div><p className="eyebrow">Staff workspace</p><h1>Welcome back, {session.staff.display_name.split(' ')[0]}.</h1><div className="role-list">{session.staff.roles.map((role) => <span key={role}>{friendlyRole(role)}</span>)}</div></div><p>Your available tools follow the roles assigned to your work account. Every sensitive change is recorded in the audit history.</p></section>
      <nav className="admin-tabs" aria-label="Staff workspace sections">
        {tabs.map((item) => <button key={item.id} type="button" className={tab === item.id ? 'on' : ''} aria-current={tab === item.id ? 'page' : undefined} onClick={() => go(item.id)}>{item.label}</button>)}
      </nav>
      {message && <div className="admin-flash" role="status">{message}</div>}

      {tab === 'overview' && <OverviewPanel token={token} canSeeOperations={caps.viewOperations} onGo={go} />}

      {tab === 'sellers' && caps.viewSellerApplications && <SellerApplicationsPanel token={token} canReview={caps.reviewSellerApplications} />}

      {tab === 'orders' && caps.viewOrders && <OrdersPanel token={token} />}

      {tab === 'money' && caps.viewPayments && <MoneyChecksPanel token={token} />}
      {tab === 'money' && caps.viewPayments && <PaymentsPanel token={token} canManage={Boolean(caps.managePayments)} />}

      {tab === 'live' && caps.viewAuctions && <AuctionsPanel token={token} canManage={Boolean(caps.manageAuctions)} />}
      {tab === 'live' && caps.viewLive && <LiveProviderPanel token={token} canManage={Boolean(caps.manageLive)} canStop={Boolean(caps.stopLive)} canSeeSettings={Boolean(caps.viewLiveSettings)} />}

      {tab === 'support' && caps.viewSupportCases && <SupportQueuePanel token={token} canHandle={Boolean(caps.handleSupportCases)} />}
      {tab === 'support' && caps.handleMessageReports && <ConversationReportsPanel token={token} />}
      {tab === 'support' && caps.viewReviews && <ReviewModerationPanel token={token} canModerate={Boolean(caps.moderateReviews)} />}

      {tab === 'experiments' && caps.viewExperiments && <ExperimentsPanel token={token} />}

      {tab === 'people' && caps.viewStaff && <StaffAccessPanel token={token} canManage={Boolean(caps.manageStaff)} />}
      {tab === 'people' && caps.viewStaff && <StaffDirectoryPanel token={token} canManage={Boolean(caps.manageStaff)} />}

      {tab === 'platform' && caps.viewReleaseControls && <ReleaseControlsPanel token={token} canManage={caps.manageReleaseControls} />}

      {tab === 'platform' && caps.manageActivity && settings && <section className="admin-section"><div className="admin-section-title"><div><p className="eyebrow">Data governance</p><h2>Activity collection</h2></div><span>Top administrator only</span></div><p className="section-copy">Each category is optional and starts disabled. Katondo never records passwords, access tokens, payment credentials, identity documents, private message contents, or form-field contents in this ledger.</p><form className="settings-form" onSubmit={saveSettings}>{([
        ['collectBuyerActivity', 'Buyer activity', 'Approved account events such as catalogue views, searches, and checkout starts.'],
        ['collectSellerActivity', 'Seller activity', 'Seller application, dashboard, and listing workflow events.'],
        ['collectStaffActivity', 'Staff activity', 'Workspace access, reviews, and operational actions.'],
        ['collectAiAgentActivity', 'AI agent activity', 'Machine access and human-review recommendations.'],
        ['collectSecurityActivity', 'Security activity', 'Authentication failures and security events.'],
        ['collectTechnicalContext', 'Technical context', 'Hashed IP address and shortened user-agent string. Requires a protected hashing secret.'],
      ] as const).map(([field, title, description]) => <label className="setting-row" key={field}><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={settings[field]} onChange={(event) => setSettings((current) => current ? { ...current, [field]: event.target.checked } : current)} /></label>)}<label className="retention-field">Retention period<input type="number" min={1} max={365} value={settings.retentionDays} onChange={(event) => setSettings((current) => current ? { ...current, retentionDays: Number(event.target.value) } : current)} /><span>days</span></label><button className="primary-button button-reset" type="submit" disabled={saving === 'settings'}>{saving === 'settings' ? 'Saving…' : 'Save collection settings'}</button></form></section>}

      {tab === 'people' && canSeeAgents && agents && <section className="admin-section"><div className="admin-section-title"><div><p className="eyebrow">Automation</p><h2>AI service agents</h2></div><span>Human decisions stay required</span></div><p className="section-copy">Agents use identity-provider machine credentials, receive only registered permissions, and cannot approve or reject sellers. Katondo stores their recommendations for staff review.</p>{caps.manageAgents && <form className="agent-form" onSubmit={registerAgent}><label>Agent name<input name="name" required minLength={2} maxLength={120} /></label><label>Identity provider client ID<input name="clientId" required minLength={3} maxLength={200} /></label><label className="wide-field">Purpose and owner<textarea name="description" maxLength={500} /></label><fieldset className="wide-field"><legend>Permissions</legend>{agentPermissions.map((permission) => <label className="check-row" key={permission}><input type="checkbox" name={permission} /><span>{permission}</span></label>)}</fieldset><button className="button-quiet button-reset" type="submit" disabled={saving === 'agent'}>Register agent</button></form>}<div className="agent-list">{agents.map((agent) => <article key={agent.id}><div><strong>{agent.name}</strong><span className={`status-pill ${agent.status}`}>{agent.status}</span><p>{agent.description || agent.client_id}</p><small>{agent.permissions.join(' · ')}</small></div>{caps.manageAgents && <button type="button" disabled={saving === `agent-${agent.id}`} onClick={() => changeAgentStatus(agent)}>{agent.status === 'active' ? 'Disable' : 'Enable'}</button>}</article>)}{agents.length === 0 && <div className="admin-empty">No AI service agents are registered.</div>}</div></section>}

      {tab === 'platform' && caps.viewActivity && <AnalyticsPanel token={token} />}
      {tab === 'platform' && caps.viewActivity && <RecentActivityPanel token={token} />}

      <footer><Link className="wordmark" href="/"><BrandMark />katondo</Link><p>Staff access is role based and audited.</p><span>Multi-market operations</span></footer>
    </main>
  );
}
