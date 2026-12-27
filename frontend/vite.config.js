import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// base './' permite que Electron cargue el build empaquetado con loadFile (rutas relativas)
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});