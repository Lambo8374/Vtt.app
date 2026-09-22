import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: true,
    // Deux applications independantes dans le meme depot : l'application VTT a
    // la racine, l'assistant vocal sous `/maison/`. Chacune a son manifeste et
    // son service worker, et s'installe separement sur un telephone.
    rollupOptions: {
      input: {
        vtt: fileURLToPath(new URL('./index.html', import.meta.url)),
        maison: fileURLToPath(new URL('./maison/index.html', import.meta.url)),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
