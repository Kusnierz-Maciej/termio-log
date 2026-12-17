import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { execSync } from 'node:child_process';

/**
 * The version from the release tags (the CLI's source of truth too): "v0.2.0" on a tag, else
 * "v0.2.0+6" for a build six commits past it; with the commit, for the link and tooltip. Null
 * outside git.
 */
function appVersion(): { version: string; commit: string; ahead: number } | null {
  try {
    const d = execSync('git describe --tags --long --match "v*"', { encoding: 'utf8' }).trim();
    const m = /^(v.+)-(\d+)-g([0-9a-f]+)$/.exec(d);
    if (!m) return null;
    return { version: m[2] === '0' ? m[1] : `${m[1]}+${m[2]}`, commit: m[3], ahead: Number(m[2]) };
  } catch {
    return null;
  }
}

// One self-contained dist/index.html (scripts, styles and icon font inlined), so the page can be
// hosted anywhere, e.g. GitHub Pages. The shared test vectors live outside web/ (repo testdata/).
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [vue(), viteSingleFile()],
  // The dev server may read the shared synthetic files (hal/xml-samples.ts imports them from testdata/).
  server: { fs: { allow: ['..'] } },
  build: { assetsInlineLimit: Number.MAX_SAFE_INTEGER, chunkSizeWarningLimit: 2048 },
  test: { include: ['test/**/*.test.ts'], setupFiles: ['test/setup.ts'] },
});
