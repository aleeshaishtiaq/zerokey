import { useMemo } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { TopBar, BreadcrumbItem } from '../components/layout/TopBar';
import { Avatar, Panel, StatCard, pkDateTime, timeAgo, tooltipStyle } from '../components/ui/Panel';
import { Badge, riskVariant } from '../components/ui/Badge';
import { TEAM_MEMBERS, useLiveData } from '../context/LiveDataContext';
import { UbProfile } from '../components/UbProfile';
import { LiveBehaviour } from '../components/LiveBehaviour';
import { conditionLabel, ubSubject, ubSummary } from '../data/ubData';
import { shortUserId } from '../lib/ids';

const ACTIONS: Record<string, string> = {
  CONTINUE: 'Continue',
  MONITOR: 'Monitor',
  STEP_UP: 'Step-up asked',
  LOSS_OF_PRIVILEGES: 'Loss of privileges',
  SOFT_BLOCK: 'Session ended',
};

function duration(start: string, end: string) {
  const minutes = Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function LiveUser({ label }: { label: string }) {
  const live = useLiveData();
  const navigate = useNavigate();
  const member = TEAM_MEMBERS.find((m) => m.label === label);
  const person = live.personByLabel(label);
  const now = Date.now();

  const perDay = useMemo(() => Object.entries(person?.perDay ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, windows]) => ({ day: new Date(`${day}T12:00:00+05:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), windows })), [person]);
  const recentWindows = useMemo(() => (person?.rows ?? []).slice(-60).map((row) => ({
    time: pkDateTime(row.timestamp),
    typing: row.keyboard_features.typing_rate_keystrokes_per_minute,
    dwell: row.keyboard_features.dwell_time_ms_mean,
    velocity: row.mouse_features.average_velocity_px_per_second,
  })), [person]);
  const events = useMemo(() => (person ? live.riskEvents.filter((e) => e.user_id === person.userId) : []).slice(0, 40), [live.riskEvents, person]);

  if (!member) return <Navigate to="/users" replace />;
  const risk = person?.latestRisk?.risk_state;
  const online = person?.lastSeen ? now - new Date(person.lastSeen).getTime() < 300_000 : false;

  return (
    <>
      <TopBar title={person ? shortUserId(person.userId) : member.label} breadcrumb={<><BreadcrumbItem label="Users" href="/users" /><BreadcrumbItem label={person ? shortUserId(person.userId) : member.label} /></>} />
      <div className="app-page">
        <div className="mx-auto max-w-[1440px] space-y-5">
          <Link to="/users" className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-brand-700"><ArrowLeft className="h-4 w-4" />All users</Link>
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-4">
              <Avatar name={person?.userId ?? member.label} color={member.color} size="lg" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-all font-mono text-lg font-semibold text-gray-900">{person?.userId ?? 'No data yet'}</h2>
                  <Badge variant="success">Live</Badge>
                  {online && <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Active now</span>}
                </div>
                <p className="mt-1 text-xs text-gray-500">User ID · live portal user</p>
                <div className="mt-2 space-y-0.5">
                  {(person?.deviceIds ?? []).map((d) => <p key={d} className="break-all font-mono text-xs text-gray-600"><span className="font-sans text-gray-400">Device ID </span>{d}</p>)}
                </div>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">Current risk</p>
              <div className="mt-1">{risk ? <Badge variant={riskVariant(risk.replace('_', ' '))} className="text-sm">{risk.replace('_', ' ')}</Badge> : <span className="text-sm text-gray-400">Not scored yet</span>}</div>
              {person?.latestRisk && <p className="mt-1 text-xs text-gray-500">updated {timeAgo(person.latestRisk.updated_at, now)}</p>}
            </div>
          </section>

          <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Behaviour windows" value={(person?.windows ?? 0).toLocaleString()} hint="15 s each" />
            <StatCard label="Sessions" value={person?.sessions.length ?? 0} />
            <StatCard label="Devices" value={person?.devices ?? 0} hint="by hashed device ID" />
            <StatCard label="Active days" value={person?.activeDays ?? 0} />
            <StatCard label="Windows today" value={person?.windowsToday ?? 0} />
            <StatCard label="Last seen" value={timeAgo(person?.lastSeen, now)} hint={pkDateTime(person?.lastSeen)} />
          </div>

          {person && <LiveBehaviour person={person} />}

          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Activity per day" subtitle="Behaviour windows received (Pakistan time)">
              <div className="h-[240px]">
                {perDay.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={perDay} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar dataKey="windows" name="Windows" fill={member.color} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : <p className="py-20 text-center text-sm text-gray-500">{live.loading ? 'Loading…' : 'No activity yet.'}</p>}
              </div>
            </Panel>
            <Panel title="Behaviour, latest 60 windows" subtitle="Typing rate and mouse velocity, oldest to newest">
              <div className="h-[240px]">
                {recentWindows.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={recentWindows} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                      <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={40} />
                      <YAxis yAxisId="l" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                      <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Area yAxisId="l" type="monotone" dataKey="typing" name="Typing rate (keys/min)" stroke="#0f766e" fill="#0f766e" fillOpacity={0.12} strokeWidth={2} connectNulls />
                      <Line yAxisId="r" type="monotone" dataKey="velocity" name="Mouse velocity (px/s)" stroke="#f97316" strokeWidth={2} dot={false} connectNulls />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : <p className="py-20 text-center text-sm text-gray-500">{live.loading ? 'Loading…' : 'No windows yet.'}</p>}
              </div>
            </Panel>
          </div>

          <Panel title="Sessions" subtitle="Every portal session with behaviour data, newest first" bodyClassName="">
            <div className="max-h-[480px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0"><tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500"><th className="px-5 py-3 sm:px-6">Started (PKT)</th><th className="px-4 py-3">Length</th><th className="px-4 py-3 text-right">Windows</th><th className="px-4 py-3 text-right">Typing rate</th><th className="px-4 py-3 text-right">Mouse velocity</th><th className="px-4 py-3">Device</th><th className="px-4 py-3 sm:pr-6">Session IP</th></tr></thead>
                <tbody>
                  {(person?.sessions ?? []).map((s) => (
                    <tr key={s.sessionId} onClick={() => navigate(`/sessions/${s.sessionId}`)} className="cursor-pointer border-b border-gray-50 last:border-0 hover:bg-gray-50">
                      <td className="whitespace-nowrap px-5 py-2.5 sm:px-6">{pkDateTime(s.start)}<span className="block font-mono text-[11px] text-gray-400">{s.sessionId.slice(0, 8)}…</span></td>
                      <td className="whitespace-nowrap px-4 py-2.5">{duration(s.start, s.end)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{s.windows}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{s.typingRate !== null ? `${Math.round(s.typingRate)} /min` : '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{s.mouseVelocity !== null ? `${Math.round(s.mouseVelocity)} px/s` : '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{s.deviceId.slice(0, 10)}…</td>
                      <td className="px-4 py-2.5 font-mono text-xs sm:pr-6">{s.ip ?? '—'}</td>
                    </tr>
                  ))}
                  {!person?.sessions.length && <tr><td colSpan={7} className="px-6 py-8 text-center text-gray-500">{live.loading ? 'Loading sessions…' : 'No sessions recorded yet.'}</td></tr>}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Risk decisions" subtitle="Latest decisions of the risk engine for this member" action={<Link to="/risk" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"><ShieldAlert className="h-4 w-4" />Live risk</Link>} bodyClassName="">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500"><th className="px-5 py-3 sm:px-6">Time (PKT)</th><th className="px-4 py-3">State</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Modality</th><th className="px-4 py-3 text-right">Like the user</th><th className="px-4 py-3 sm:pr-6">Note</th></tr></thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={`${e.session_id}-${e.created_at}`} className="border-b border-gray-50 last:border-0">
                      <td className="whitespace-nowrap px-5 py-2.5 sm:px-6">{pkDateTime(e.created_at)}</td>
                      <td className="px-4 py-2.5"><Badge variant={riskVariant(e.risk_state.replace('_', ' '))}>{e.risk_state.replace('_', ' ')}</Badge></td>
                      <td className="px-4 py-2.5">{ACTIONS[e.action] ?? e.action}</td>
                      <td className="px-4 py-2.5 capitalize">{e.modality ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{typeof e.confidence_genuine === 'number' ? `${Math.round(e.confidence_genuine * 100)}%` : '—'}</td>
                      <td className="px-4 py-2.5 text-gray-600 sm:pr-6">{e.note ?? ''}</td>
                    </tr>
                  ))}
                  {!events.length && <tr><td colSpan={6} className="px-6 py-8 text-center text-gray-500">No risk decisions for {member.name} yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function UbUser({ id }: { id: string }) {
  const subject = ubSubject(id);
  if (!subject) return <Navigate to="/users" replace />;
  const summary = ubSummary(subject);

  return (
    <>
      <TopBar title={`User ${id}`} breadcrumb={<><BreadcrumbItem label="Users" href="/users" /><BreadcrumbItem label={id} /></>} />
      <div className="app-page">
        <div className="mx-auto max-w-[1440px] space-y-5">
          <Link to="/users" className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-brand-700"><ArrowLeft className="h-4 w-4" />All users</Link>
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-4">
              <Avatar name={id} color="#64748b" size="lg" />
              <div>
                <div className="flex flex-wrap items-center gap-2"><h2 className="font-mono text-lg font-semibold text-gray-900">{id}</h2><Badge>Recorded</Badge><Badge>{conditionLabel(summary.condition)}</Badge></div>
                <p className="mt-1 text-xs text-gray-500">User ID · recorded user, three recording sessions weeks apart</p>
                <div className="mt-2 space-y-0.5">
                  {[...new Set(subject.recordings.map((r) => r.device_id))].map((d) => <p key={d} className="break-all font-mono text-xs text-gray-600"><span className="font-sans text-gray-400">Device ID </span>{d}</p>)}
                </div>
              </div>
            </div>
            <div className="flex gap-6 text-right">
              <div><p className="text-xs text-gray-500">Recorded</p><p className="text-2xl font-semibold tabular-nums text-gray-900">{summary.minutes} <span className="text-sm font-normal text-gray-500">min</span></p></div>
              <div><p className="text-xs text-gray-500">Recordings</p><p className="text-2xl font-semibold tabular-nums text-gray-900">{summary.recordings}</p></div>
              <div><p className="text-xs text-gray-500">Keyboards</p><p className="text-2xl font-semibold tabular-nums text-gray-900">{summary.devices}</p></div>
            </div>
          </section>

          <UbProfile id={id} />
        </div>
      </div>
    </>
  );
}

export function UserDetailPage() {
  const { kind, id = '' } = useParams();
  if (kind === 'live') return <LiveUser label={id} />;
  if (kind === 'recorded') return <UbUser id={id} />;
  return <Navigate to="/users" replace />;
}
