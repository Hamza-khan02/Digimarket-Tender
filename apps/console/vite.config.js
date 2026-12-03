import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API is proxied under the same origin, so the SameSite=Strict auth cookies just work.
const API_TARGET = process.env.PRISM_API_URL ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: false, ws: false },
      '/healthz': API_TARGET,
    },
  },
  preview: { port: 5173, proxy: { '/api': API_TARGET } },
  build: { sourcemap: false, chunkSizeWarningLimit: 1200, target: 'es2022' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    css: false,
    include: ['src/**/*.test.{js,jsx}'],
  },
});
