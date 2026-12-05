import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { TopBar } from '../components/layout/TopBar';
import { Badge } from '../components/ui/Badge';
import { Avatar, Panel, timeAgo } from '../components/ui/Panel';
import { useLiveData } from '../context/LiveDataContext';

export function ReportsPage() {
  const { people, riskEvents, loading } = useLiveData();
  return (
    <>
      <TopBar title="Security Reports" />
      <div className="app-page space-y-5">
        <Panel title="Member reports" subtitle="A printable security report for each team member, built from live telemetry, risk decisions and the trained models." bodyClassName="divide-y divide-gray-100">
          {people.map((p) => {
            const events = riskEvents.filter((e) => e.user_id === p.userId);
            const alerts = events.filter((e) => ['HIGH', 'VERY_HIGH', 'CRITICAL'].includes(e.risk_state)).length;
            return (
              <Link key={p.userId} to={`/reports/${p.label}`} className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-gray-50">
                <span className="flex items-center gap-3">
                  <Avatar name={p.name} color={p.color} />
                  <span>
                    <span className="block font-medium text-gray-900">{p.name} — security report</span>
                    <span className="block text-xs text-gray-500">{p.sessions.length} sessions · {events.length} risk decisions · last active {timeAgo(p.lastSeen)}</span>
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  {alerts ? <Badge variant="warning">{alerts} alerts</Badge> : <Badge variant="success">No alerts</Badge>}
                  <FileText className="h-4 w-4 text-gray-400" />
                </span>
              </Link>
            );
          })}
          {!people.length && <p className="px-5 py-6 text-sm text-gray-500">{loading ? 'Loading…' : 'No team member has sent telemetry yet.'}</p>}
        </Panel>
      </div>
    </>
  );
}
