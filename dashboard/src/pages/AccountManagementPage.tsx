import { useNavigate } from 'react-router-dom';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Panel, StatCard, pkDateTime, timeAgo } from '../components/ui/Panel';
import { Identity } from '../components/ui/Table';
import { FROZEN_LABEL, RISK_LABEL, RestoreButton, isFrozen, riskBadge, shortId } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';

export function AccountManagementPage() {
  const navigate = useNavigate();
  const { sessions, riskEvents, displayName, loading } = useLiveData();
  const frozen = sessions.filter((s) => isFrozen(s.riskState));
  const restores = riskEvents.filter((e) => (e.note ?? '').includes('restored by an administrator'));
  const freezes = riskEvents.filter((e) => ['STEP_UP', 'LOSS_OF_PRIVILEGES', 'SOFT_BLOCK'].includes(e.action) && !(e.note ?? '').includes('administrator'));

  return (
    <>
      <TopBar title="Frozen Sessions" />
      <div className="app-page space-y-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Frozen now" value={frozen.length} tone={frozen.length ? 'bad' : 'good'} />
          <StatCard label="Step-up asked" value={frozen.filter((s) => s.riskState === 'HIGH').length} />
          <StatCard label="Privileges removed or ended" value={frozen.filter((s) => s.riskState !== 'HIGH').length} />
          <StatCard label="Unfrozen by an admin" value={restores.length} hint="in the latest 500 decisions" />
        </div>

        <Panel title="Frozen sessions" subtitle="The risk engine freezes a session when the behaviour does not match the user. Check it, then unfreeze it if it was really the user." bodyClassName="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
              <tr><th className="px-5 py-3">User ID / device ID</th><th className="px-3 py-3">Session ID</th><th className="px-3 py-3">Frozen as</th><th className="px-3 py-3">Since</th><th className="px-5 py-3">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {frozen.map((s) => (
                <tr key={s.sessionId} className="cursor-pointer hover:bg-gray-50" onClick={() => navigate(`/sessions/${s.sessionId}`)}>
                  <td className="px-5 py-2.5"><Identity userId={s.userId} deviceIds={s.deviceId ? [s.deviceId] : []} color={s.color} /></td>
                  <td className="px-3 py-2.5 font-mono text-xs">{shortId(s.sessionId, 12)}</td>
                  <td className="px-3 py-2.5"><Badge variant={riskBadge(s.riskState)}>{FROZEN_LABEL[s.riskState ?? '']}</Badge></td>
                  <td className="px-3 py-2.5 text-gray-600">{timeAgo(s.riskUpdated)}</td>
                  <td className="px-5 py-2.5" onClick={(e) => e.stopPropagation()}><RestoreButton sessionId={s.sessionId} userId={s.userId} riskState={s.riskState} compact /></td>
                </tr>
              ))}
              {!frozen.length && <tr><td colSpan={5} className="px-5 py-10 text-center text-gray-500">{loading ? 'Loading…' : 'No session is frozen.'}</td></tr>}
            </tbody>
          </table>
        </Panel>

        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Frozen by the risk engine" subtitle="Latest freezes" bodyClassName="divide-y divide-gray-100">
            {freezes.slice(0, 20).map((e, i) => (
              <div key={`${e.created_at}-${i}`} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-mono text-xs font-semibold text-gray-900">{displayName(e.user_id)} <span className="font-normal text-gray-500">· {shortId(e.session_id)}</span></p>
                  <p className="text-xs text-gray-500">{pkDateTime(e.created_at)}{e.note ? ` · ${e.note}` : ''}</p>
                </div>
                <Badge variant={riskBadge(e.risk_state)}>{RISK_LABEL[e.risk_state]}</Badge>
              </div>
            ))}
            {!freezes.length && <p className="px-5 py-6 text-sm text-gray-500">The risk engine has not frozen any session.</p>}
          </Panel>
          <Panel title="Unfrozen by an administrator" bodyClassName="divide-y divide-gray-100">
            {restores.slice(0, 20).map((e, i) => (
              <div key={`${e.created_at}-${i}`} className="px-5 py-3 text-sm">
                <p className="font-mono text-xs font-semibold text-gray-900">{displayName(e.user_id)} <span className="font-normal text-gray-500">· {shortId(e.session_id)}</span></p>
                <p className="text-xs text-gray-500">{pkDateTime(e.created_at)} · {(e.note ?? '').replace('session restored by an administrator', 'unfrozen').replace(/^unfrozen: /, 'reason: ')}</p>
              </div>
            ))}
            {!restores.length && <p className="px-5 py-6 text-sm text-gray-500">No session has been unfrozen yet.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
