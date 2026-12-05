import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApiGet, useApiPost } from '../lib/api';
import { shortUserId } from '../lib/ids';

/* Shapes of the existing API (src/api/routes.py, src/data/risk_store.py). */
export interface TelemetryRow {
  user_id: string | null;
  device_id: string;
  session_id: string;
  timestamp: string;
  public_ip_address: string | null;
  mouse_features: Record<string, number | null>;
  keyboard_features: Record<string, number | null>;
}

export interface RiskSessionRow {
  session_id: string;
  user_id: string;
  risk_state: string;
  updated_at: string;
}

export interface RiskEventRow {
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

export interface LiveSession {
  sessionId: string;
  userId: string;
  name: string;
  label: string | null;
  color: string;
  deviceId: string;
  ip: string | null;
  start: string;
  end: string;
  windows: number;
  riskState: string | null;
  riskUpdated: string | null;
}

export interface DeviceSummary {
  deviceId: string;
  owners: string[];
  firstSeen: string;
  lastSeen: string;
  sessions: number;
  windows: number;
  ip: string | null;
}


export interface SessionSummary {
  sessionId: string;
  deviceId: string;
  ip: string | null;
  start: string;
  end: string;
  windows: number;
  typingRate: number | null;
  mouseVelocity: number | null;
}

export interface LivePerson {
  userId: string;
  label: string;
  name: string;
  deviceIds: string[];
  color: string;
  windows: number;
  sessions: SessionSummary[];
  devices: number;
  firstSeen: string;
  lastSeen: string;
  activeDays: number;
  windowsToday: number;
  perDay: Record<string, number>;
  latestRisk: RiskSessionRow | null;
  rows: TelemetryRow[];
}

/* The three team members, in the order the training pipeline labels them (sorted user ID). */
const TEAM = [
  { label: 'L01', name: 'Areeba', color: '#0d9488' },
  { label: 'L02', name: 'Aleesha', color: '#df454c' },
  { label: 'L03', name: 'Azka', color: '#6366f1' },
];
const LIVE_ROUND_START = '2026-11-28';
const REFRESH_MS = 120_000;

export function pkDay(iso: string) {
  return new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
}

function mean(values: (number | null | undefined)[]) {
  const usable = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return usable.length ? usable.reduce((a, b) => a + b, 0) / usable.length : null;
}

/** Optional VITE_LIVE_USERS="<auth0 id>=Areeba,<auth0 id>=Aleesha,<auth0 id>=Azka". */
function configuredNames(): Map<string, string> {
  const raw = (import.meta.env.VITE_LIVE_USERS ?? '').trim();
  const map = new Map<string, string>();
  for (const pair of raw.split(',')) {
    const index = pair.lastIndexOf('=');
    if (index > 0) map.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
  return map;
}

function assignTeam(rows: TelemetryRow[]) {
  const configured = configuredNames();
  const assigned = new Map<string, (typeof TEAM)[number]>();
  if (configured.size) {
    for (const [id, name] of configured) {
      const member = TEAM.find((m) => m.name.toLowerCase() === name.toLowerCase());
      if (member) assigned.set(id, member);
    }
    return assigned;
  }
  const ids = [...new Set(rows.filter((r) => r.user_id && pkDay(r.timestamp) >= LIVE_ROUND_START).map((r) => r.user_id as string))].sort();
  ids.slice(0, TEAM.length).forEach((id, index) => assigned.set(id, TEAM[index]));
  return assigned;
}

interface LiveDataValue {
  rows: TelemetryRow[];
  sessions: LiveSession[];
  devices: DeviceSummary[];
  displayName: (userId: string | null) => string;
  restore: (sessionId: string, userId: string, reason?: string) => Promise<void>;
  people: LivePerson[];
  others: number;
  otherUsers: string[];
  riskSessions: RiskSessionRow[];
  riskEvents: RiskEventRow[];
  status: { record_count?: number; latest_timestamp?: string | null } | null;
  loading: boolean;
  error: string;
  lastUpdated: Date | null;
  refresh: () => Promise<void>;
  personById: (userId: string) => LivePerson | undefined;
  personByLabel: (label: string) => LivePerson | undefined;
}

const LiveDataContext = createContext<LiveDataValue | null>(null);

export function LiveDataProvider({ children }: { children: ReactNode }) {
  const get = useApiGet();
  const post = useApiPost();
  const [rows, setRows] = useState<TelemetryRow[]>([]);
  const [riskSessions, setRiskSessions] = useState<RiskSessionRow[]>([]);
  const [riskEvents, setRiskEvents] = useState<RiskEventRow[]>([]);
  const [status, setStatus] = useState<LiveDataValue['status']>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const problems: string[] = [];
    const [exported, sessions, events, state] = await Promise.allSettled([
      get('/api/telemetry/export', 'text') as Promise<string>,
      get('/api/risk/sessions?limit=100') as Promise<RiskSessionRow[]>,
      get('/api/risk/events?limit=500') as Promise<RiskEventRow[]>,
      get('/api/telemetry/status') as Promise<LiveDataValue['status']>,
    ]);
    if (exported.status === 'fulfilled') {
      const parsed: TelemetryRow[] = [];
      for (const line of exported.value.split('\n')) {
        if (!line.trim()) continue;
        try {
          parsed.push(JSON.parse(line) as TelemetryRow);
        } catch {
          /* skip a broken line */
        }
      }
      setRows(parsed);
    } else {
      problems.push(`Telemetry: ${exported.reason instanceof Error ? exported.reason.message : 'unavailable'}`);
    }
    if (sessions.status === 'fulfilled' && Array.isArray(sessions.value)) setRiskSessions(sessions.value);
    else problems.push('Risk sessions are not available.');
    if (events.status === 'fulfilled' && Array.isArray(events.value)) setRiskEvents(events.value);
    if (state.status === 'fulfilled') setStatus(state.value);
    setError(problems.join(' '));
    setLastUpdated(new Date());
    setLoading(false);
  }, [get]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const { people, others, otherUsers } = useMemo(() => {
    const team = assignTeam(rows);
    const today = pkDay(new Date().toISOString());
    const byUser = new Map<string, TelemetryRow[]>();
    let otherRows = 0;
    const otherIds = new Set<string>();
    for (const row of rows) {
      if (row.user_id && team.has(row.user_id)) {
        const list = byUser.get(row.user_id) ?? [];
        list.push(row);
        byUser.set(row.user_id, list);
      } else {
        otherRows += 1;
        if (row.user_id) otherIds.add(row.user_id);
      }
    }
    const result: LivePerson[] = [];
    for (const [userId, member] of team) {
      const own = (byUser.get(userId) ?? []).slice().sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      const sessionMap = new Map<string, TelemetryRow[]>();
      const perDay: Record<string, number> = {};
      for (const row of own) {
        const list = sessionMap.get(row.session_id) ?? [];
        list.push(row);
        sessionMap.set(row.session_id, list);
        const day = pkDay(row.timestamp);
        perDay[day] = (perDay[day] ?? 0) + 1;
      }
      const sessions: SessionSummary[] = [...sessionMap.entries()].map(([sessionId, list]) => ({
        sessionId,
        deviceId: list[0].device_id,
        ip: list[list.length - 1].public_ip_address,
        start: list[0].timestamp,
        end: list[list.length - 1].timestamp,
        windows: list.length,
        typingRate: mean(list.map((r) => r.keyboard_features.typing_rate_keystrokes_per_minute)),
        mouseVelocity: mean(list.map((r) => r.mouse_features.average_velocity_px_per_second)),
      })).sort((a, b) => b.start.localeCompare(a.start));
      const latestRisk = riskSessions
        .filter((s) => s.user_id === userId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null;
      result.push({
        userId,
        ...member,
        name: shortUserId(userId),
        deviceIds: [...new Set(own.map((r) => r.device_id))],
        windows: own.length,
        sessions,
        devices: new Set(own.map((r) => r.device_id)).size,
        firstSeen: own[0]?.timestamp ?? '',
        lastSeen: own[own.length - 1]?.timestamp ?? '',
        activeDays: Object.keys(perDay).length,
        windowsToday: perDay[today] ?? 0,
        perDay,
        latestRisk,
        rows: own,
      });
    }
    result.sort((a, b) => a.label.localeCompare(b.label));
    return { people: result, others: otherRows, otherUsers: [...otherIds].sort() };
  }, [rows, riskSessions]);

  const displayName = useCallback((userId: string | null) => {
    if (!userId) return 'unknown';
    return shortUserId(userId);
  }, []);

  const sessionsList = useMemo<LiveSession[]>(() => {
    const groups = new Map<string, TelemetryRow[]>();
    for (const row of rows) {
      const list = groups.get(row.session_id) ?? [];
      list.push(row);
      groups.set(row.session_id, list);
    }
    const risk = new Map(riskSessions.map((r) => [r.session_id, r]));
    const result: LiveSession[] = [];
    for (const [sessionId, list] of groups) {
      list.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      const userId = list[0].user_id ?? '';
      const person = people.find((p) => p.userId === userId);
      const state = risk.get(sessionId);
      result.push({
        sessionId,
        userId,
        name: displayName(userId),
        label: person?.label ?? null,
        color: person?.color ?? '#64748b',
        deviceId: list[0].device_id,
        ip: list[list.length - 1].public_ip_address,
        start: list[0].timestamp,
        end: list[list.length - 1].timestamp,
        windows: list.length,
        riskState: state?.risk_state ?? null,
        riskUpdated: state?.updated_at ?? null,
      });
    }
    for (const state of riskSessions) {
      if (!groups.has(state.session_id)) {
        const person = people.find((p) => p.userId === state.user_id);
        result.push({
          sessionId: state.session_id, userId: state.user_id, name: displayName(state.user_id),
          label: person?.label ?? null, color: person?.color ?? '#64748b', deviceId: '', ip: null,
          start: state.updated_at, end: state.updated_at, windows: 0,
          riskState: state.risk_state, riskUpdated: state.updated_at,
        });
      }
    }
    return result.sort((a, b) => b.end.localeCompare(a.end));
  }, [rows, riskSessions, people, displayName]);

  const devices = useMemo<DeviceSummary[]>(() => {
    const map = new Map<string, { rows: number; sessions: Set<string>; owners: Set<string>; first: string; last: string; ip: string | null }>();
    for (const row of rows) {
      const entry = map.get(row.device_id) ?? { rows: 0, sessions: new Set<string>(), owners: new Set<string>(), first: row.timestamp, last: row.timestamp, ip: null };
      entry.rows += 1;
      entry.sessions.add(row.session_id);
      if (row.user_id) entry.owners.add(row.user_id);
      if (row.timestamp < entry.first) entry.first = row.timestamp;
      if (row.timestamp >= entry.last) {
        entry.last = row.timestamp;
        entry.ip = row.public_ip_address;
      }
      map.set(row.device_id, entry);
    }
    return [...map.entries()].map(([deviceId, entry]) => ({
      deviceId,
      owners: [...entry.owners],
      firstSeen: entry.first,
      lastSeen: entry.last,
      sessions: entry.sessions.size,
      windows: entry.rows,
      ip: entry.ip,
    })).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  }, [rows]);

  const restore = useCallback(async (sessionId: string, userId: string, reason?: string) => {
    await post(`/api/risk/sessions/${sessionId}/restore`, { user_id: userId || null, reason: reason || null });
    await refresh();
  }, [post, refresh]);

  const value = useMemo<LiveDataValue>(() => ({
    rows,
    sessions: sessionsList,
    devices,
    displayName,
    restore,
    people,
    others,
    otherUsers,
    riskSessions,
    riskEvents,
    status,
    loading,
    error,
    lastUpdated,
    refresh,
    personById: (userId: string) => people.find((p) => p.userId === userId),
    personByLabel: (label: string) => people.find((p) => p.label === label),
  }), [rows, sessionsList, devices, displayName, restore, people, others, otherUsers, riskSessions, riskEvents, status, loading, error, lastUpdated, refresh]);

  return <LiveDataContext.Provider value={value}>{children}</LiveDataContext.Provider>;
}

export function useLiveData() {
  const value = useContext(LiveDataContext);
  if (!value) throw new Error('useLiveData must be used within LiveDataProvider');
  return value;
}

export const TEAM_MEMBERS = TEAM;
