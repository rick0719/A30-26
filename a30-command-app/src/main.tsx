import { createRoot } from 'react-dom/client';
import { installMediaPipeLogFilter } from './lib/consoleNoiseFilter';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

installMediaPipeLogFilter();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

