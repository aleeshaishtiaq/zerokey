import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge } from './ui/Badge';
import { Panel, StatCard, tooltipStyle } from './ui/Panel';
import { FEATURES, change, dailySpeeds, difference, pkDayKey, pkHour, profileOf, shortDay, showValue } from '../lib/behaviour';
import { ubTypical } from '../data/ubData';
import { useLiveData, type LivePerson } from '../context/LiveDataContext';

function closeness(d: number | null) {
  if (d == null) return { label: 'Not enough data', tone: 'default' as const };
  if (d < 0.15) return { label: 'Same as usual', tone: 'success' as const };
  if (d < 0.3) return { label: 'Slightly different', tone: 'warning' as const };
  return { label: 'Unusual', tone: 'danger' as const };
}

export function LiveBehaviour({ person }: { person: LivePerson }) {
  const { people } = useLiveData();
  const today = pkDayKey(new Date().toISOString());
  const usual = useMemo(() => profileOf(person.rows), [person.rows]);
  const todayRows = useMemo(() => person.rows.filter((r) => pkDayKey(r.timestamp) === today), [person.rows, today]);
  const now = useMemo(() => profileOf(todayRows), [todayRows]);
  const team = useMemo(() => profileOf(people.flatMap((p) => p.rows)), [people]);
  const days = useMemo(() => dailySpeeds(person.rows).slice(-14).map((d) => ({ ...d, label: shortDay(d.day) })), [person.rows]);
  const hours = useMemo(() => {
    const counts = Array.from({ length: 24 }, (_, h) => ({ hour: `${String(h).padStart(2, '0')}`, windows: 0 }));
    for (const row of person.rows) counts[pkHour(row.timestamp)].windows += 1;
    return counts;
  }, [person.rows]);
  const kbToday = closeness(todayRows.length ? difference(usual, now, 'keyboard') : null);
  const msToday = closeness(todayRows.length ? difference(usual, now, 'mouse') : null);
  const busiest = hours.reduce((a, b) => (b.windows > a.windows ? b : a), hours[0]);

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Usual typing speed" value={showValue(usual.typing_rate, FEATURES[0])} hint={`today ${showValue(now.typing_rate, FEATURES[0])}`} />
        <StatCard label="Usual mouse speed" value={showValue(usual.velocity, FEATURES[6])} hint={`today ${showValue(now.velocity, FEATURES[6])}`} />
        <StatCard label="Typing today" value={kbToday.label} tone={kbToday.tone === 'success' ? 'good' : kbToday.tone === 'warning' ? 'warn' : kbToday.tone === 'danger' ? 'bad' : 'default'} hint="compared with all earlier days" />
        <StatCard label="Busiest hour" value={busiest.windows ? `${busiest.hour}:00` : '—'} hint="Pakistan time" />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title="Behaviour by day" subtitle="Median typing speed and mouse speed each day (last 14 active days)">
          <div className="h-[250px]">
            {days.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={days} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="t" tick={{ fontSize: 11, fill: '#0f766e' }} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="m" orientation="right" tick={{ fontSize: 11, fill: '#f97316' }} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => Math.round(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line yAxisId="t" dataKey="typing" name="Typing (keys/min)" stroke="#0f766e" strokeWidth={2.2} dot={{ r: 3 }} connectNulls />
                  <Line yAxisId="m" dataKey="mouse" name="Mouse speed (px/s)" stroke="#f97316" strokeWidth={2.2} dot={{ r: 3 }} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            ) : <p className="py-20 text-center text-sm text-gray-500">No behaviour yet.</p>}
          </div>
        </Panel>
        <Panel title="Active hours" subtitle="Windows per hour of the day (Pakistan time)">
          <div className="h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hours} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                <XAxis dataKey="hour" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} interval={2} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle} labelFormatter={(h) => `${h}:00`} />
                <Bar dataKey="windows" name="Windows" fill={person.color} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel
        title="Behaviour profile"
        subtitle="How this member types and uses the mouse. Today is compared with all earlier days; the team and the recorded users give a sense of normal."
        action={<div className="flex gap-2"><Badge variant={kbToday.tone}>Typing: {kbToday.label}</Badge><Badge variant={msToday.tone}>Mouse: {msToday.label}</Badge></div>}
        bodyClassName="overflow-x-auto"
      >
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
            <tr><th className="px-5 py-3">Feature</th><th className="px-3 py-3 text-right">Usual</th><th className="px-3 py-3 text-right">Today</th><th className="px-3 py-3 text-right">Change</th><th className="px-3 py-3 text-right">Whole team</th><th className="px-5 py-3 text-right">Recorded users (typical)</th></tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {FEATURES.map((f) => {
              const c = change(usual[f.key], now[f.key]);
              return (
                <tr key={f.key}>
                  <td className="px-5 py-2.5"><span className="font-medium text-gray-900">{f.label}</span><span className="ml-2 text-xs text-gray-400">{f.modality}</span></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{showValue(usual[f.key], f)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{showValue(now[f.key], f)}</td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${c == null ? 'text-gray-400' : Math.abs(c) > 0.3 ? 'font-semibold text-red-600' : Math.abs(c) > 0.15 ? 'text-amber-600' : 'text-emerald-700'}`}>
                    {c == null ? '—' : `${c > 0 ? '+' : ''}${Math.round(c * 100)}%`}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-600">{showValue(team[f.key], f)}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums text-gray-500">{showValue(ubTypical[f.key], f)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
