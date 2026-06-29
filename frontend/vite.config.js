import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_API_BASE_URL || 'http://localhost:4000';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      // Proxy API calls to the backend during development so the browser's
      // origin IP is what reaches the backend (and to avoid CORS in dev).
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        '/health': { target: apiTarget, changeOrigin: true },
        '/beacon': { target: apiTarget, changeOrigin: true },
      },
    },
  };
});
