import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: ['index.html', 'privacy.html', 'terms.html', 'accessibility.html', 'licenses.html', 'support.html'] },
    assetsInlineLimit: 0, // keep fonts as files: the CSP blocks data: fonts
  }
})
