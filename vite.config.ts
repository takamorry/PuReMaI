import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    host: true,
    proxy: {
      '/api/tiktok-oembed': {
        target: 'https://www.tiktok.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/tiktok-oembed/, '/oembed'),
      },
    },
  },
})
