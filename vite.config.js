import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  build: { outDir: 'dist', assetsInlineLimit: 100000000 },
  test: { environment: 'node', alias: { 'node:sqlite': new URL('./test-support/node-sqlite.mjs', import.meta.url).pathname } },
});
