/** Set at build time from `git describe` (vite.config.ts); null when built outside git. */
declare const __APP_VERSION__: { version: string; commit: string; ahead: number } | null;
