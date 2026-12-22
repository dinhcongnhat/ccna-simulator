import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import './styles/academy.css';
import './styles/workspace.css';
import './styles/account.css';
import './styles/studio.css';
import './styles/explorer.css';
import './styles/hardware.css';
import './styles/config.css';
import './styles/rack.css';
import './styles/canvas.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<div role="status" className="route-progress"><progress /></div>}>
      <App />
    </Suspense>
  </StrictMode>,
);
