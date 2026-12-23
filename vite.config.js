import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // atomic-core's "browser" export condition points at its IIFE bundle
      // (window.AtomicCore, no ESM exports); force the real ESM build instead.
      'atomic-core': path.resolve(
        __dirname,
        'node_modules/atomic-core/dist/atomic-core.js',
      ),
    },
  },
})
