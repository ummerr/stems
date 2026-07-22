import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { IS_DEMO, installDemoApi } from './lib/demo';
import './styles.css';

// Must run before anything issues a request, so the shim owns every /api call.
if (IS_DEMO) installDemoApi();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
