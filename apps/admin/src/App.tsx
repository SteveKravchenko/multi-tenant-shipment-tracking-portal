import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireStaff } from './components/RequireStaff';
import { AccountPage } from './pages/AccountPage';
import { AccountsPage } from './pages/AccountsPage';
import { AlertsTab } from './pages/AlertsTab';
import { CodesTab } from './pages/CodesTab';
import { HistoryTab } from './pages/HistoryTab';
import { NewAccountPage } from './pages/NewAccountPage';
import { SettingsTab } from './pages/SettingsTab';
import { SignInPage } from './pages/SignInPage';
import { UsersTab } from './pages/UsersTab';

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route element={<RequireStaff />}>
        <Route index element={<AccountsPage />} />
        <Route path="accounts/new" element={<NewAccountPage />} />
        <Route path="accounts/:id" element={<AccountPage />}>
          <Route index element={<SettingsTab />} />
          <Route path="codes" element={<CodesTab />} />
          <Route path="users" element={<UsersTab />} />
          <Route path="alerts" element={<AlertsTab />} />
          <Route path="history" element={<HistoryTab />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
