import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider } from './context/AuthContext';
import { UiModeProvider } from './context/UiModeContext';
import { GatewayRequestsPage } from './pages/app/GatewayRequestsPage';
import { OverviewPage } from './pages/app/OverviewPage';
import { PlaygroundPage } from './pages/app/PlaygroundPage';
import { ProjectDetailPage } from './pages/app/ProjectDetailPage';
import { ProjectsPage } from './pages/app/ProjectsPage';
import { SettingsPage } from './pages/app/SettingsPage';
import { UsagePage } from './pages/app/UsagePage';
import { ChatPage } from './pages/app/ChatPage';
import { DocsPage } from './pages/public/DocsPage';
import { LandingPage } from './pages/public/LandingPage';
import { LoginPage } from './pages/public/LoginPage';
import { PublicDashboardPage } from './pages/public/PublicDashboardPage';
import { StatusPage } from './pages/public/StatusPage';

export function App() {
  return (
    <AuthProvider>
      <UiModeProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<LandingPage />} />
              <Route path="/explore" element={<PublicDashboardPage />} />
              <Route path="/docs" element={<DocsPage />} />
              <Route path="/status" element={<StatusPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/overview" element={<OverviewPage />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/playground" element={<PlaygroundPage />} />
              <Route path="/requests" element={<GatewayRequestsPage />} />
              <Route path="/usage" element={<UsagePage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </UiModeProvider>
    </AuthProvider>
  );
}
