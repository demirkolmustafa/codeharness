import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The web UI lives in src/web. In development Vite serves it on :5173 and
// forwards /api calls to the harness server on :4317.
export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:4317', changeOrigin: false } },
  },
  test: { root: '.', include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'], testTimeout: 60000, fileParallelism: false },
});
