import { Link, useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { TopBar, BreadcrumbItem } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Avatar, Panel, StatCard, pkDateTime } from '../components/ui/Panel';
import { RISK_LABEL, riskBadge, shortId } from '../components/admin/AdminActions';
import { useLiveData } from '../context/LiveDataContext';
import { FEATURES, profileOf, showValue } from '../lib/behaviour';
import { ubTypical } from '../data/ubData';

const pct = (v: number) => `${Math.round(v * 100)}%`;

const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH', 'CRITICAL'];

export function EmployeeReportPage() {
  const { employeeId = '' } = useParams();
  const { people, riskEvents, sessions, devices, loading } = useLiveData();
  const person = people.find((p) => p.label === employeeId);
  if (!person) {
    return (
      <>
        <TopBar title="Security report" />
        <div className="app-page"><Panel><p className="text-sm text-gray-500">{loading ? 'Loading…' : 'This member was not found.'} <Link to="/reports" className="text-brand-600">All reports</Link></p></Panel></div>
      </>
    );
  }
  const events = riskEvents.filter((e) => e.user_id === person.userId);
  const decisions = events.filter((e) => e.confidence_genuine != null);
  const meanConfidence = decisions.length ? decisions.reduce((n, e) => n + (e.confidence_genuine ?? 0), 0) / decisions.length : null;
  const alerts = events.filter((e) => ['HIGH', 'VERY_HIGH', 'CRITICAL'].includes(e.risk_state));
  const own = sessions.filter((s) => s.userId === person.userId);
  const ownDevices = devices.filter((d) => d.owners.includes(person.userId));
  const profile = profileOf(person.rows);
  const frozenNow = sessions.filter((s) => s.userId === person.userId && ['HIGH', 'VERY_HIGH', 'CRITICAL'].includes(s.riskState ?? '')).length;

  return (
    <>
      <TopBar title={`${person.name} — security report`} breadcrumb={<><BreadcrumbItem label="Security Reports" href="/reports" /><BreadcrumbItem label={person.name} /></>} />
      <div className="app-page space-y-5">
        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Avatar name={person.name} color={person.color} size="lg" />
              <div>
                <p className="text-lg font-semibold text-gray-900"><span className="font-mono">{person.userId}</span></p>
                <p className="text-sm text-gray-500">Report made {pkDateTime(new Date().toISOString())} · data since {pkDateTime(person.firstSeen)}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {frozenNow ? <Badge variant="danger">{frozenNow} frozen session{frozenNow > 1 ? 's' : ''}</Badge> : <Badge variant="success">No frozen session</Badge>}
              <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print or save PDF</Button>
            </div>
          </div>
        </Panel>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Sessions" value={own.length} hint={`${person.activeDays} active days`} />
          <StatCard label="Telemetry windows" value={person.windows.toLocaleString()} />
          <StatCard label="Average confidence" value={meanConfidence != null ? pct(meanConfidence) : '—'} hint="that it was really this member" />
          <StatCard label="Alerts" value={alerts.length} tone={alerts.length ? 'warn' : 'good'} />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Risk decisions by level">
            <ul className="space-y-2 text-sm">
              {LEVELS.map((level) => {
                const n = events.filter((e) => e.risk_state === level).length;
                return (
                  <li key={level} className="flex items-center gap-3">
                    <Badge variant={riskBadge(level)} className="w-24 justify-center">{RISK_LABEL[level]}</Badge>
                    <div className="h-2 flex-1 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-brand-500" style={{ width: `${events.length ? (n / events.length) * 100 : 0}%` }} /></div>
                    <span className="w-10 text-right tabular-nums">{n}</span>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel title="Behaviour summary" subtitle="Usual values for this member, with the typical recorded user for reference">
            <dl className="grid grid-cols-2 gap-4 text-sm">
              {FEATURES.filter((f) => ['typing_rate', 'dwell_ms', 'flight_ms', 'velocity', 'straightness', 'click_share'].includes(f.key)).map((f) => (
                <div key={f.key}>
                  <dt className="text-xs text-gray-500">{f.label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{showValue(profile[f.key], f)}</dd>
                  <dd className="text-xs text-gray-400">UB typical {showValue(ubTypical[f.key], f)}</dd>
                </div>
              ))}
              <div><dt className="text-xs text-gray-500">Devices used</dt><dd className="text-lg font-semibold">{ownDevices.length}</dd></div>
              <div><dt className="text-xs text-gray-500">Frozen sessions now</dt><dd className="text-lg font-semibold">{frozenNow}</dd></div>
            </dl>
          </Panel>
        </div>
        <Panel title="Alerts and administrator actions" bodyClassName="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500"><tr><th className="px-5 py-3">When</th><th className="px-3 py-3">Risk</th><th className="px-3 py-3">Session</th><th className="px-5 py-3">Note</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {alerts.map((e, i) => (
                <tr key={`${e.created_at}-${i}`}>
                  <td className="px-5 py-2.5 text-gray-600">{pkDateTime(e.created_at)}</td>
                  <td className="px-3 py-2.5"><Badge variant={riskBadge(e.risk_state)}>{RISK_LABEL[e.risk_state]}</Badge></td>
                  <td className="px-3 py-2.5"><Link to={`/sessions/${e.session_id}`} className="font-mono text-xs text-brand-600">{shortId(e.session_id)}</Link></td>
                  <td className="px-5 py-2.5 text-gray-600">{e.note ?? (e.confidence_genuine != null ? `confidence ${pct(e.confidence_genuine)}` : '')}</td>
                </tr>
              ))}
              {!alerts.length && <tr><td colSpan={4} className="px-5 py-6 text-center text-gray-500">No alert for this member.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
