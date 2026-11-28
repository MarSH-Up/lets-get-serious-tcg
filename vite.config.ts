import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api/pokewallet': {
        target: 'https://api.pokewallet.io',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/pokewallet/, ''),
      },
      '/api/limitless': {
        target: 'https://play.limitlesstcg.com/api',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/limitless/, ''),
      },
    },
  },
})
