import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/lib/__tests__/**/*.test.ts'],
    globals: false,
  },
} as Parameters<typeof defineConfig>[0])
