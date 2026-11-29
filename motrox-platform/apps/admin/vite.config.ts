import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // shared env file at motrox-platform/.env.local (only VITE_* values reach the browser)
  envDir: '../..',
  server: { port: 5173 },
  build: { sourcemap: false },
});
