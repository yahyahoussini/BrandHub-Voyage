import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/alexandria';
import '@voyage/ui/styles/index.css';
import './styles/app.css';
import { App } from './App';
import { applyLangToDocument, startingLang } from './core/i18n';

// Before the first paint: the page must not flash left-to-right for someone who works in Arabic.
applyLangToDocument(startingLang());

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Installable, and the build's files are kept so that every page opens without the connection, the ones never opened
// before included. Data is never cached (public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => registration.active?.postMessage({ type: 'store-build' }))
      .catch((error: unknown) => {
        console.warn('[sw] registration failed', error);
      });
  });
}
