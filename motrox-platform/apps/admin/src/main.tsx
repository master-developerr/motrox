import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { captureLinkIntent } from './lib/invite';
import { configError } from './lib/supabase';
import App from './App';

// Must run before Supabase reads (and clears) the invite or reset tokens in the URL hash.
captureLinkIntent();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {configError ? (
      <main className="grid min-h-screen place-items-center bg-carbon p-6 text-center text-white">
        <p role="alert">{configError}</p>
      </main>
    ) : (
      <App />
    )}
  </StrictMode>,
);
