import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { TopBar } from '../components/layout/TopBar';
import { TelemetryFeatureValues } from '../components/TelemetryFeatureValues';
import { Badge } from '../components/ui/Badge';
import { Panel, pkDateTime, timeAgo } from '../components/ui/Panel';
import { Identity, SearchBox, SourceBadge, SourceSelect } from '../components/ui/Table';
import { RISK_LABEL, riskBadge, shortId } from '../components/admin/AdminActions';
import { useLiveData, type TelemetryRow } from '../context/LiveDataContext';
import { conditionLabel, ubRecordings } from '../data/ubData';
import { UB_COLOR, type Source } from '../lib/members';

type Kind = 'window' | 'decision' | 'admin' | 'recording';
interface LogEntry {
  id: string;
  source: Source;
  kind: Kind;
  time: string | null;
  userId: string;
  deviceId: string | null;
  color: string;
  sessionId: string | null;
  href: string | null;
  title: string;
  detail: string;
  risk?: string;
  row?: TelemetryRow;
  typing?: (number | null)[];
  mouse?: (number | null)[];
}

const KINDS: { id: 'all' | Kind; label: string }[] = [
  { id: 'all', label: 'All logs' },
  { id: 'window', label: 'Telemetry windows' },
  { id: 'decision', label: 'Risk decisions' },
  { id: 'admin', label: 'Unfreezes' },
  { id: 'recording', label: 'Recordings' },
];
const KIND_BADGE: Record<Kind, { label: string; variant: 'default' | 'info' | 'brand' | 'warning' }> = {
  window: { label: 'Telemetry', variant: 'default' },
  decision: { label: 'Risk', variant: 'info' },
  admin: { label: 'Unfreeze', variant: 'brand' },
  recording: { label: 'Recording', variant: 'warning' },
};
const PAGE = 100;

function describeWindow(row: TelemetryRow) {
  const parts: string[] = [];
  const rate = row.keyboard_features.typing_rate_keystrokes_per_minute;
  const speed = row.mouse_features.average_velocity_px_per_second;
  if (rate) parts.push(`typing ${Math.round(rate)} keys/min`);
  if (speed) parts.push(`mouse ${Math.round(speed)} px/s`);
  return parts.length ? parts.join(' · ') : 'no typing or mouse movement';
}

function Spark({ values, color }: { values: (number | null)[]; color: string }) {
  const clean = values.map((v) => v ?? 0);
  const max = Math.max(1, ...clean);
  return (
    <span className="flex h-6 items-end gap-px">
      {clean.map((v, i) => <span key={i} className="block w-1.5 rounded-sm" style={{ height: `${Math.max(6, (v / max) * 100)}%`, opacity: v ? 1 : 0.15, backgroundColor: color }} />)}
    </span>
  );
}

