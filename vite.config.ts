import path from 'path'
import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The AI review dev mock is development only: loaded for `vite` (serve) with AI_DEV_MOCK=true, never for a build.
// The plugin applies its own checks again before mounting anything (server/dev/aiDevPlugin.ts).
export default defineConfig(async ({ command }): Promise<UserConfig> => ({
  plugins: [
    react(),
    tailwindcss(),
    ...(command === 'serve' && process.env.AI_DEV_MOCK === 'true'
      ? [(await import('./server/dev/aiDevPlugin.ts')).aiDevMock()]
      : []),
  ],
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
}))
