import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained dist/index.html (scripts, styles and icon font inlined), so the page can be
// hosted anywhere, e.g. GitHub Pages. The shared test vectors live outside web/ (repo testdata/).
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { assetsInlineLimit: Number.MAX_SAFE_INTEGER, chunkSizeWarningLimit: 2048 },
  test: { include: ['test/**/*.test.ts'] },
});
