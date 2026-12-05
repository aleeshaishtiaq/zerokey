import { useNavigate } from 'react-router-dom';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Panel, StatCard, timeAgo } from '../components/ui/Panel';
import { Identity, SourceBadge, useTable } from '../components/ui/Table';
import { RISK_LABEL, riskBadge } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';
import { conditionLabel } from '../data/ubData';
import { useMembers } from '../lib/members';

export function UsersPage() {
  const navigate = useNavigate();
  const { loading } = useLiveData();
  const members = useMembers();
  const live = members.filter((m) => m.source === 'live');
  const { rows, total, controls, pager } = useTable(members, (m) => `${m.userId} ${m.deviceIds.join(' ')}`);
  const now = Date.now();

  return (
    <>
      <TopBar title="Users" />
      <div className="app-page">
        <div className="mx-auto max-w-[1440px] space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="All users" value={members.length} hint="live and recorded together" />
            <StatCard label="Live users" value={live.length} hint={`${live.filter((m) => m.lastSeen && now - new Date(m.lastSeen).getTime() < 300_000).length} active now`} tone="good" />
            <StatCard label="Recorded users" value={members.length - live.length} hint="recorded in three sessions" />
            <StatCard label="Devices" value={members.reduce((n, m) => n + m.deviceIds.length, 0)} hint="hashed device IDs" />
          </div>
          <Panel
            title="All users"
            subtitle="Every user by user ID and device ID: live portal users first, then recorded users. Open one for the full behaviour."
            action={controls}
            bodyClassName="overflow-x-auto"
          >
            <table className="w-full min-w-[980px] text-sm">
              <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
                <tr>
                  <th className="px-5 py-3">User ID / device ID</th>
                  <th className="px-3 py-3">Source</th>
                  <th className="px-3 py-3 text-right">Sessions</th>
                  <th className="px-3 py-3 text-right">Windows</th>
                  <th className="px-3 py-3 text-right">Typing speed</th>
                  <th className="px-3 py-3 text-right">Mouse speed</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-5 py-3">Last seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((m) => (
                  <tr key={m.key} className="cursor-pointer hover:bg-gray-50" onClick={() => navigate(m.href)}>
                    <td className="px-5 py-2.5"><Identity userId={m.userId} deviceIds={m.deviceIds} color={m.color} /></td>
                    <td className="px-3 py-2.5"><SourceBadge source={m.source} /></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{m.sessions}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{m.windows.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{m.typing != null ? `${Math.round(m.typing)} keys/min` : '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{m.mouse != null ? `${Math.round(m.mouse)} px/s` : '—'}</td>
                    <td className="px-3 py-2.5">
                      {m.source === 'live'
                        ? m.risk ? <Badge variant={riskBadge(m.risk)}>{RISK_LABEL[m.risk]}</Badge> : <Badge>Not scored</Badge>
                        : <span className="text-xs text-gray-500">{conditionLabel(m.condition ?? '')}</span>}
                    </td>
                    <td className="px-5 py-2.5 text-gray-600">{m.source === 'live' ? timeAgo(m.lastSeen, now) : 'Recorded'}</td>
                  </tr>
                ))}
                {!total && <tr><td colSpan={8} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading users…' : 'No user matches.'}</td></tr>}
              </tbody>
            </table>
            {pager}
          </Panel>
        </div>
      </div>
    </>
  );
}
