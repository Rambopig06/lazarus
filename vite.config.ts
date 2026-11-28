import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // GitHub Pages serves the app from /lazarus/; everywhere else it lives at the root.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/lib/__tests__/**/*.test.ts'],
    globals: false,
  },
} as Parameters<typeof defineConfig>[0])
