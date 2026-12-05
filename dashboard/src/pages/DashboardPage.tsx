import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertTriangle, Ban, Clock, RefreshCw, ShieldAlert, Users } from 'lucide-react';
import { TopBar } from '../components/layout/TopBar';
import { Avatar, Panel, StatCard, pkDateTime, timeAgo, tooltipStyle } from '../components/ui/Panel';
import { Badge, riskVariant } from '../components/ui/Badge';
import { useLiveData } from '../context/LiveDataContext';
import { BehaviourMonitor } from '../components/BehaviourMonitor';
import { isFrozen } from '../components/admin/AdminActions';
import { shortDeviceId, shortUserId } from '../lib/ids';
import { FEATURES, change, dailySpeeds, difference, pkDayKey, pkHour, profileOf, showValue } from '../lib/behaviour';
import { ubData, ubTypical } from '../data/ubData';

const RISK_STATES = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH', 'CRITICAL'] as const;
const RISK_COLORS: Record<string, string> = {
  LOW: '#22c55e', MEDIUM: '#3b82f6', HIGH: '#f59e0b', VERY_HIGH: '#e11d48', CRITICAL: '#b91c1c',
};
const SERIOUS = ['HIGH', 'VERY_HIGH', 'CRITICAL'];
const COMPARE = ['typing_rate', 'dwell_ms', 'flight_ms', 'velocity'];

function lastDays(count: number) {
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) days.push(pkDayKey(new Date(Date.now() - i * 86_400_000).toISOString()));
  return days;
}

