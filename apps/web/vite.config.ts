/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Must match the API's default PORT (apps/api/src/server.ts: 3000). Override with VITE_API_TARGET.
const apiTarget = process.env['VITE_API_TARGET'] ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/service-worker',
      filename: 'sw.ts',
      // Non-blocking "Reload to update" banner is shown by the app; never auto-reload mid-journey.
      registerType: 'prompt',
      // Single registration path: VersionUpdateBanner calls useRegisterSW. Do not inject a script
      // (a strict CSP forbids inline scripts, and a second registration would be a bug).
      injectRegister: false,
      manifest: false, // using public/manifest.webmanifest
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      injectManifest: {
        // App shell, hashed JS/CSS, fonts and illustrations. No third-party map tiles.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff,woff2}'],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