export function LogsPage() {
  const { rows, riskEvents, people, sessions, refresh, loading, lastUpdated } = useLiveData();
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [source, setSource] = useState<'all' | Source>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);

  const entries = useMemo(() => {
    const colorOf = (userId: string | null) => people.find((p) => p.userId === userId)?.color ?? UB_COLOR;
    const deviceOf = new Map(sessions.map((s) => [s.sessionId, s.deviceId]));
    const live: LogEntry[] = [];
    rows.forEach((row, i) => live.push({
      id: `w${i}`, source: 'live', kind: 'window', time: row.timestamp, userId: row.user_id ?? '', deviceId: row.device_id,
      color: colorOf(row.user_id), sessionId: row.session_id, href: `/sessions/${row.session_id}`,
      title: 'Telemetry window received', detail: `${describeWindow(row)} · IP ${row.public_ip_address ?? '—'}`, row,
    }));
    riskEvents.forEach((e, i) => {
      const admin = (e.note ?? '').includes('by an administrator');
      live.push({
        id: `e${i}`, source: 'live', kind: admin ? 'admin' : 'decision', time: e.created_at, userId: e.user_id,
        deviceId: deviceOf.get(e.session_id) ?? null, color: colorOf(e.user_id), sessionId: e.session_id, href: `/sessions/${e.session_id}`,
        title: admin ? 'Session unfrozen by an administrator' : `Risk ${RISK_LABEL[e.risk_state] ?? e.risk_state}`,
        detail: admin
          ? ((e.note ?? '').split(': ').slice(1).join(': ') || 'no reason given')
          : [e.modality, e.confidence_genuine != null ? `confidence ${Math.round(e.confidence_genuine * 100)}%` : null, e.note].filter(Boolean).join(' · '),
        risk: e.risk_state,
      });
    });
    live.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''));
    const ub: LogEntry[] = ubRecordings.map((r) => ({
      id: `u${r.session_id}`, source: 'recorded', kind: 'recording', time: null, userId: r.subject, deviceId: r.device_id, color: UB_COLOR,
      sessionId: r.session_id, href: `/users/recorded/${r.subject}`,
      title: `Recording, session ${r.session + 1}, task ${r.task}`,
      detail: `${r.minutes} min · ${r.keyboard_windows} typing and ${r.mouse_windows} mouse windows · ${conditionLabel(r.condition)}`,
      typing: r.typing, mouse: r.mouse_speed,
    }));
    return [...live, ...ub];
  }, [rows, riskEvents, people, sessions]);

  const q = query.trim().toLowerCase();
  const visible = entries.filter((e) => (kind === 'all' || e.kind === kind)
    && (source === 'all' || e.source === source)
    && (!q || `${e.userId} ${e.deviceId ?? ''} ${e.title} ${e.detail} ${e.sessionId ?? ''}`.toLowerCase().includes(q)));

  return (
    <>
      <TopBar title="Logs" />
      <div className="app-page space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Log type">
            {KINDS.map((k) => {
              const n = k.id === 'all' ? entries.length : entries.filter((e) => e.kind === k.id).length;
              const selected = kind === k.id;
              return (
                <button key={k.id} type="button" aria-pressed={selected} onClick={() => { setKind(k.id); setLimit(PAGE); }}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${selected ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                  {k.label}
                  <span className={`rounded-full px-1.5 text-xs ${selected ? 'bg-white/20' : 'bg-gray-100 text-gray-500'}`}>{n.toLocaleString()}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SourceSelect value={source} onChange={(v) => { setSource(v); setLimit(PAGE); }} />
            <SearchBox value={query} onChange={(v) => { setQuery(v); setLimit(PAGE); }} placeholder="Search user ID, device ID or session" />
            <button type="button" onClick={() => void refresh()} disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <Panel
          title="Activity logs"
          subtitle={`Live telemetry, risk decisions and unfreezes (newest first), then the recordings. Updated ${lastUpdated ? timeAgo(lastUpdated.toISOString()) : '—'}.`}
          bodyClassName="overflow-x-auto"
        >
          <table className="w-full min-w-[1040px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr><th className="w-8 px-3 py-3" /><th className="px-3 py-3">Time</th><th className="px-3 py-3">User ID / device ID</th><th className="px-3 py-3">Source</th><th className="px-3 py-3">Type</th><th className="px-3 py-3">Event</th><th className="px-3 py-3">Session</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.slice(0, limit).map((e) => {
                const expandable = !!e.row || !!e.typing;
                const expanded = open === e.id;
                return (
                  <Fragment key={e.id}>
                    <tr className={expandable ? 'cursor-pointer hover:bg-gray-50' : ''} onClick={() => expandable && setOpen(expanded ? null : e.id)}>
                      <td className="px-3 py-2.5 text-gray-400">{expandable && (expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-gray-600">{e.time ? pkDateTime(e.time) : 'Recorded'}</td>
                      <td className="px-3 py-2.5"><Identity userId={e.userId} deviceIds={e.deviceId ? [e.deviceId] : []} color={e.color} /></td>
                      <td className="px-3 py-2.5"><SourceBadge source={e.source} /></td>
                      <td className="px-3 py-2.5"><Badge variant={KIND_BADGE[e.kind].variant}>{KIND_BADGE[e.kind].label}</Badge></td>
                      <td className="px-3 py-2.5">
                        <span className="flex items-center gap-2 font-medium text-gray-900">
                          {e.title}
                          {e.risk && e.kind === 'admin' && <Badge variant={riskBadge(e.risk)}>{RISK_LABEL[e.risk]}</Badge>}
                        </span>
                        <span className="block text-xs text-gray-500">{e.detail}</span>
                      </td>
                      <td className="px-3 py-2.5">{e.sessionId && e.href ? <Link to={e.href} onClick={(ev) => ev.stopPropagation()} className="font-mono text-xs text-brand-600">{shortId(e.sessionId)}</Link> : '—'}</td>
                    </tr>
                    {expanded && (
                      <tr className="bg-gray-50/60">
                        <td />
                        <td colSpan={6} className="px-3 py-4">
                          {e.row ? (
                            <div className="grid gap-6 md:grid-cols-2">
                              <div><p className="mb-1 text-xs font-semibold text-gray-600">Keyboard features</p><TelemetryFeatureValues values={e.row.keyboard_features} /></div>
                              <div><p className="mb-1 text-xs font-semibold text-gray-600">Mouse features</p><TelemetryFeatureValues values={e.row.mouse_features} /></div>
                            </div>
                          ) : (
                            <div className="grid gap-6 md:grid-cols-2">
                              <div><p className="mb-1 text-xs font-semibold text-gray-600">Typing speed per minute</p><Spark values={e.typing ?? []} color="#0f766e" /></div>
                              <div><p className="mb-1 text-xs font-semibold text-gray-600">Mouse speed per minute</p><Spark values={e.mouse ?? []} color="#f97316" /></div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!visible.length && <tr><td colSpan={7} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading logs…' : 'No log matches this filter.'}</td></tr>}
            </tbody>
          </table>
          {visible.length > limit && (
            <div className="border-t border-gray-100 px-5 py-3 text-center">
              <button type="button" onClick={() => setLimit(limit + PAGE)} className="text-sm font-medium text-brand-600 hover:text-brand-700">
                Show {Math.min(PAGE, visible.length - limit)} more of {(visible.length - limit).toLocaleString()}
              </button>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
