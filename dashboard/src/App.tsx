import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { LiveDataProvider } from './context/LiveDataContext';
import { AccountManagementPage } from './pages/AccountManagementPage';
import { AlertsPage } from './pages/AlertsPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { EmployeeReportPage } from './pages/EmployeeReportPage';
import { EmployeeDetailsPage } from './pages/EmployeeDetailsPage';
import { LiveRiskPage } from './pages/LiveRiskPage';
import { ReportsPage } from './pages/ReportsPage';
import { SessionInvestigationPage } from './pages/SessionInvestigationPage';
import { SessionsPage } from './pages/SessionsPage';
import { LogsPage } from './pages/LogsPage';
import { UserDetailPage } from './pages/UserDetailPage';
import { UsersPage } from './pages/UsersPage';
export default function App() {
  return (
    <LiveDataProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="users/:kind/:id" element={<UserDetailPage />} />
            <Route path="models" element={<Navigate to="/" replace />} />
            <Route path="employees" element={<Navigate to="/users" replace />} />
            <Route path="employees/:id" element={<EmployeeDetailsPage />} />
            <Route path="devices" element={<DevicesPage />} />
            <Route path="sessions" element={<SessionsPage />} />
            <Route path="logs" element={<LogsPage />} />
            <Route path="telemetry" element={<Navigate to="/logs" replace />} />
            <Route path="risk" element={<LiveRiskPage />} />
            <Route path="sessions/:id" element={<SessionInvestigationPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="reports/:employeeId" element={<EmployeeReportPage />} />
            <Route path="accounts" element={<AccountManagementPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </LiveDataProvider>
  );
}
