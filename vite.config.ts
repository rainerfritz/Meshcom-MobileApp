
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react()
  ],
  // dev server only: both load their own files (chunks, wasm) at runtime, pre-bundling breaks the paths
  optimizeDeps: {
    exclude: ['jeep-sqlite', '@jsquash/webp'],
    include: ['jeep-sqlite > sql.js', 'jeep-sqlite > localforage', 'jeep-sqlite > jszip', 'jeep-sqlite > browser-fs-access', '@jsquash/webp > wasm-feature-detect']
  },
  build: {
    // same floor as .browserslistrc; the Vite default would need iOS 16.4
    target: ['chrome79', 'edge79', 'firefox70', 'safari14', 'ios14']
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
  }
})
