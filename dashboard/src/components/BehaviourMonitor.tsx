import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Panel, tooltipStyle } from './ui/Panel';
import { useLiveData } from '../context/LiveDataContext';
import { median } from '../lib/behaviour';
import { shortUserId } from '../lib/ids';

/* Cool monitor palette, one colour per live user. */
const PALETTE = ['#38bdf8', '#6366f1', '#a855f7', '#22d3ee', '#3b82f6', '#c084fc'];
const RANGES = [
  { id: 24, label: '24 h', bucket: 1 },
  { id: 48, label: '48 h', bucket: 1 },
  { id: 168, label: '7 days', bucket: 4 },
] as const;
const HOUR = 3_600_000;

function label(ms: number) {
  return new Date(ms).toLocaleString('en-US', { timeZone: 'Asia/Karachi', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function Tick({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <text x={0} y={0} dy={10} textAnchor="end" transform="rotate(-40)" fontSize={10.5} fill="#64748b">{payload?.value}</text>
    </g>
  );
}

type Metric = 'typing' | 'mouse';

export function BehaviourMonitor() {
  const { people, riskEvents } = useLiveData();
  const [hours, setHours] = useState<number>(48);
  const [metric, setMetric] = useState<Metric>('typing');
  const range = RANGES.find((r) => r.id === hours) ?? RANGES[1];
  const series = people.map((p, i) => ({ key: shortUserId(p.userId), userId: p.userId, color: PALETTE[i % PALETTE.length] }));

  const { confidence, speed, hasConfidence, hasSpeed } = useMemo(() => {
    const step = range.bucket * HOUR;
    const end = Math.ceil(Date.now() / step) * step;
    const start = end - hours * HOUR;
    const buckets = Array.from({ length: Math.round((end - start) / step) }, (_, i) => start + i * step);
    const slot = (iso: string) => {
      const t = new Date(iso).getTime();
      return t < start || t >= end ? -1 : Math.floor((t - start) / step);
    };
    const conf = buckets.map(() => new Map<string, number[]>());
    for (const e of riskEvents) {
      if (e.confidence_genuine == null) continue;
      const i = slot(e.created_at);
      if (i < 0) continue;
      const list = conf[i].get(e.user_id) ?? [];
      list.push(e.confidence_genuine * 100);
      conf[i].set(e.user_id, list);
    }
    const spd = buckets.map(() => new Map<string, number[]>());
    for (const p of people) {
      for (const r of p.rows) {
        const i = slot(r.timestamp);
        if (i < 0) continue;
        const v = metric === 'typing' ? r.keyboard_features.typing_rate_keystrokes_per_minute : r.mouse_features.average_velocity_px_per_second;
        if (!v) continue;
        const list = spd[i].get(p.userId) ?? [];
        list.push(v);
        spd[i].set(p.userId, list);
      }
    }
    let anyConf = false;
    let anySpeed = false;
    const confidenceData = buckets.map((b, i) => {
      const point: Record<string, number | string | null> = { t: label(b) };
      for (const s of series) {
        const v = median(conf[i].get(s.userId) ?? []);
        point[s.key] = v == null ? null : Math.round(v * 10) / 10;
        anyConf ||= v != null;
      }
      return point;
    });
    const speedData = buckets.map((b, i) => {
      const point: Record<string, number | string | null> = { t: label(b) };
      for (const s of series) {
        const v = median(spd[i].get(s.userId) ?? []);
        point[s.key] = v == null ? null : Math.round(v);
        anySpeed ||= v != null;
      }
      return point;
    });
    return { confidence: confidenceData, speed: speedData, hasConfidence: anyConf, hasSpeed: anySpeed };
  }, [people, riskEvents, hours, metric, range.bucket]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (active: boolean) =>
    `rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`;

  const lines = (unit: string) => series.map((s) => (
    <Line
      key={s.key}
      type="stepAfter"
      dataKey={s.key}
      stroke={s.color}
      strokeWidth={2}
      dot={false}
      activeDot={{ r: 4, strokeWidth: 0 }}
      connectNulls
      unit={unit}
      isAnimationActive
      animationDuration={1400}
      animationEasing="ease-out"
    />
  ));

  return (
    <Panel
      className="monitor-panel"
      title="Live behaviour monitor"
      subtitle="Each live user over time: how sure the risk engine is that it is really them, and how they type or move the mouse. Hover to compare at the same moment."
      action={
        <div className="inline-flex rounded-lg bg-gray-100 p-0.5" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={hours === r.id} className={toggle(hours === r.id)} onClick={() => setHours(r.id)}>{r.label}</button>
          ))}
        </div>
      }
    >
      <div className="space-y-2">
        <div>
          <p className="mb-1 text-sm font-semibold text-gray-900">Confidence it is the real user</p>
          <div className="h-[230px]">
            {hasConfidence ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={confidence} syncId="monitor" margin={{ top: 6, right: 12, left: -6, bottom: 34 }}>
                  <CartesianGrid stroke="#e2e8f0" strokeDasharray="2 4" />
                  <XAxis dataKey="t" tick={<Tick />} interval="preserveStartEnd" minTickGap={28} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} />
                  <YAxis domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} label={{ value: 'percent', angle: -90, position: 'insideLeft', offset: 18, fontSize: 11, fill: '#94a3b8' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend verticalAlign="top" align="right" height={24} iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
                  {lines('%')}
                </LineChart>
              </ResponsiveContainer>
            ) : <p className="py-24 text-center text-sm text-gray-500">No risk decision in this time range.</p>}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-900">{metric === 'typing' ? 'Typing speed' : 'Mouse speed'}</p>
            <div className="inline-flex rounded-lg bg-gray-100 p-0.5" role="group" aria-label="Behaviour">
              <button type="button" aria-pressed={metric === 'typing'} className={toggle(metric === 'typing')} onClick={() => setMetric('typing')}>Typing</button>
              <button type="button" aria-pressed={metric === 'mouse'} className={toggle(metric === 'mouse')} onClick={() => setMetric('mouse')}>Mouse</button>
            </div>
          </div>
          <div className="h-[250px]">
            {hasSpeed ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={speed} syncId="monitor" margin={{ top: 6, right: 12, left: -6, bottom: 34 }}>
                  <CartesianGrid stroke="#e2e8f0" strokeDasharray="2 4" />
                  <XAxis dataKey="t" tick={<Tick />} interval="preserveStartEnd" minTickGap={28} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} label={{ value: metric === 'typing' ? 'keys/min' : 'px/s', angle: -90, position: 'insideLeft', offset: 18, fontSize: 11, fill: '#94a3b8' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend verticalAlign="top" align="right" height={24} iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
                  {lines(metric === 'typing' ? ' keys/min' : ' px/s')}
                </LineChart>
              </ResponsiveContainer>
            ) : <p className="py-24 text-center text-sm text-gray-500">No typing or mouse activity in this time range.</p>}
          </div>
        </div>
      </div>
    </Panel>
  );
}
