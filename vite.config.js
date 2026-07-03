import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// COOP/COEP are needed for SharedArrayBuffer (used by WASM/WebGPU backends).
// In dev, 'require-corp' blocks Vite's own HMR WebSocket → blank page.
// Solution: use 'credentialless' in dev (broadly compatible), 'require-corp' only in prod.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  build: {
    target: 'esnext',
    rollupOptions: {
      output: { format: 'es' },
    },
  },
  worker: {
    format: 'es',
    rollupOptions: {
      output: { format: 'es' },
    },
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      // 'credentialless' allows Vite HMR to work while still enabling
      // SharedArrayBuffer in Chrome/Edge. Falls back gracefully on Firefox.
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
}));

