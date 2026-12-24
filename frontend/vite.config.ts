import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8010' } },
  worker: { format: 'es' },
  // MapLibre is one large library. It loads in its own chunk, after the form is usable.
  build: { chunkSizeWarningLimit: 1200 },
})
