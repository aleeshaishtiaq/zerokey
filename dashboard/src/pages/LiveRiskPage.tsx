import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth0 } from '@auth0/auth0-react';
import { TopBar } from '../components/layout/TopBar';
import { Badge, riskVariant } from '../components/ui/Badge';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8765')
  .replace(/\/+$/, '');
const REFRESH_MS = 15_000;
const STATES = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH', 'CRITICAL'] as const;
const ALERT_STATES = new Set(['HIGH', 'VERY_HIGH', 'CRITICAL']);
const ACTION_LABELS: Record<string, string> = {
  CONTINUE: 'Continue',
  MONITOR: 'Monitor',
  STEP_UP: 'Step-up (code asked)',
  LOSS_OF_PRIVILEGES: 'Loss of privileges',
  SOFT_BLOCK: 'Session ended',
  ACCOUNT_UNLOCKED: 'Account unlocked',
};

// Shapes of GET /api/risk/sessions and GET /api/risk/events (src/data/risk_store.py).
interface RiskSession {
  session_id: string;
  user_id: string;
  risk_state: string;
  updated_at: string;
}

interface AccountLock {
  user_id: string;
  locked_at: string;
  reason: string | null;
  session_id: string | null;
}

interface RiskEvent {
  session_id: string;
  user_id: string;
  created_at: string;
  risk_state: string;
  action: string;
  modality: string | null;
  window_score: number | null;
  decision_score: number | null;
  confidence_genuine: number | null;
  note: string | null;
}

function stateLabel(state: string) {
  return state.replace('_', ' ');
}

function shortUser(userId: string) {
  const [provider, id = ''] = userId.split('|');
  return id ? `${provider.replace('google-oauth2', 'google')} …${id.slice(-6)}` : userId;
}

function shortSession(sessionId: string) {
  return `${sessionId.slice(0, 8)}…`;
}

