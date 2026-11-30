import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // shared env file at motrox-platform/.env.local (only VITE_* values reach the browser)
  envDir: '../..',
  server: { port: 5173 },
  build: { sourcemap: false },
  // the code version this build was made from (Vercel provides it), shown on the System screen
  define: { __COMMIT__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)) },
});
