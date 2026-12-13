import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  base: process.env.BASE_PATH ?? './',
  plugins: [
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'service-worker.ts',
      injectRegister: false,
      // Include the local Astryx fonts so a cold offline reload uses the same metrics.
      injectManifest: { globPatterns: ['**/*.{js,wasm,css,html,woff2}'] },
      registerType: 'prompt',
      manifest: {
        name: '施工日報與水位變化管理',
        short_name: '工地管理',
        start_url: './#daily',
        display: 'standalone',
        theme_color: '#b84e16',
        background_color: '#f6f3ec',
        icons: [
          { src: './icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        // 穩定的第三方程式碼獨立成塊，只改應用程式碼的版本不必重下載。
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          // Astryx follows Rollup's route graph; forcing all components into one
          // vendor file pulls water/settings-only components into the daily entry.
          if (id.includes('@supabase')) return 'vendor-supabase';
          return undefined;
        },
      },
    },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'] },
});
