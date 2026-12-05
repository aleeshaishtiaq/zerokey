import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Avatar, Panel, StatCard, pkDateTime, timeAgo } from '../components/ui/Panel';
import { RISK_LABEL, riskBadge, shortId } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';

const SERIOUS = ['HIGH', 'VERY_HIGH', 'CRITICAL'];
const ACTION_LABEL: Record<string, string> = {
  STEP_UP: 'Step-up asked',
  LOSS_OF_PRIVILEGES: 'Privileges removed',
  SOFT_BLOCK: 'Session ended',
  MONITOR: 'Monitor',
  CONTINUE: 'Continue',
};

export function AlertsPage() {
  const { riskEvents, people, displayName, loading } = useLiveData();
  const navigate = useNavigate();
  const [level, setLevel] = useState<string>('all');
  const alerts = useMemo(() => riskEvents.filter((e) => SERIOUS.includes(e.risk_state)), [riskEvents]);
  const visible = alerts.filter((e) => level === 'all' || e.risk_state === level);
  const byAdmin = alerts.filter((e) => (e.note ?? '').includes('administrator')).length;
  const day = alerts.filter((e) => Date.now() - new Date(e.created_at).getTime() < 86_400_000).length;

  return (
    <>
      <TopBar title="Alerts" />
      <div className="app-page space-y-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Alerts (last 500 decisions)" value={alerts.length} icon={<AlertTriangle className="h-4 w-4" />} tone={alerts.length ? 'warn' : 'good'} />
          <StatCard label="In the last 24 h" value={day} />
          <StatCard label="Sessions ended" value={alerts.filter((e) => e.risk_state === 'CRITICAL').length} tone="bad" />
          <StatCard label="Set by an administrator" value={byAdmin} />
        </div>
        <Panel
          title="High-risk decisions"
          subtitle="Every High, Very high and Critical decision from the risk engine. Open one to act on its session."
          action={
            <select value={level} onChange={(e) => setLevel(e.target.value)} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm">
              <option value="all">All levels</option>
              {SERIOUS.map((l) => <option key={l} value={l}>{RISK_LABEL[l]}</option>)}
            </select>
          }
          bodyClassName="overflow-x-auto"
        >
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr><th className="px-5 py-3">When</th><th className="px-3 py-3">User</th><th className="px-3 py-3">Risk</th><th className="px-3 py-3">Response</th><th className="px-3 py-3">Session</th><th className="px-5 py-3">Reason</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.map((e, i) => {
                const person = people.find((p) => p.userId === e.user_id);
                return (
                  <tr key={`${e.session_id}-${e.created_at}-${i}`} onClick={() => navigate(`/sessions/${e.session_id}`)} className="cursor-pointer hover:bg-gray-50">
                    <td className="whitespace-nowrap px-5 py-3 text-gray-600">{pkDateTime(e.created_at)}<p className="text-xs text-gray-400">{timeAgo(e.created_at)}</p></td>
                    <td className="px-3 py-3"><span className="inline-flex items-center gap-2"><Avatar name={displayName(e.user_id)} color={person?.color ?? '#64748b'} size="sm" />{displayName(e.user_id)}</span></td>
                    <td className="px-3 py-3"><Badge variant={riskBadge(e.risk_state)}>{RISK_LABEL[e.risk_state]}</Badge></td>
                    <td className="px-3 py-3 text-gray-700">{ACTION_LABEL[e.action] ?? e.action}</td>
                    <td className="px-3 py-3 font-mono text-xs text-gray-600">{shortId(e.session_id)}</td>
                    <td className="px-5 py-3 text-gray-600">{e.note ?? (e.confidence_genuine != null ? `confidence ${Math.round(e.confidence_genuine * 100)}%` : '')}</td>
                  </tr>
                );
              })}
              {!visible.length && <tr><td colSpan={6} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading alerts…' : 'No high-risk decision. Everything looks normal.'}</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
