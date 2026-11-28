import path from 'path'
import { defineConfig } from 'vitest/config'

// Kept separate from vite.config.ts so the app build and the test runner do not
// have to agree on plugin types.
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  test: {
    // Hermetic tests: never attach the cloud addon, never reach the network.
    env: { VITE_DEXIE_CLOUD_URL: '' },
  },
})
