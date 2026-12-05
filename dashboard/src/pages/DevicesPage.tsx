import { useNavigate } from 'react-router-dom';
import { Laptop } from 'lucide-react';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Panel, StatCard, pkDateTime, timeAgo } from '../components/ui/Panel';
import { SourceBadge, useTable } from '../components/ui/Table';
import { useLiveData } from '../context/LiveDataContext';
import { shortUserId } from '../lib/ids';
import { useDeviceEntries } from '../lib/members';

export function DevicesPage() {
  const navigate = useNavigate();
  const { loading } = useLiveData();
  const devices = useDeviceEntries();
  const now = Date.now();
  const live = devices.filter((d) => d.source === 'live');
  const { rows, total, controls, pager } = useTable(devices, (d) => `${d.deviceId} ${d.userIds.join(' ')}`);

  return (
    <>
      <TopBar title="Devices" />
      <div className="app-page space-y-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="All devices" value={devices.length} icon={<Laptop className="h-4 w-4" />} hint="live browsers and recorded keyboards" />
          <StatCard label="Live browsers" value={live.length} hint={`${live.filter((d) => d.lastSeen && now - new Date(d.lastSeen).getTime() < 86_400_000).length} active in 24 h`} tone="good" />
          <StatCard label="Shared by two or more users" value={devices.filter((d) => d.userIds.length > 1).length} tone={devices.some((d) => d.userIds.length > 1) ? 'warn' : 'default'} />
          <StatCard label="Recorded keyboards" value={devices.length - live.length} />
        </div>
        <Panel title="All devices" subtitle="Each device by its hashed device ID, with the user ID that used it. Live browsers first, then recorded keyboards." action={controls} bodyClassName="overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr>
                <th className="px-5 py-3">Device ID</th>
                <th className="px-3 py-3">User ID</th>
                <th className="px-3 py-3">Source</th>
                <th className="px-3 py-3 text-right">Sessions</th>
                <th className="px-3 py-3 text-right">Windows</th>
                <th className="px-3 py-3">First seen</th>
                <th className="px-3 py-3">Last seen</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((d) => (
                <tr key={d.key} className="cursor-pointer hover:bg-gray-50" onClick={() => navigate(d.href)}>
                  <td className="px-5 py-2.5">
                    <p className="font-mono text-xs text-gray-900" title={d.deviceId}>{d.deviceId.slice(0, 20)}…</p>
                    {d.ip && <p className="text-xs text-gray-500">IP {d.ip}</p>}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs text-gray-800">{d.userIds.map((u) => <span key={u} className="block" title={u}>{shortUserId(u)}</span>)}</td>
                  <td className="px-3 py-2.5"><SourceBadge source={d.source} /></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{d.sessions}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{d.windows.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-gray-600">{d.source === 'live' ? pkDateTime(d.firstSeen) : `Session ${(d.sessionNumbers ?? []).map((s) => s + 1).join(', ')}`}</td>
                  <td className="px-3 py-2.5 text-gray-600">{d.source === 'live' ? timeAgo(d.lastSeen, now) : 'Recorded'}</td>
                  <td className="px-5 py-2.5">{d.userIds.length > 1 ? <Badge variant="warning">Shared</Badge> : <Badge variant="success">One user</Badge>}</td>
                </tr>
              ))}
              {!total && <tr><td colSpan={8} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading devices…' : 'No device matches.'}</td></tr>}
            </tbody>
          </table>
          {pager}
        </Panel>
      </div>
    </>
  );
}
