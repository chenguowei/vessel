import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 默认指向本地 apps/api(:3000),可用 VITE_API_PROXY_TARGET 覆盖
// (适合本机端口冲突或部署在不同环境)
const API_TARGET = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT ?? 5173),
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
        // SSE 流式
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.setHeader('Accept-Encoding', 'identity');
          });
        },
      },
    },
  },
});
