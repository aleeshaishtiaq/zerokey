import { useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Badge } from './Badge';
import { Avatar } from './Panel';
import { shortDeviceId, shortUserId } from '../../lib/ids';
import type { Source } from '../../lib/members';

export function SourceBadge({ source }: { source: Source }) {
  return source === 'live' ? <Badge variant="success">Live</Badge> : <Badge>Recorded</Badge>;
}

/* A user shown by user ID with the device ID(s) under it. */
export function Identity({ userId, deviceIds, color, size = 'sm' }: { userId: string; deviceIds: string[]; color: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Avatar name={userId} color={color} size={size} />
      <span className="min-w-0">
        <span className="block font-mono text-xs font-semibold text-gray-900" title={userId}>{shortUserId(userId)}</span>
        <span className="block font-mono text-[11px] text-gray-500" title={deviceIds.join('\n')}>
          {deviceIds.length ? `${shortDeviceId(deviceIds[0])}${deviceIds.length > 1 ? ` +${deviceIds.length - 1}` : ''}` : 'no device'}
        </span>
      </span>
    </span>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-64 rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm font-normal focus:border-brand-500 focus:outline-none" />
    </label>
  );
}

export function SourceSelect({ value, onChange }: { value: 'all' | Source; onChange: (v: 'all' | Source) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as 'all' | Source)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm" aria-label="Source">
      <option value="all">Live and recorded</option>
      <option value="live">Live only</option>
      <option value="recorded">Recorded only</option>
    </select>
  );
}

export function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3 text-sm text-gray-600">
      <span>Page {page + 1} of {pages} · {total.toLocaleString()} rows</span>
      <span className="flex gap-2">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Previous</button>
        <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Next</button>
      </span>
    </div>
  );
}

/* Search + source filter + paging over one combined list. */
export function useTable<T extends { source: Source }>(items: T[], text: (item: T) => string, size = 25) {
  const [query, setQueryState] = useState('');
  const [source, setSourceState] = useState<'all' | Source>('all');
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => (source === 'all' || i.source === source) && (!q || text(i).toLowerCase().includes(q)));
  }, [items, query, source]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pages - 1);
  const controls: ReactNode = (
    <div className="flex flex-wrap items-center gap-2">
      <SourceSelect value={source} onChange={(v) => { setSourceState(v); setPage(0); }} />
      <SearchBox value={query} onChange={(v) => { setQueryState(v); setPage(0); }} placeholder="Search user ID, device ID or session" />
    </div>
  );
  return {
    rows: filtered.slice(current * size, current * size + size),
    total: filtered.length,
    controls,
    pager: <Pager page={current} pages={pages} total={filtered.length} onPage={setPage} />,
  };
}
