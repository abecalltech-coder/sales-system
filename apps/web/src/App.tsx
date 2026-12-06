import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { LoginPage } from './pages/LoginPage';
import { TossCasesListPage } from './pages/toss-cases/TossCasesListPage';
import { TossEntryPage } from './pages/toss-cases/TossEntryPage';
import { ApoEntryPage } from './pages/appointments/ApoEntryPage';
import { AppointmentsListPage } from './pages/appointments/AppointmentsListPage';
import { CLCalendarPage } from './pages/CLCalendarPage';
import { ContractsListPage } from './pages/contracts/ContractsListPage';
import { DealsListPage } from './pages/deals/DealsListPage';
import { UsersAdminPage } from './pages/admin/UsersAdminPage';
import { OrganizationsAdminPage } from './pages/admin/OrganizationsAdminPage';
import { MastersAdminPage } from './pages/admin/MastersAdminPage';
import { SummarySheetsPage } from './pages/SummarySheetsPage';
import { StoryPage } from './pages/StoryPage';
import { DeptMetricsPage } from './pages/DeptMetricsPage';
import { PersonalStatsPage } from './pages/personal-stats/PersonalStatsPage';
import { AuditLogsPage } from './pages/admin/AuditLogsPage';
import { IntegrationsPage } from './pages/admin/IntegrationsPage';
import { TossFormAdminPage } from './pages/admin/TossFormAdminPage';
import { ChatPage } from './pages/chat/ChatPage';
import { ApplicationSheetsPage } from './pages/application/ApplicationSheetsPage';
import { TasksPage } from './pages/tasks/TasksPage';
import { MemosPage } from './pages/memos/MemosPage';
import { WorkRulesPage } from './pages/work-rules/WorkRulesPage';
import { ZoomPhoneSettingsPage } from './pages/zoom-phone/ZoomPhoneSettingsPage';
import { CloseReportPage } from './pages/close-reports/CloseReportPage';
import { CbCasesPage } from './pages/cb-cases/CbCasesPage';
import { TalkScriptsPage } from './pages/talk-scripts/TalkScriptsPage';
import { HomeRedirect, RequireAuth } from './components/RequireAuth';
import { RequireAdmin } from './components/RequireAdmin';

function protect(element: JSX.Element) {
  return <RequireAuth>{element}</RequireAuth>;
}

function protectAdmin(element: JSX.Element) {
  return (
    <RequireAuth>
      <RequireAdmin>{element}</RequireAdmin>
    </RequireAuth>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/toss/new" element={protect(<TossEntryPage />)} />
        <Route path="/appointments/new" element={protect(<ApoEntryPage />)} />
        <Route path="/toss-cases" element={protect(<TossCasesListPage />)} />
        <Route path="/appointments" element={protect(<AppointmentsListPage />)} />
        <Route path="/cl-calendar" element={protect(<CLCalendarPage />)} />
        <Route path="/contracts" element={protect(<ContractsListPage />)} />
        <Route path="/deals" element={protect(<DealsListPage />)} />
        <Route path="/dept-metrics" element={protect(<DeptMetricsPage />)} />
        <Route path="/story" element={protect(<StoryPage />)} />
        <Route path="/summary" element={protect(<SummarySheetsPage />)} />
        <Route path="/personal-stats" element={protect(<PersonalStatsPage />)} />
        <Route path="/chat" element={protect(<ChatPage />)} />
        <Route path="/application-sheets" element={protect(<ApplicationSheetsPage />)} />
        <Route path="/tasks" element={protect(<TasksPage />)} />
        <Route path="/memos" element={protect(<MemosPage />)} />
        <Route path="/work-rules" element={protect(<WorkRulesPage />)} />
        <Route path="/zoom-phone" element={protect(<ZoomPhoneSettingsPage />)} />
        <Route path="/close-reports" element={protect(<CloseReportPage />)} />
        <Route path="/cb-cases" element={protect(<CbCasesPage />)} />
        <Route path="/talk-scripts" element={protect(<TalkScriptsPage />)} />
        <Route path="/chat/:roomId" element={protect(<ChatPage />)} />
        <Route path="/admin/users" element={protectAdmin(<UsersAdminPage />)} />
        <Route path="/admin/organizations" element={protectAdmin(<OrganizationsAdminPage />)} />
        <Route path="/admin/masters" element={protectAdmin(<MastersAdminPage />)} />
        <Route path="/admin/toss-form" element={protectAdmin(<TossFormAdminPage />)} />
        <Route path="/admin/apo-form" element={protectAdmin(<TossFormAdminPage kind="APPOINTMENT" />)} />
        <Route path="/admin/audit-logs" element={protectAdmin(<AuditLogsPage />)} />
        <Route path="/admin/integrations" element={protectAdmin(<IntegrationsPage />)} />
        <Route path="/" element={<HomeRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}
