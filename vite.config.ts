import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { aiRelayPlugin } from './server/vite-ai-2026.10.24';
import { APP_VERSION } from './src/version-v0.9.0-2026.10.27';
export default defineConfig({
  plugins: [react(), aiRelayPlugin()],
  base: './',
  define: {
    'import.meta.env.APP_VERSION': JSON.stringify(APP_VERSION),
  },
  build: {
    rollupOptions: {
      input: { main: 'index.html', worksheet: 'worksheet-v0.2.0-2026.10.19.html' },
    },
  },
});