function timeAgo(iso: string, now: number) {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

function percent(value: number | null) {
  return typeof value === 'number' ? `${Math.round(value * 100)}%` : '—';
}

function StateBadge({ state }: { state: string }) {
  return <Badge variant={riskVariant(stateLabel(state))}>{stateLabel(state)}</Badge>;
}

export function LiveRiskPage() {
  const { getAccessTokenSilently } = useAuth0();
  const [sessions, setSessions] = useState<RiskSession[]>([]);
  const [recent, setRecent] = useState<RiskEvent[]>([]);
  const [locks, setLocks] = useState<AccountLock[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<RiskEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const getJson = useCallback(
    async <T,>(path: string): Promise<T> => {
      const accessToken = await getAccessTokenSilently();
      const response = await fetch(`${API_BASE_URL}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
        const detail = typeof body?.detail === 'string' ? ` ${body.detail}` : '';
        throw new Error(`Risk API returned HTTP ${response.status}.${detail}`);
      }
      return (await response.json()) as T;
    },
    [getAccessTokenSilently],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [sessionRows, eventRows, lockRows] = await Promise.all([
        getJson<RiskSession[]>('/api/risk/sessions?limit=50'),
        getJson<RiskEvent[]>('/api/risk/events?limit=500'),
        getJson<AccountLock[]>('/api/risk/locks'),
      ]);
      setSessions(sessionRows);
      setRecent(eventRows);
      setLocks(lockRows);
      if (selected) {
        const params = new URLSearchParams({ session_id: selected, limit: '200' });
        setTimeline(await getJson<RiskEvent[]>(`/api/risk/events?${params}`));
      }
      setLastUpdated(new Date());
      setError('');
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : 'Unable to load risk data.');
    } finally {
      setLoading(false);
    }
  }, [getJson, selected]);

  useEffect(() => {
    setTimeline([]);
  }, [selected]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // Latest scored decision of each session (events come newest first).
  const latest = useMemo(() => {
    const bySession = new Map<string, RiskEvent>();
    for (const event of recent) {
      if (!bySession.has(event.session_id)) bySession.set(event.session_id, event);
    }
    return bySession;
  }, [recent]);

  const counts = useMemo(() => {
    const result: Record<string, number> = Object.fromEntries(STATES.map((s) => [s, 0]));
    for (const session of sessions) result[session.risk_state] = (result[session.risk_state] ?? 0) + 1;
    return result;
  }, [sessions]);

  const alerts = sessions.filter((session) => ALERT_STATES.has(session.risk_state));
  const now = lastUpdated?.getTime() ?? Date.now();
  const selectedSession = sessions.find((session) => session.session_id === selected) ?? null;

  return (
    <>
      <TopBar title="Live Risk" />
      <div className="app-page space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Risk engine decisions</h2>
            <p className="text-sm text-gray-500">
              Every live session's risk state and protection action. Refreshes every 15 seconds.
              {lastUpdated && ` Last updated ${lastUpdated.toLocaleTimeString()}.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error} Check that the API is reachable and that DATABASE_URL is set on the server.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {STATES.map((state) => (
            <div key={state} className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
              <StateBadge state={state} />
              <div className="mt-2 text-2xl font-semibold text-gray-900">{counts[state] ?? 0}</div>
              <div className="text-xs text-gray-500">sessions</div>
            </div>
          ))}
        </div>

        {locks.length > 0 && (
          <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-800">
              <ShieldAlert className="h-4 w-4" />
              {locks.length} locked account{locks.length === 1 ? '' : 's'}
            </div>
            <p className="mb-2 text-xs text-red-700">
              Locked after a CRITICAL session. The member unlocks with their authenticator code on the
              portal; an administrator can run <code>python -m src.risk.unlock_account</code>.
            </p>
            <ul className="space-y-1 text-sm text-red-800">
              {locks.map((lock) => (
                <li key={lock.user_id} title={lock.user_id}>
                  {shortUser(lock.user_id)} · {lock.reason ?? 'no reason'} · locked{' '}
                  {timeAgo(lock.locked_at, now)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {alerts.length > 0 && (
          <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-900">
              <ShieldAlert className="h-4 w-4" />
              {alerts.length} session{alerts.length === 1 ? '' : 's'} need attention
            </div>
            <ul className="space-y-1 text-sm text-amber-900">
              {alerts.map((session) => (
                <li key={session.session_id}>
                  <button
                    type="button"
                    onClick={() => setSelected(session.session_id)}
                    className="inline-flex items-center gap-2 hover:underline"
                  >
                    <StateBadge state={session.risk_state} />
                    {shortUser(session.user_id)} · session {shortSession(session.session_id)} ·{' '}
                    {ACTION_LABELS[latest.get(session.session_id)?.action ?? ''] ?? '—'} ·{' '}
                    {timeAgo(session.updated_at, now)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50 text-left text-xs uppercase text-gray-500">
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Session</th>
                <th className="px-4 py-3">Risk state</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Like the user</th>
                <th className="px-4 py-3">Last note</th>
                <th className="px-4 py-3">Updated</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => {
                const event = latest.get(session.session_id);
                const isSelected = session.session_id === selected;
                return (
                  <tr
                    key={session.session_id}
                    onClick={() => setSelected(isSelected ? null : session.session_id)}
                    className={`cursor-pointer border-b border-gray-50 hover:bg-gray-50 ${isSelected ? 'bg-brand-50' : ''}`}
                  >
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs" title={session.user_id}>
                      {shortUser(session.user_id)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs" title={session.session_id}>
                      {shortSession(session.session_id)}
                    </td>
                    <td className="px-4 py-3"><StateBadge state={session.risk_state} /></td>
                    <td className="whitespace-nowrap px-4 py-3">{ACTION_LABELS[event?.action ?? ''] ?? '—'}</td>
                    <td className="px-4 py-3">{percent(event?.confidence_genuine ?? null)}</td>
                    <td className="max-w-56 truncate px-4 py-3 text-gray-500">{event?.note ?? ''}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-500">{timeAgo(session.updated_at, now)}</td>
                  </tr>
                );
              })}
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-gray-500">
                    {loading ? 'Loading risk sessions…' : 'No risk decisions yet. Sessions appear after about a minute of typing on the portal.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {selectedSession && (
          <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-gray-900">Session timeline</div>
                <div className="font-mono text-xs text-gray-500">
                  {selectedSession.session_id} · {selectedSession.user_id}
                </div>
              </div>
              <StateBadge state={selectedSession.risk_state} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500">
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">State</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Modality</th>
                    <th className="px-3 py-2">Decision score</th>
                    <th className="px-3 py-2">Like the user</th>
                    <th className="px-3 py-2">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {timeline.map((event, index) => (
                    <tr key={`${event.created_at}-${index}`} className="border-b border-gray-50">
                      <td className="whitespace-nowrap px-3 py-2">{new Date(event.created_at).toLocaleTimeString()}</td>
                      <td className="px-3 py-2"><StateBadge state={event.risk_state} /></td>
                      <td className="whitespace-nowrap px-3 py-2">{ACTION_LABELS[event.action] ?? event.action}</td>
                      <td className="px-3 py-2">{event.modality ?? '—'}</td>
                      <td className="px-3 py-2">
                        {typeof event.decision_score === 'number' ? event.decision_score.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-2">{percent(event.confidence_genuine)}</td>
                      <td className="px-3 py-2 text-gray-500">{event.note ?? ''}</td>
                    </tr>
                  ))}
                  {timeline.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-gray-500">
                        {loading ? 'Loading timeline…' : 'No events for this session.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
