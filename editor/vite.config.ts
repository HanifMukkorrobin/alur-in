import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Editor hanya bicara ke engine lewat HTTP API (ADR 0001). /api diteruskan ke engine.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'xyflow', test: /node_modules[\\/]@xyflow/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)/ },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.ENGINE_URL ?? 'http://127.0.0.1:5050',
        rewrite: (path) => path.replace(/^\/api/, ''),
        ws: true,
        ...(process.env.ENGINE_API_KEY && {
          headers: { 'x-engine-key': process.env.ENGINE_API_KEY },
        }),
      },
    },
  },
});
