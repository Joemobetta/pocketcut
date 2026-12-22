import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/oswald/600.css';
import '@fontsource/oswald/700.css';
import './styles.css';
import App from './App';
import { useStore } from './store';

// Development-only hook for browser tests. It is removed from production builds.
if (import.meta.env.DEV) (window as any).__pocketcut = useStore;

async function boot() {
  try {
    await Promise.all([
      document.fonts.load('700 48px Inter'),
      document.fonts.load('700 48px Oswald'),
      document.fonts.load('600 48px Oswald'),
    ]);
  } catch { /* fonts fall back to system fonts */ }
  // No StrictMode: it mounts effects twice in development, which creates two WebGL contexts on the preview canvas.
  createRoot(document.getElementById('root')!).render(<App />);
}

void boot();
