import { defineConfig } from 'vite';

// GitHub Pages는 https://<user>.github.io/balloon-push/ 아래에서 서빙됨
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/balloon-push/' : '/',
}));
