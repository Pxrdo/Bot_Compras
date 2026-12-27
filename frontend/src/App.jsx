import { useState } from 'react';
import api from './api';
import useBotEngine from './services/useBotEngine';
import Sidebar from './components/Sidebar';
import LoginModule from './modules/LoginModule';
import HomeModule from './modules/HomeModule';
import TasksModule from './modules/TasksModule';
import ProfilesModule from './modules/ProfilesModule';
import CardsModule from './modules/CardsModule';
import HistoryModule from './modules/HistoryModule';
import SettingsModule from './modules/SettingsModule';

export default function App() {
  const [session, setSession] = useState(null);
  const [activeTab, setActiveTab] = useState('home');
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(false);

  const isAuthenticated = Boolean(session?.token);
  const engine = useBotEngine({ enabled: isAuthenticated });

  const handleLogout = async () => {
    try {
      await engine.actions.stopAllTasks();
    } catch {
      // Continuar cierre de sesión aunque no haya tareas activas
    }
    if (session?.token) {
      await api.auth.logout(session.token).catch(() => {});
    }
    setSession(null);
    setActiveTab('home');
  };

  if (!isAuthenticated) {
    return <LoginModule onLogin={(authSession) => setSession(authSession)} />;
  }

  return (
    <div className={`frame-app-shell ${isSidebarExpanded ? 'expanded' : 'collapsed'}`}>
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        isExpanded={isSidebarExpanded}
        setIsExpanded={setIsSidebarExpanded}
      />

      <main className="frame-main-area">
        <div style={{ maxWidth: '1180px', margin: '0 auto' }}>
          {engine.error && (
            <p role="alert" className="ui-banner">
              {engine.error}
            </p>
          )}

          {activeTab === 'home' && (
            <HomeModule
              tasks={engine.tasks}
              profiles={engine.profiles}
              cards={engine.cards}
              proxies={engine.proxies}
              settings={engine.settings}
              engineMetrics={engine.engineMetrics}
              notifications={engine.notifications}
              actions={engine.actions}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksModule
              tasks={engine.tasks}
              profiles={engine.profiles}
              settings={engine.settings}
              engineMetrics={engine.engineMetrics}
              actions={engine.actions}
            />
          )}

          {activeTab === 'profiles' && (
            <ProfilesModule
              profiles={engine.profiles}
              cards={engine.cards}
              proxies={engine.proxies}
              actions={engine.actions}
            />
          )}

          {activeTab === 'cards' && <CardsModule cards={engine.cards} actions={engine.actions} />}

          {activeTab === 'history' && (
            <HistoryModule
              orders={engine.orders}
              orderSummary={engine.orderSummary}
              history={engine.history}
              logs={engine.logs}
              actions={engine.actions}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsModule
              settings={engine.settings}
              currentUser={session.user}
              actions={engine.actions}
            />
          )}
        </div>
      </main>
    </div>
  );
}