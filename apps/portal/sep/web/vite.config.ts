import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 默认指向同机 portal/api(:4000),可用 VITE_PORTAL_API_PROXY_TARGET 覆盖
const API_TARGET = process.env.VITE_PORTAL_API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT ?? 5174),
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
        configure: (proxy) => {
          // SSE:禁用 gzip,避免 buffering
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Accept-Encoding', 'identity');
          });
        },
      },
    },
  },
});
