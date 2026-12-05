import { useNavigate } from 'react-router-dom';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Panel, StatCard, pkDateTime } from '../components/ui/Panel';
import { Identity, SourceBadge, useTable } from '../components/ui/Table';
import { RISK_LABEL, RestoreButton, isFrozen, riskBadge } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';
import { useSessionEntries } from '../lib/members';

const ACTIVE_MS = 5 * 60_000;

function length(minutes: number) {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function SessionsPage() {
  const navigate = useNavigate();
  const { loading } = useLiveData();
  const sessions = useSessionEntries();
  const now = Date.now();
  const live = sessions.filter((s) => s.source === 'live');
  const { rows, total, controls, pager } = useTable(sessions, (s) => `${s.userId} ${s.sessionId} ${s.deviceId} ${s.detail}`);

  return (
    <>
      <TopBar title="Sessions" />
      <div className="app-page space-y-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="All sessions" value={sessions.length.toLocaleString()} hint="live sessions and recordings" />
          <StatCard label="Live now" value={live.filter((s) => s.live && now - new Date(s.live.end).getTime() < ACTIVE_MS).length} tone="good" />
          <StatCard label="Frozen by the risk engine" value={live.filter((s) => isFrozen(s.riskState)).length} tone={live.some((s) => isFrozen(s.riskState)) ? 'bad' : 'good'} hint="can be unfrozen here" />
          <StatCard label="Recordings" value={(sessions.length - live.length).toLocaleString()} hint="3 sessions × 2 tasks per user" />
        </div>
        <Panel
          title="All sessions"
          subtitle="Live portal sessions (newest first) and recordings in one list. The risk engine freezes risky live sessions; you can only unfreeze them."
          action={controls}
          bodyClassName="overflow-x-auto"
        >
          <table className="w-full min-w-[1040px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr>
                <th className="px-5 py-3">User ID / device ID</th>
                <th className="px-3 py-3">Source</th>
                <th className="px-3 py-3">Session ID</th>
                <th className="px-3 py-3">Started</th>
                <th className="px-3 py-3 text-right">Length</th>
                <th className="px-3 py-3 text-right">Windows</th>
                <th className="px-3 py-3">Risk</th>
                <th className="px-5 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((s) => {
                const active = s.live && now - new Date(s.live.end).getTime() < ACTIVE_MS;
                return (
                  <tr key={s.key} onClick={() => navigate(s.href)} className="cursor-pointer hover:bg-gray-50">
                    <td className="px-5 py-2.5"><Identity userId={s.userId} deviceIds={s.deviceId ? [s.deviceId] : []} color={s.color} /></td>
                    <td className="px-3 py-2.5"><SourceBadge source={s.source} /></td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono text-xs text-gray-700" title={s.sessionId}>{s.sessionId.length > 12 ? `${s.sessionId.slice(0, 12)}…` : s.sessionId}</span>
                      <span className="block text-xs text-gray-500">{s.detail}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-gray-600">
                      {s.start ? pkDateTime(s.start) : 'Recorded'}
                      {active && <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />live</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{length(s.minutes)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{s.windows}</td>
                    <td className="px-3 py-2.5">
                      {s.source === 'recorded' ? <span className="text-xs text-gray-400">—</span>
                        : s.riskState ? <Badge variant={riskBadge(s.riskState)}>{RISK_LABEL[s.riskState] ?? s.riskState}</Badge>
                          : <span className="text-xs text-gray-400">Not scored</span>}
                    </td>
                    <td className="px-5 py-2.5" onClick={(e) => e.stopPropagation()}>
                      {s.source === 'live' ? <RestoreButton sessionId={s.sessionId} userId={s.userId} riskState={s.riskState} compact /> : <span className="text-xs text-gray-400">—</span>}
                    </td>
                  </tr>
                );
              })}
              {!total && <tr><td colSpan={8} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading sessions…' : 'No session matches.'}</td></tr>}
            </tbody>
          </table>
          {pager}
        </Panel>
      </div>
    </>
  );
}
