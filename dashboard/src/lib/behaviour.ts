import type { TelemetryRow } from '../context/LiveDataContext';

/* Readable behaviour features, shared by live and recorded users. */
export interface Feature {
  key: string;
  field: string;
  fallback?: string; // used when the main field is missing in a window
  modality: 'keyboard' | 'mouse';
  label: string;
  unit: string;
  digits?: number;
  percent?: boolean;
  higher: string; // what a higher value means, in plain words
}

export const FEATURES: Feature[] = [
  { key: 'typing_rate', field: 'typing_rate_keystrokes_per_minute', modality: 'keyboard', label: 'Typing speed', unit: 'keys/min', higher: 'types faster' },
  { key: 'dwell_ms', field: 'dwell_time_ms_median', fallback: 'dwell_time_ms_mean', modality: 'keyboard', label: 'Key hold time', unit: 'ms', higher: 'holds keys longer' },
  { key: 'flight_ms', field: 'pp_latency_ms_median', fallback: 'pp_latency_ms_mean', modality: 'keyboard', label: 'Time between keys', unit: 'ms', higher: 'pauses longer between keys' },
  { key: 'backspace', field: 'backspace_rate', modality: 'keyboard', label: 'Backspace use', unit: '', percent: true, higher: 'corrects more' },
  { key: 'pauses', field: 'pause_count', modality: 'keyboard', label: 'Pauses per window', unit: '', digits: 1, higher: 'stops more often' },
  { key: 'rollover', field: 'rollover_ratio', modality: 'keyboard', label: 'Overlapping keys', unit: '', percent: true, higher: 'presses the next key earlier' },
  { key: 'velocity', field: 'average_velocity_px_per_second', modality: 'mouse', label: 'Mouse speed', unit: 'px/s', higher: 'moves the mouse faster' },
  { key: 'speed_p90', field: 'speed_px_per_second_p90', modality: 'mouse', label: 'Fast movements (90th pct)', unit: 'px/s', higher: 'makes quicker flicks' },
  { key: 'straightness', field: 'straightness_ratio', modality: 'mouse', label: 'Path straightness', unit: '', percent: true, higher: 'moves in straighter lines' },
  { key: 'strokes', field: 'stroke_count', modality: 'mouse', label: 'Strokes per window', unit: '', digits: 1, higher: 'makes more movements' },
  { key: 'click_share', field: 'click_stroke_share', modality: 'mouse', label: 'Strokes ending in a click', unit: '', percent: true, higher: 'clicks more' },
  { key: 'direction_changes', field: 'direction_changes_per_second', modality: 'mouse', label: 'Direction changes', unit: '/s', digits: 1, higher: 'changes direction more' },
];

export type Profile = Record<string, number | null>;

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function showValue(value: number | null | undefined, feature: Feature) {
  if (value == null) return '—';
  if (feature.percent) return `${(value * 100).toFixed(1)}%`;
  return `${value.toFixed(feature.digits ?? 0)}${feature.unit ? ` ${feature.unit}` : ''}`;
}

const typed = (row: TelemetryRow) => (row.keyboard_features.typing_rate_keystrokes_per_minute ?? 0) > 0;
const moved = (row: TelemetryRow) => (row.mouse_features.average_velocity_px_per_second ?? 0) > 0;

/* Median of every feature over windows where that input was used. */
export function profileOf(rows: TelemetryRow[]): Profile {
  const kb = rows.filter(typed);
  const ms = rows.filter(moved);
  const out: Profile = {};
  for (const f of FEATURES) {
    const source = f.modality === 'keyboard' ? kb : ms;
    const values = source
      .map((r) => {
        const features = f.modality === 'keyboard' ? r.keyboard_features : r.mouse_features;
        return features[f.field] ?? (f.fallback ? features[f.fallback] : null);
      })
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    out[f.key] = median(values);
  }
  return out;
}

/* Relative change of b against a (0.2 = 20%). */
export function change(a: number | null | undefined, b: number | null | undefined) {
  if (a == null || b == null || a === 0) return null;
  return (b - a) / Math.abs(a);
}

/* Average absolute change over all features: how different b is from a. */
export function difference(a: Profile, b: Profile, modality?: 'keyboard' | 'mouse') {
  const changes = FEATURES.filter((f) => !modality || f.modality === modality)
    .map((f) => change(a[f.key], b[f.key]))
    .filter((v): v is number => v != null && Number.isFinite(v))
    .map(Math.abs);
  return changes.length ? changes.reduce((x, y) => x + y, 0) / changes.length : null;
}

export function pkHour(iso: string) {
  return Number(new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', hour12: false })) % 24;
}

export function pkDayKey(iso: string) {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
}

/* Median typing and mouse speed per Pakistan day. */
export function dailySpeeds(rows: TelemetryRow[]) {
  const days = new Map<string, TelemetryRow[]>();
  for (const row of rows) {
    const key = pkDayKey(row.timestamp);
    const list = days.get(key) ?? [];
    list.push(row);
    days.set(key, list);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({
    day,
    typing: median(list.filter(typed).map((r) => r.keyboard_features.typing_rate_keystrokes_per_minute as number)),
    mouse: median(list.filter(moved).map((r) => r.mouse_features.average_velocity_px_per_second as number)),
    windows: list.length,
  }));
}

export function shortDay(day: string) {
  return new Date(`${day}T12:00:00+05:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/* Share of the population with a lower value (0..1). */
export function percentile(value: number | null | undefined, population: (number | null)[]) {
  const values = population.filter((v): v is number => v != null);
  if (value == null || !values.length) return null;
  return values.filter((v) => v < value).length / values.length;
}
