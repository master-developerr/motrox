import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // shared env file at motrox-platform/.env.local (only VITE_* values reach the browser)
  envDir: '../..',
  server: { port: 5173 },
  build: { sourcemap: false },
  // the code version this build was made from (GitHub Actions provides GITHUB_SHA; Vercel provides VERCEL_GIT_COMMIT_SHA), shown on the System screen
  define: { __COMMIT__: JSON.stringify((process.env.GITHUB_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)) },
});
