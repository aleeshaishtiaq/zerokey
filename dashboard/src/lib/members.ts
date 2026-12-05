import { useMemo } from 'react';
import { useLiveData, type LiveSession } from '../context/LiveDataContext';
import { ubData, ubDevices, ubProfiles, ubRecordings } from '../data/ubData';
import { profileOf } from './behaviour';

export type Source = 'live' | 'recorded';
export const UB_COLOR = '#64748b';

export interface Member {
  key: string;
  source: Source;
  userId: string;
  deviceIds: string[];
  color: string;
  href: string;
  sessions: number;
  windows: number;
  lastSeen: string | null;
  risk: string | null;
  typing: number | null;
  mouse: number | null;
  condition?: string;
}

export interface DeviceEntry {
  key: string;
  source: Source;
  deviceId: string;
  userIds: string[];
  color: string;
  href: string;
  sessions: number;
  windows: number;
  firstSeen: string | null;
  lastSeen: string | null;
  ip: string | null;
  sessionNumbers?: number[];
}

export interface SessionEntry {
  key: string;
  source: Source;
  sessionId: string;
  userId: string;
  deviceId: string;
  color: string;
  href: string;
  start: string | null;
  minutes: number;
  windows: number;
  riskState: string | null;
  detail: string;
  live?: LiveSession;
}

/* Live members and recorded members in one list (live first). */
export function useMembers(): Member[] {
  const { people } = useLiveData();
  return useMemo(() => [
    ...people.map((p) => {
      const profile = profileOf(p.rows);
      return {
        key: `live-${p.userId}`,
        source: 'live' as const,
        userId: p.userId,
        deviceIds: p.deviceIds,
        color: p.color,
        href: `/users/live/${p.label}`,
        sessions: p.sessions.length,
        windows: p.windows,
        lastSeen: p.lastSeen || null,
        risk: p.latestRisk?.risk_state ?? null,
        typing: profile.typing_rate,
        mouse: profile.velocity,
      };
    }),
    ...ubData.subjects.map((s) => {
      const profile = ubProfiles.get(s.id) ?? {};
      return {
        key: `ub-${s.id}`,
        source: 'recorded' as const,
        userId: s.id,
        deviceIds: [...new Set(s.recordings.map((r) => r.device_id))],
        color: UB_COLOR,
        href: `/users/recorded/${s.id}`,
        sessions: s.recordings.length,
        windows: s.recordings.reduce((n, r) => n + r.keyboard_windows + r.mouse_windows, 0),
        lastSeen: null,
        risk: null,
        typing: profile.typing_rate ?? null,
        mouse: profile.velocity ?? null,
        condition: Object.keys(s.conditions)[0],
      };
    }),
  ], [people]);
}

export function useDeviceEntries(): DeviceEntry[] {
  const { devices, people } = useLiveData();
  return useMemo(() => [
    ...devices.map((d) => {
      const person = people.find((p) => d.owners.includes(p.userId));
      return {
        key: `live-${d.deviceId}`,
        source: 'live' as const,
        deviceId: d.deviceId,
        userIds: d.owners,
        color: person?.color ?? UB_COLOR,
        href: person ? `/users/live/${person.label}` : '/users',
        sessions: d.sessions,
        windows: d.windows,
        firstSeen: d.firstSeen,
        lastSeen: d.lastSeen,
        ip: d.ip,
      };
    }),
    ...ubDevices.map((d) => ({
      key: `ub-${d.deviceId}`,
      source: 'recorded' as const,
      deviceId: d.deviceId,
      userIds: [d.subject],
      color: UB_COLOR,
      href: `/users/recorded/${d.subject}`,
      sessions: d.recordings,
      windows: d.windows,
      firstSeen: null,
      lastSeen: null,
      ip: null,
      sessionNumbers: d.sessions,
    })),
  ], [devices, people]);
}

export function useSessionEntries(): SessionEntry[] {
  const { sessions } = useLiveData();
  return useMemo(() => [
    ...sessions.map((s) => ({
      key: `live-${s.sessionId}`,
      source: 'live' as const,
      sessionId: s.sessionId,
      userId: s.userId,
      deviceId: s.deviceId,
      color: s.color,
      href: `/sessions/${s.sessionId}`,
      start: s.start,
      minutes: Math.max(1, Math.round((new Date(s.end).getTime() - new Date(s.start).getTime()) / 60000)),
      windows: s.windows,
      riskState: s.riskState,
      detail: s.ip ? `IP ${s.ip}` : '',
      live: s,
    })),
    ...ubRecordings.map((r) => ({
      key: `ub-${r.session_id}`,
      source: 'recorded' as const,
      sessionId: r.session_id,
      userId: r.subject,
      deviceId: r.device_id,
      color: UB_COLOR,
      href: `/users/recorded/${r.subject}`,
      start: null,
      minutes: r.minutes,
      windows: r.keyboard_windows + r.mouse_windows,
      riskState: null,
      detail: `session ${r.session + 1}, task ${r.task}`,
    })),
  ], [sessions]);
}
