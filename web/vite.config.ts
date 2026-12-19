import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

export default defineConfig({
  publicDir: resolve(__dirname, '../docs/public/brand'),
  plugins: [vue()],
  resolve: {
    alias: {
      '@saivage/contracts': resolve(__dirname, '../src/contracts'),
      '@saivage/schemas': resolve(__dirname, '../src/schemas'),
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:8080',
        ws: true,
      },
      '/health': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
});
