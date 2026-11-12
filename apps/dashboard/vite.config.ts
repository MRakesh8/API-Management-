import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api/cp': {
        target: process.env['VITE_CONTROL_PLANE_URL'] ?? 'http://localhost:4000',
        changeOrigin: true,
      },
      '/v1': {
        target: process.env['VITE_GATEWAY_URL'] ?? 'http://localhost:4100',
        changeOrigin: true,
      },
    },
  },
});
