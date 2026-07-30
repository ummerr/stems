import { useCallback, useState } from 'react';
import { DemoBanner } from '../components/DemoBanner';
import { DependencyBanner } from '../components/DependencyBanner';
import { DemoShowcase } from '../features/demo/DemoShowcase';
import { NewSplit } from '../features/import/NewSplit';
import { MixerView } from '../features/mixer/MixerView';
import { ProjectsView } from '../features/projects/ProjectsView';
import { SettingsView } from '../features/settings/SettingsView';
import { useHealth } from '../hooks/useHealth';
import { useSettings } from '../hooks/useSettings';
import { IS_DEMO } from '../lib/demo';

type Tab = 'new' | 'projects' | 'settings';
type Route = { view: Tab } | { view: 'mixer'; projectId: string };

const TABS: { id: Tab; label: string }[] = [
  { id: 'new', label: 'New Split' },
  { id: 'projects', label: 'Projects' },
  { id: 'settings', label: 'Settings' },
];

export function App() {
  const [route, setRoute] = useState<Route>({ view: 'new' });
  const { health } = useHealth();
  const settings = useSettings();

  const openProject = useCallback(
    (projectId: string) => setRoute({ view: 'mixer', projectId }),
    [],
  );
  const goTab = useCallback((view: Tab) => setRoute({ view }), []);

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
              className={route.view === t.id ? 'active' : ''}
              onClick={() => goTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="main">
        <DemoBanner />
        {/* In the demo, ready=false by design — the showcase below is the
            affordance, and "brew install ffmpeg" advice would just be noise. */}
        {route.view !== 'mixer' && !IS_DEMO && <DependencyBanner health={health} />}
        {route.view === 'new' && (
          <>
            {IS_DEMO && <DemoShowcase onOpenProject={openProject} />}
            <NewSplit
              health={health}
              defaultMode={settings?.defaultSeparationMode}
              onOpenProject={openProject}
            />
          </>
        )}
        {route.view === 'projects' && <ProjectsView onOpenProject={openProject} />}
        {route.view === 'settings' && <SettingsView health={health} />}
        {route.view === 'mixer' && (
          <MixerView
            projectId={route.projectId}
            defaultFormat={settings?.defaultExportFormat}
            onBack={() => goTab('projects')}
          />
        )}
      </main>
    </div>
  );
}
