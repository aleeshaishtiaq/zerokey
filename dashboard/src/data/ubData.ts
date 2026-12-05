import profiles from './ubProfiles.json';
import { FEATURES, median, type Profile } from '../lib/behaviour';

export type Stats = Record<string, number | null>;
export interface UbSessionProfile {
  session: number;
  keyboard_windows: number;
  mouse_windows: number;
  keyboard: Stats | null;
  mouse: Stats | null;
}
export interface UbRecording {
  session_id: string;
  session: number;
  task: number;
  condition: string;
  device_id: string;
  minutes: number;
  keyboard_windows: number;
  mouse_windows: number;
  typing: (number | null)[];
  mouse_speed: (number | null)[];
}
export interface UbSubject {
  id: string;
  conditions: Record<string, number>;
  sessions: UbSessionProfile[];
  recordings: UbRecording[];
}
export interface UbProfiles {
  window_seconds: number;
  population: { session: number; keyboard: Stats; mouse: Stats }[];
  subjects: UbSubject[];
}

export const ubData = profiles as unknown as UbProfiles;

export function ubSubject(id: string) {
  return ubData.subjects.find((s) => s.id === id);
}

export function conditionLabel(condition: string) {
  if (condition === 'rotation') return 'Keyboard rotation';
  if (condition === 'baseline') return 'Same keyboard';
  return condition;
}

export interface UbDevice {
  deviceId: string;
  subject: string;
  recordings: number;
  minutes: number;
  windows: number;
  sessions: number[];
}

export const ubDevices: UbDevice[] = ubData.subjects.flatMap((s) => {
  const map = new Map<string, UbDevice>();
  for (const r of s.recordings) {
    const d = map.get(r.device_id) ?? { deviceId: r.device_id, subject: s.id, recordings: 0, minutes: 0, windows: 0, sessions: [] };
    d.recordings += 1;
    d.minutes += r.minutes;
    d.windows += r.keyboard_windows + r.mouse_windows;
    if (!d.sessions.includes(r.session)) d.sessions.push(r.session);
    map.set(r.device_id, d);
  }
  return [...map.values()];
});

export const ubRecordings = ubData.subjects.flatMap((s) => s.recordings.map((r) => ({ ...r, subject: s.id })));

/* A subject's usual behaviour: the mean of the three session medians. */
export function ubProfileOf(s: UbSubject): Profile {
  const out: Profile = {};
  for (const f of FEATURES) {
    const values = s.sessions
      .map((x) => x[f.modality]?.[f.key])
      .filter((v): v is number => typeof v === 'number');
    out[f.key] = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }
  return out;
}

export const ubProfiles = new Map(ubData.subjects.map((s) => [s.id, ubProfileOf(s)]));

/* Median subject: the median over all 148 subject profiles. */
export const ubTypical: Profile = Object.fromEntries(FEATURES.map((f) => [
  f.key,
  median([...ubProfiles.values()].map((p) => p[f.key]).filter((v): v is number => v != null)),
]));

export function ubSummary(s: UbSubject) {
  const profile = ubProfiles.get(s.id) ?? {};
  return {
    id: s.id,
    devices: new Set(s.recordings.map((r) => r.device_id)).size,
    recordings: s.recordings.length,
    minutes: s.recordings.reduce((n, r) => n + r.minutes, 0),
    condition: Object.keys(s.conditions)[0] ?? 'baseline',
    typing: profile.typing_rate ?? null,
    dwell: profile.dwell_ms ?? null,
    mouse: profile.velocity ?? null,
  };
}
