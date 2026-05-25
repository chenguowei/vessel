import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LoginPage } from './pages/Login';
import { RegisterBootstrapPage } from './pages/RegisterBootstrap';
import { AppShell } from './components/AppShell';
import { HomePage } from './pages/Home';
import { SkillsPage } from './pages/Skills';
import { AgentsPage } from './pages/Agents';
import { AgentEditor } from './pages/AgentEditor';
import { AppsPage } from './pages/Apps';
import { AppEditor } from './pages/AppEditor';
import { SessionsPage } from './pages/Sessions';
import { ChatPage } from './pages/Chat';
import { useAuth } from './hooks/useAuth';
import './index.css';

const qc = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
});

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-8 text-stone-500">加载中...</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register-bootstrap" element={<RegisterBootstrapPage />} />
        <Route element={<Protected><AppShell /></Protected>}>
          <Route path="/" element={<HomePage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/agents/new" element={<AgentEditor />} />
          <Route path="/agents/:id" element={<AgentEditor />} />
          <Route path="/apps" element={<AppsPage />} />
          <Route path="/apps/new" element={<AppEditor />} />
          <Route path="/apps/:id" element={<AppEditor />} />
          <Route path="/sessions" element={<SessionsPage />} />
          <Route path="/sessions/:id" element={<ChatPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
