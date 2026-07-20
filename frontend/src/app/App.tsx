import { useCallback, useState } from 'react';
import { DependencyBanner } from '../components/DependencyBanner';
import { NewSplit } from '../features/import/NewSplit';
import { ProjectsView } from '../features/projects/ProjectsView';
import { SettingsView } from '../features/settings/SettingsView';
import { useHealth } from '../hooks/useHealth';

type View = 'new' | 'projects' | 'settings';

const TABS: { id: View; label: string }[] = [
  { id: 'new', label: 'New Split' },
  { id: 'projects', label: 'Projects' },
  { id: 'settings', label: 'Settings' },
];

export function App() {
  const [view, setView] = useState<View>('new');
  const { health } = useHealth();

  // Phase 3 opens the mixer here; for now, completed jobs route to Projects.
  const openProject = useCallback((_projectId: string) => setView('projects'), []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          Stems<span className="dot">.</span>
        </div>
        <nav className="nav">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={view === t.id ? 'active' : ''}
              onClick={() => setView(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="main">
        <DependencyBanner health={health} />
        {view === 'new' && <NewSplit health={health} onOpenProject={openProject} />}
        {view === 'projects' && <ProjectsView />}
        {view === 'settings' && <SettingsView health={health} />}
      </main>
    </div>
  );
}