function ChangeBadge({ value }: { value: number | null }) {
  if (value == null) return <span className="text-xs text-gray-400">no data today</span>;
  const pct = Math.round(value * 100);
  const tone = Math.abs(value) > 0.3 ? 'text-red-600 bg-red-50' : Math.abs(value) > 0.15 ? 'text-amber-700 bg-amber-50' : 'text-emerald-700 bg-emerald-50';
  return <span className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${tone}`}>{pct > 0 ? '+' : ''}{pct}%</span>;
}

export function DashboardPage() {
  const live = useLiveData();
  const now = Date.now();
  const today = pkDayKey(new Date().toISOString());

  const team = useMemo(() => live.people.map((person) => {
    const todayRows = person.rows.filter((r) => pkDayKey(r.timestamp) === today);
    const usual = profileOf(person.rows);
    const current = profileOf(todayRows);
    const daily = new Map(dailySpeeds(person.rows).map((d) => [d.day, d]));
    return {
      person,
      usual,
      current,
      todayWindows: todayRows.length,
      typingChange: todayRows.length ? change(usual.typing_rate, current.typing_rate) : null,
      mouseChange: todayRows.length ? change(usual.velocity, current.velocity) : null,
      unusual: todayRows.length ? difference(usual, current) : null,
      spark: lastDays(7).map((day) => ({ day, typing: daily.get(day)?.typing ?? null })),
      daily,
    };
  }), [live.people, today]);


  const hours = useMemo(() => {
    const data = Array.from({ length: 24 }, (_, h) => ({ hour: String(h).padStart(2, '0') } as Record<string, string | number>));
    for (const person of live.people) {
      for (const d of data) d[person.name] = 0;
      for (const row of person.rows) {
        const h = pkHour(row.timestamp);
        data[h][person.name] = (data[h][person.name] as number) + 1;
      }
    }
    return data;
  }, [live.people]);

  const compare = useMemo(() => COMPARE.map((key) => {
    const feature = FEATURES.find((f) => f.key === key)!;
    const rows = [
      ...team.map((t) => ({ name: t.person.name, value: t.usual[key], color: t.person.color })),
      { name: 'Recorded users (typical)', value: ubTypical[key], color: '#94a3b8' },
    ];
    return { feature, rows };
  }), [team]);

  const riskMix = useMemo(() => RISK_STATES.map((state) => ({
    name: state.replace('_', ' '),
    key: state,
    value: live.riskSessions.filter((s) => s.risk_state === state).length,
  })), [live.riskSessions]);
  const atRisk = live.riskSessions.filter((s) => SERIOUS.includes(s.risk_state));
  const alerts24 = live.riskEvents.filter((e) => SERIOUS.includes(e.risk_state) && now - new Date(e.created_at).getTime() < 86_400_000).length;
  const activeNow = live.people.filter((p) => p.lastSeen && now - new Date(p.lastSeen).getTime() < 300_000).length;
  const windowsToday = live.people.reduce((n, p) => n + p.windowsToday, 0);
  const frozen = live.sessions.filter((x) => isFrozen(x.riskState)).length;

  const attention = useMemo(() => {
    const items: { key: string; tone: 'danger' | 'warning'; title: string; detail: string; to: string }[] = [];
    for (const s of atRisk) {
      items.push({
        key: `r-${s.session_id}`,
        tone: s.risk_state === 'HIGH' ? 'warning' : 'danger',
        title: `${live.displayName(s.user_id)}: session at ${s.risk_state.replace('_', ' ').toLowerCase()} risk`,
        detail: `updated ${timeAgo(s.updated_at, now)}`,
        to: `/sessions/${s.session_id}`,
      });
    }
    for (const t of team) {
      if (t.unusual != null && t.unusual >= 0.3) {
        items.push({
          key: `b-${t.person.userId}`,
          tone: 'warning',
          title: `${t.person.name}: behaviour today is unusual`,
          detail: `${Math.round(t.unusual * 100)}% away from the usual typing and mouse pattern`,
          to: `/users/live/${t.person.label}`,
        });
      }
    }
    return items.slice(0, 6);
  }, [atRisk, team, live, now]);

  const chartWindows = useMemo(() => live.rows
    .slice()
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 40)
    .reverse()
    .map((row) => ({
      window: new Date(row.timestamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' }),
      typingRate: row.keyboard_features.typing_rate_keystrokes_per_minute,
      mouseVelocity: row.mouse_features.average_velocity_px_per_second,
    })), [live.rows]);

  const lastWindow = live.status?.latest_timestamp ?? live.people.map((p) => p.lastSeen).sort().pop();
  const legendPeople = live.people;

  return (
    <>
      <TopBar title="Security Overview" />
      <div className="app-page">
        <div className="mx-auto max-w-[1440px] space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm text-gray-500">
              Continuous authentication: how each user types and uses the mouse, and what the risk engine decided. Live and recorded users together.
            </p>
            <button
              type="button"
              onClick={() => void live.refresh()}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <RefreshCw className={`h-4 w-4 ${live.loading ? 'animate-spin' : ''}`} />
              {live.lastUpdated ? `Updated ${timeAgo(live.lastUpdated.toISOString(), now)}` : 'Loading…'}
            </button>
          </div>
          {live.error && (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{live.error}</p>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <StatCard label="Users" value={live.people.length + ubData.subjects.length} hint={`${live.people.length} live (${activeNow} active now) + ${ubData.subjects.length} recorded`} icon={<Users className="h-4 w-4" />} tone={activeNow ? 'good' : 'default'} />
            <StatCard label="Windows today" value={windowsToday.toLocaleString()} hint="15-second behaviour summaries" icon={<Activity className="h-4 w-4" />} />
            <StatCard label="Last window" value={timeAgo(lastWindow, now)} hint={pkDateTime(lastWindow)} icon={<Clock className="h-4 w-4" />} tone={lastWindow && now - new Date(lastWindow).getTime() < 600_000 ? 'good' : 'default'} />
            <StatCard label="Sessions at high risk" value={atRisk.length} hint={`of ${live.riskSessions.length} scored sessions`} icon={<ShieldAlert className="h-4 w-4" />} tone={atRisk.length ? 'bad' : 'good'} />
            <StatCard label="Alerts, last 24 h" value={alerts24} hint="High, very high or critical" icon={<AlertTriangle className="h-4 w-4" />} tone={alerts24 ? 'warn' : 'good'} />
            <StatCard label="Frozen sessions" value={frozen} hint="frozen by the risk engine" icon={<Ban className="h-4 w-4" />} tone={frozen ? 'bad' : 'good'} />
          </div>

          <Panel title="Live users" subtitle="Today's behaviour compared with each user's usual pattern" action={<Link to="/users" className="text-sm font-semibold text-brand-700">All users</Link>}>
            <div className="grid gap-4 md:grid-cols-3">
            {team.map((t) => {
              const person = t.person;
              const member = person;
              const online = person?.lastSeen ? now - new Date(person.lastSeen).getTime() < 300_000 : false;
              const risk = person?.latestRisk?.risk_state;
              return (
                <Link key={member.label} to={`/users/live/${member.label}`} className="group rounded-xl border border-gray-200 p-4 transition hover:border-gray-300 hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <Avatar name={person.userId} color={member.color} />
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-gray-900 group-hover:text-brand-700" title={person.userId}>{shortUserId(person.userId)}</p>
                        <p className="font-mono text-[11px] text-gray-500" title={person.deviceIds.join('\n')}>{shortDeviceId(person.deviceIds[0])}{person.deviceIds.length > 1 ? ` +${person.deviceIds.length - 1}` : ''}</p>
                        <p className="text-xs text-gray-500">{online ? <span className="font-semibold text-emerald-700">Active now</span> : person?.lastSeen ? `Seen ${timeAgo(person.lastSeen, now)}` : 'No data yet'}</p>
                      </div>
                    </div>
                    {risk ? <Badge variant={riskVariant(risk.replace('_', ' '))}>{risk.replace('_', ' ')}</Badge> : null}
                  </div>
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-gray-500">Typing today</dt>
                      <dd className="flex items-center gap-2 tabular-nums"><span className="font-semibold text-gray-900">{showValue(t?.current.typing_rate, FEATURES[0])}</span><ChangeBadge value={t?.typingChange ?? null} /></dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-gray-500">Mouse today</dt>
                      <dd className="flex items-center gap-2 tabular-nums"><span className="font-semibold text-gray-900">{showValue(t?.current.velocity, FEATURES[6])}</span><ChangeBadge value={t?.mouseChange ?? null} /></dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-gray-500">Windows today</dt>
                      <dd className="font-semibold tabular-nums text-gray-900">{t?.todayWindows ?? 0}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 h-[44px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={t?.spark ?? []} margin={{ top: 4, right: 2, left: 2, bottom: 2 }}>
                        <Line dataKey="typing" stroke={member.color} strokeWidth={2} dot={false} connectNulls />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-[11px] text-gray-400">Typing speed, last 7 days</p>
                </Link>
              );
            })}
            </div>
          </Panel>

          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Needs attention" subtitle="Risky sessions and unusual behaviour today" action={<Link to="/alerts" className="text-sm font-semibold text-brand-700">Alerts</Link>} bodyClassName="divide-y divide-gray-100">
              {attention.map((item) => (
                <Link key={item.key} to={item.to} className="flex items-start gap-3 px-5 py-3 hover:bg-gray-50">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.tone === 'danger' ? 'bg-red-500' : 'bg-amber-500'}`} />
                  <span><span className="block text-sm font-medium text-gray-900">{item.title}</span><span className="block text-xs text-gray-500">{item.detail}</span></span>
                </Link>
              ))}
              {!attention.length && (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm font-medium text-emerald-700">All clear</p>
                  <p className="mt-1 text-xs text-gray-500">No risky session, and everyone's behaviour today matches their usual pattern.</p>
                </div>
              )}
            </Panel>
            <Panel title="Risk engine" subtitle="Current state of scored sessions" action={<Link to="/risk" className="text-sm font-semibold text-brand-700">Live risk</Link>}>
              <div className="flex items-center gap-4">
                <div className="relative h-[170px] w-[170px] shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={riskMix.some((r) => r.value) ? riskMix : [{ name: 'None', key: 'NONE', value: 1 }]} dataKey="value" innerRadius={52} outerRadius={78} paddingAngle={2} stroke="none">
                        {(riskMix.some((r) => r.value) ? riskMix : [{ key: 'NONE' }]).map((entry) => <Cell key={entry.key} fill={RISK_COLORS[entry.key] ?? '#e5e7eb'} />)}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-semibold text-gray-900">{live.riskSessions.length}</span>
                    <span className="text-[11px] text-gray-500">sessions</span>
                  </div>
                </div>
                <ul className="flex-1 space-y-2">
                  {riskMix.map((item) => (
                    <li key={item.key} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2 text-gray-600"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: RISK_COLORS[item.key] }} />{item.name}</span>
                      <span className="font-semibold tabular-nums text-gray-900">{item.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Panel>
          </div>

          <BehaviourMonitor />

          <Panel title="When the team works" subtitle="Behaviour windows per hour of the day, all days (Pakistan time)">
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hours} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={tooltipStyle} labelFormatter={(h) => `${h}:00 – ${h}:59`} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {legendPeople.map((p) => <Bar key={p.userId} dataKey={p.name} stackId="h" fill={p.color} />)}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

          <Panel title="Live users and recorded users" subtitle={`Each live user's usual value next to the typical of the ${ubData.subjects.length} recorded users`} action={<Link to="/users" className="text-sm font-semibold text-brand-700">All users</Link>}>
            <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
              {compare.map(({ feature, rows }) => {
                const max = Math.max(1, ...rows.map((r) => r.value ?? 0));
                return (
                  <div key={feature.key}>
                    <p className="text-sm font-semibold text-gray-900">{feature.label}</p>
                    <p className="mb-3 text-xs text-gray-500">higher = {feature.higher}</p>
                    <ul className="space-y-2">
                      {rows.map((r) => (
                        <li key={r.name}>
                          <div className="mb-0.5 flex justify-between text-xs"><span className="text-gray-600">{r.name}</span><span className="font-semibold tabular-nums text-gray-800">{showValue(r.value, feature)}</span></div>
                          <div className="h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full" style={{ width: `${((r.value ?? 0) / max) * 100}%`, backgroundColor: r.color }} /></div>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel title="Live activity" subtitle="Typing rate and mouse speed in the latest 40 windows, oldest to newest" action={<Link to="/logs" className="text-sm font-semibold text-brand-700">View all logs</Link>}>
            {chartWindows.length ? (
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartWindows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="keyboardGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0f766e" stopOpacity={0.24} />
                        <stop offset="100%" stopColor="#0f766e" stopOpacity={0.025} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                    <XAxis dataKey="window" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area yAxisId="left" type="monotone" dataKey="typingRate" name="Typing rate (keys/min)" stroke="#0f766e" fill="url(#keyboardGradient)" strokeWidth={2.2} connectNulls />
                    <Line yAxisId="right" type="monotone" dataKey="mouseVelocity" name="Mouse speed (px/s)" stroke="#f97316" strokeWidth={2.2} dot={false} connectNulls />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-16 text-center text-sm text-gray-500">{live.loading ? 'Loading behavioural telemetry…' : 'No behavioural telemetry available yet.'}</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
