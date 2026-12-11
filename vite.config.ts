import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/luyin/',
  plugins: [react()],
  optimizeDeps: {
    exclude: ['manifold-3d', 'lerc'],
  },
  server: {
    port: 5173,
    host: true,
  },
  test: {
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
  },
})
