import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowLeft } from 'lucide-react';
import { TopBar, BreadcrumbItem } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Panel, StatCard, pkDateTime, timeAgo, tooltipStyle } from '../components/ui/Panel';
import { FROZEN_LABEL, RISK_LABEL, RestoreButton, isFrozen, riskBadge, shortId } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';
import { Identity } from '../components/ui/Table';

const ACTION_LABEL: Record<string, string> = {
  CONTINUE: 'Continue',
  MONITOR: 'Monitor',
  STEP_UP: 'Step-up asked',
  LOSS_OF_PRIVILEGES: 'Privileges removed',
  SOFT_BLOCK: 'Session ended',
};

function time(iso: string) {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' });
}

export function SessionInvestigationPage() {
  const { id = '' } = useParams();
  const { sessions, rows, riskEvents, people, loading } = useLiveData();
  const session = sessions.find((s) => s.sessionId === id);
  const windows = useMemo(() => rows.filter((r) => r.session_id === id).sort((a, b) => a.timestamp.localeCompare(b.timestamp)), [rows, id]);
  const events = useMemo(() => riskEvents.filter((e) => e.session_id === id), [riskEvents, id]);
  const chart = useMemo(() => [...events].reverse().filter((e) => e.confidence_genuine != null).map((e) => ({
    time: time(e.created_at),
    confidence: Math.round((e.confidence_genuine ?? 0) * 100),
  })), [events]);
  const person = people.find((p) => p.userId === session?.userId);

  if (!session) {
    return (
      <>
        <TopBar title="Session" />
        <div className="app-page">
          <Panel>
            <p className="text-sm text-gray-600">{loading ? 'Loading the session…' : 'This session was not found in the latest telemetry.'}</p>
            <Link to="/sessions" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600"><ArrowLeft className="h-4 w-4" /> All sessions</Link>
          </Panel>
        </div>
      </>
    );
  }

  const typed = windows.filter((r) => (r.keyboard_features.typing_rate_keystrokes_per_minute ?? 0) > 0).length;
  const mouseWindows = windows.filter((r) => (r.mouse_features.path_length_px ?? 0) > 0).length;

  return (
    <>
      <TopBar
        title={`Session ${shortId(session.sessionId)}`}
        breadcrumb={<><BreadcrumbItem label="Sessions" href="/sessions" /><BreadcrumbItem label={shortId(session.sessionId)} /></>}
      />
      <div className="app-page space-y-5">
        <Panel>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <Identity userId={session.userId} deviceIds={session.deviceId ? [session.deviceId] : []} color={session.color} size="lg" />
              <p className="mt-2 text-sm text-gray-500">Started {pkDateTime(session.start)} · last window {timeAgo(session.end)}</p>
              {person && <Link to={`/users/live/${person.label}`} className="text-sm font-medium text-brand-600">Open user</Link>}
            </div>
            <div className="flex flex-col items-end gap-2">
              {session.riskState ? <Badge variant={riskBadge(session.riskState)} className="text-sm">{RISK_LABEL[session.riskState]}</Badge> : <Badge>Not scored</Badge>}
            </div>
          </div>
          {isFrozen(session.riskState) && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <p className="text-sm text-amber-800">
                The risk engine froze this session: <strong>{FROZEN_LABEL[session.riskState ?? '']}</strong>. If you are sure it is the real user, unfreeze it.
              </p>
              <RestoreButton sessionId={session.sessionId} userId={session.userId} riskState={session.riskState} />
            </div>
          )}
        </Panel>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Telemetry windows" value={session.windows} hint="15 seconds each" />
          <StatCard label="Windows with typing" value={typed} hint="timing only, never the keys" />
          <StatCard label="Windows with mouse" value={mouseWindows} />
          <StatCard label="Risk decisions" value={events.length} />
        </div>

        <div className="grid gap-5 lg:grid-cols-5">
          <Panel title="Confidence it is the real user" subtitle="From the model, per decision" className="lg:col-span-3">
            {chart.length ? (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={chart} margin={{ left: -10, right: 10 }}>
                  <CartesianGrid stroke="#eef2f3" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line dataKey="confidence" stroke={session.color} strokeWidth={2} dot={false} name="Confidence" unit="%" />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm text-gray-500">No model decision yet. The first decision comes after one minute of activity.</p>
            )}
          </Panel>
          <Panel title="Device" className="lg:col-span-2">
            <dl className="space-y-3 text-sm">
              <div><dt className="text-xs text-gray-500">Device ID (hashed)</dt><dd className="break-all font-mono text-xs text-gray-800">{session.deviceId || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500">Last public IP</dt><dd className="font-mono text-xs text-gray-800">{session.ip ?? '—'}</dd></div>
              <div><dt className="text-xs text-gray-500">Session ID</dt><dd className="break-all font-mono text-xs text-gray-800">{session.sessionId}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
            </div>
          </Panel>
        </div>

        <Panel title="Activity log" subtitle="Every risk decision and administrator action in this session" bodyClassName="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr><th className="px-5 py-3">Time</th><th className="px-3 py-3">Risk</th><th className="px-3 py-3">Action</th><th className="px-3 py-3">Data</th><th className="px-3 py-3 text-right">Confidence</th><th className="px-5 py-3">Note</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {events.map((e, i) => (
                <tr key={`${e.created_at}-${i}`}>
                  <td className="whitespace-nowrap px-5 py-2.5 text-gray-600">{pkDateTime(e.created_at)}</td>
                  <td className="px-3 py-2.5"><Badge variant={riskBadge(e.risk_state)}>{RISK_LABEL[e.risk_state] ?? e.risk_state}</Badge></td>
                  <td className="px-3 py-2.5 text-gray-700">{ACTION_LABEL[e.action] ?? e.action}</td>
                  <td className="px-3 py-2.5 capitalize text-gray-600">{e.modality ?? '—'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{e.confidence_genuine != null ? `${Math.round(e.confidence_genuine * 100)}%` : '—'}</td>
                  <td className="px-5 py-2.5 text-gray-600">{e.note ?? ''}</td>
                </tr>
              ))}
              {!events.length && <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-500">No risk decision is stored for this session.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
