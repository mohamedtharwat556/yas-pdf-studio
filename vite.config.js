import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';

function readShortSecret() {
  try {
    return fs.readFileSync(new URL('./license-short-secret.txt', import.meta.url), 'utf8').trim();
  } catch {
    return '';
  }
}

// The PDF.js worker is emitted as an .mjs asset and the base-14 font programs are copied into
// public/pdfjs: both must be precached, otherwise a board with no network gets a shell but blank pages.
// The OCR assets in public/ocr are precached for the same reason — the traineddata is gzip, so `.gz`
// has to be listed too, otherwise the first scan on a disconnected board fails on a language model.
const shellAssets = '**/*.{js,mjs,css,html,svg,png,ico,webmanifest,pfb,ttf,gz}';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/icon.svg'],
      manifest: {
        id: '/',
        name: 'YAS PDF Studio',
        short_name: 'YAS PDF',
        description:
          'Offline-first interactive PDF teaching studio for smart boards, interactive displays, tablets and Windows computers.',
        lang: 'en',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'any',
        background_color: '#f4f6f9',
        theme_color: '#0f4c81',
        categories: ['education', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      // The key is lowercase `workbox`: vite-plugin-pwa 0.21 never reads a capitalised `Workbox`,
      // and the default glob patterns silently drop the .mjs worker and the .pfb/.ttf font packs.
      workbox: {
        globPatterns: [shellAssets],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/icons\//],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // No runtime caching of user PDFs: documents live in IndexedDB, never in the HTTP cache.
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '0.1.0'),
    // The short activation-code secret comes from a file kept out of git (the repository is public).
    __YAS_SHORT_SECRET__: JSON.stringify(readShortSecret()),
  },
  build: {
    // PDF.js 4.x ships class static blocks, BigInt and optional chaining; es2020 lets esbuild lower
    // the syntax for older board WebViews without choking on BigInt literals.
    target: 'es2020',
    cssTarget: 'chrome108',
    sourcemap: false,
    chunkSizeWarningLimit: 1024,
    reportCompressedSize: false,
  },
});
