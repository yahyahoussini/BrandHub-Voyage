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
