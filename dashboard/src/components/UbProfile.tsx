import { Fragment, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Panel, StatCard, tooltipStyle } from './ui/Panel';
import { Badge } from './ui/Badge';
import { conditionLabel, ubData as data, ubProfiles, type UbRecording, type UbSubject as Subject } from '../data/ubData';
import { FEATURES, percentile, showValue as show } from '../lib/behaviour';
import { Meter } from './ui/Panel';

const SESSION_NAMES = ['Session 1 (training)', 'Session 2 (training + validation)', 'Session 3 (test)'];

/* How much the subject changes between sessions: mean absolute change vs session 1, in %. */
function drift(subject: Subject, modality: 'keyboard' | 'mouse') {
  const first = subject.sessions[0][modality];
  const last = subject.sessions[2][modality];
  if (!first || !last) return null;
  const keys = FEATURES.filter((f) => f.modality === modality).map((f) => f.key);
  const changes = keys
    .map((k) => (first[k] && last[k] != null ? Math.abs((last[k]! - first[k]!) / first[k]!) : null))
    .filter((v): v is number => v != null && Number.isFinite(v));
  return changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : null;
}

export function UbProfile({ id }: { id: string }) {
  const subject = data.subjects.find((s) => s.id === id);
  if (!subject) return null;
  const minutes = (n: number) => Math.round((n * data.window_seconds) / 60);
  const kbTotal = subject.sessions.reduce((n, s) => n + s.keyboard_windows, 0);
  const msTotal = subject.sessions.reduce((n, s) => n + s.mouse_windows, 0);
  const kbDrift = drift(subject, 'keyboard');
  const msDrift = drift(subject, 'mouse');
  const activity = subject.sessions.map((s) => ({
    name: `S${s.session + 1}`,
    Typing: minutes(s.keyboard_windows),
    Mouse: minutes(s.mouse_windows),
  }));
  const speed = subject.sessions.map((s, i) => ({
    name: `S${s.session + 1}`,
    [`User ${id}`]: s.keyboard?.typing_rate ?? 0,
    'All recorded users (median)': data.population[i].keyboard.typing_rate ?? 0,
  }));
  const conditions = Object.entries(subject.conditions);

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Typing recorded" value={`${minutes(kbTotal)} min`} hint={`${kbTotal.toLocaleString()} windows of 15 s`} />
        <StatCard label="Mouse recorded" value={`${minutes(msTotal)} min`} hint={`${msTotal.toLocaleString()} windows of 15 s`} />
        <StatCard
          label="Typing change, session 1 → 3"
          value={kbDrift != null ? `${(kbDrift * 100).toFixed(0)}%` : '—'}
          hint="average change of the typing features"
          tone={kbDrift == null ? 'default' : kbDrift < 0.15 ? 'good' : kbDrift < 0.3 ? 'warn' : 'bad'}
        />
        <StatCard
          label="Mouse change, session 1 → 3"
          value={msDrift != null ? `${(msDrift * 100).toFixed(0)}%` : '—'}
          hint="average change of the mouse features"
          tone={msDrift == null ? 'default' : msDrift < 0.15 ? 'good' : msDrift < 0.3 ? 'warn' : 'bad'}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Activity per recording session"
          subtitle="Minutes of typing and mouse use in each of the three sessions"
          action={<div className="flex gap-1">{conditions.map(([c]) => <Badge key={c} variant="default">{conditionLabel(c)}</Badge>)}</div>}
        >
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={activity} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} tickLine={false} axisLine={false} />
                <YAxis unit=" min" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${v} min`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Typing" fill="#0f766e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Mouse" fill="#f97316" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Typing speed per session" subtitle="Median keys per minute, compared with all 148 recorded users">
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={speed} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${Math.round(Number(v))} keys/min`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey={`User ${id}`} fill="#df454c" radius={[4, 4, 0, 0]} />
                <Bar dataKey="All recorded users (median)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Standing id={id} />

      <Panel title="Behaviour profile" subtitle="Median of each feature in every session. The model learns these patterns; a big change between sessions makes the subject harder to recognise." bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
            <tr>
              <th className="px-5 py-3">Feature</th>
              {SESSION_NAMES.map((n) => <th key={n} className="px-3 py-3 text-right">{n}</th>)}
              <th className="px-5 py-3 text-right">All recorded users, session 3</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {FEATURES.map((f) => (
              <tr key={f.key}>
                <td className="px-5 py-2.5">
                  <span className="font-medium text-gray-900">{f.label}</span>
                  <span className="ml-2 text-xs text-gray-400">{f.modality}</span>
                </td>
                {subject.sessions.map((s) => (
                  <td key={s.session} className="px-3 py-2.5 text-right tabular-nums text-gray-700">{show(s[f.modality]?.[f.key], f)}</td>
                ))}
                <td className="px-5 py-2.5 text-right tabular-nums text-gray-500">{show(data.population[2][f.modality][f.key], f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Recordings subject={subject} />
    </>
  );
}

function Recordings({ subject }: { subject: Subject }) {
  const [open, setOpen] = useState<string | null>(subject.recordings[0]?.session_id ?? null);
  const devices = [...new Set(subject.recordings.map((r) => r.device_id))];
  return (
    <Panel
      title="Recordings"
      subtitle={`${subject.recordings.length} recordings on ${devices.length} keyboard${devices.length > 1 ? 's' : ''}. Open one to see typing and mouse speed minute by minute.`}
      bodyClassName="overflow-x-auto"
    >
      <table className="w-full min-w-[820px] text-sm">
        <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
          <tr>
            <th className="w-8 px-3 py-3" />
            <th className="px-3 py-3">Recording ID</th>
            <th className="px-3 py-3">Session</th>
            <th className="px-3 py-3">Task</th>
            <th className="px-3 py-3">Keyboard device</th>
            <th className="px-3 py-3 text-right">Length</th>
            <th className="px-3 py-3 text-right">Typing windows</th>
            <th className="px-3 py-3 text-right">Mouse windows</th>
            <th className="px-5 py-3 text-right">Median typing</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {subject.recordings.map((r) => {
            const expanded = open === r.session_id;
            const typing = r.typing.filter((v): v is number => v != null).sort((a, b) => a - b);
            return (
              <Fragment key={r.session_id}>
                <tr className="cursor-pointer hover:bg-gray-50" onClick={() => setOpen(expanded ? null : r.session_id)}>
                  <td className="px-3 py-2.5 text-gray-400">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                  <td className="px-3 py-2.5 font-mono text-xs text-gray-800">{r.session_id}</td>
                  <td className="px-3 py-2.5">Session {r.session + 1}</td>
                  <td className="px-3 py-2.5">Task {r.task}</td>
                  <td className="px-3 py-2.5 font-mono text-xs text-gray-600" title={r.device_id}>{r.device_id.slice(0, 12)}…</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.minutes} min</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.keyboard_windows}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.mouse_windows}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{typing.length ? `${typing[Math.floor(typing.length / 2)]} keys/min` : '—'}</td>
                </tr>
                {expanded && (
                  <tr className="bg-gray-50/60">
                    <td />
                    <td colSpan={8} className="px-3 py-4"><Timeline recording={r} /></td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function Timeline({ recording }: { recording: UbRecording }) {
  const points = recording.typing.map((t, i) => ({ minute: `${i + 1}`, Typing: t, Mouse: recording.mouse_speed[i] ?? null }));
  return (
    <div className="h-[200px] rounded-lg border border-gray-200 bg-white p-3">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 5" stroke="#e9eef3" vertical={false} />
          <XAxis dataKey="minute" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} label={{ value: 'minute', position: 'insideBottomRight', fontSize: 11, fill: '#94a3b8' }} />
          <YAxis yAxisId="t" tick={{ fontSize: 11, fill: '#0f766e' }} tickLine={false} axisLine={false} />
          <YAxis yAxisId="m" orientation="right" tick={{ fontSize: 11, fill: '#f97316' }} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line yAxisId="t" dataKey="Typing" name="Typing (keys/min)" stroke="#0f766e" strokeWidth={2} dot={false} connectNulls />
          <Line yAxisId="m" dataKey="Mouse" name="Mouse speed (px/s)" stroke="#f97316" strokeWidth={2} dot={{ r: 2 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Standing({ id }: { id: string }) {
  const own = ubProfiles.get(id);
  if (!own) return null;
  const all = [...ubProfiles.values()];
  return (
    <Panel title="Compared with the other 147 recorded users" subtitle="Where this user's usual behaviour sits among all recorded users (0% = lowest, 100% = highest)">
      <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
        {FEATURES.map((f) => {
          const p = percentile(own[f.key], all.map((x) => x[f.key]));
          return (
            <div key={f.key}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-gray-800">{f.label} <span className="text-xs font-normal text-gray-400">{f.modality}</span></span>
                <span className="tabular-nums text-gray-600">{show(own[f.key], f)}</span>
              </div>
              <Meter value={p} color={f.modality === 'keyboard' ? '#0f766e' : '#f97316'} label={`${f.label} percentile`} />
              <p className="mt-0.5 text-xs text-gray-500">{p == null ? 'No data' : `Higher than ${Math.round(p * 100)}% of recorded users`}</p>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
