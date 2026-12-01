import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Renderer-only preview for browsers; desktop-only folder APIs remain in Electron.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['.e2b.app'],
  },
});
