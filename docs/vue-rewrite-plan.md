# Vue rewrite plan (branch `vue-rewrite`)

An experiment: rewrite the web app's UI layer in Vue 3 (Composition API, `<script setup>`), with
reusable components. `main` stays the release branch; this branch merges back only at full parity.

## Scope

- **Rewritten:** `web/src/ui/` (page classes, `Shell`, `dom.ts`, `dialogs.ts`) and the markup in
  `web/index.html`, which shrinks to `<head>` (meta and OG tags) plus `<div id="app">`.
- **Unchanged:** `web/src/hal/` and `web/src/app/`. They hold no UI: the protocol, codec, transport,
  Session, CSV, demo and diagnostics logic. `hal/` mirrors the .NET HAL and shares
  `testdata/protocol-vectors.json`. Their tests stay as they are.
- **Unchanged:** the build output, one self-contained `dist/index.html` for GitHub Pages.

## Decisions

| Topic | Choice |
|---|---|
| Components | BootstrapVueNext over stock `bootstrap.min.css` (no theme, no Sass): `BModal`/`useModal`, `useToast`, `BPopover`, `BDropdown`, `BNav`, `BCard`, `BBadge`, `BAlert`, `BSpinner`, form controls, `BTable`. Imported per component. |
| State | Plain composables around shared reactive state; no Pinia. |
| Session | `app/session.ts` stays framework-free; `useSession()` mirrors its `state` / `live` events into refs. |
| Routing | vue-router with hash history (`#overview`, `#live`, … as now). The unsaved-changes check becomes a navigation guard. |
| Charts | Our own `<TimeChart>` / `<OverviewChart>` components wrapping the existing `charts.ts` (Chart.js stays). |
| Tests | Existing tests unchanged; add `@vue/test-utils` + happy-dom component tests for shared widgets. |
| TypeScript | 6.0.x with `vue-tsc` (see below). |

## Why TypeScript 6, and when to go back to 7

TypeScript 7.0 (the Go compiler) has no programmatic API or plugin mechanism, and `vue-tsc` /
Volar need one to typecheck `.vue` files, so they require `typescript < 7`. This is a TypeScript
limit, not an abandoned Vue project: `vuejs/language-tools` releases every few weeks. The way
forward is TypeScript's "content mappers" (merged in typescript-go#4712, shipping in TS 7.1, at
release candidate in Dec 2026) plus the Vue v4 content mapper (vuejs/language-tools#6170, alpha).
With both, plain `tsc` checks `.vue` files and `vue-tsc` is deprecated.

**Revisit when** TS 7.1 and the Vue content mapper are both stable: move back to TypeScript 7 and
drop `vue-tsc`.

## Reusable pieces

- **Layout:** `AppShell`, `TopBar`, `StatusStrip`, `SideNav`, `NotConnectedPanel`.
- **Widgets:** `IconText`, `ToneText`, `ReadingValue`, `BatteryStatus`, `AlarmStatus`,
  `RecordingStatus`, `ClockStatus`, `YesNo`, `BusyButton`, `DemoButton`, `HelpPopover`.
- **Composables:** `useSession`, `usePoller`, `useDirtyGuard`, `useTheme`, `useDialogs` (same
  `ask` / `askWithInput` / `info` / `error` API as today), `useLoadedSamples` (Live → Data handoff).
- **Formatters:** the pure helpers from `dom.ts` (`temp`, `hum`, `plural`, `tempTone`, …) move to
  `ui/format.ts` unchanged.

## Phases

Each phase builds, typechecks and passes the tests.

1. **Scaffolding.** Add `vue`, `vue-router`, `bootstrap-vue-next`, `@vitejs/plugin-vue`, `vue-tsc`.
   Check that the single-file build still inlines everything. Measure the `dist/index.html` size
   against `main`. Result: works on Vite 8 with TypeScript 6.0.3; 1,274.7 → 1,369.9 kB
   (gzip 531 → 567 kB) with a spike `App.vue` (`BApp` + `BBadge`) in the top bar.
2. **Shell.** Top bar (connect, demo, disconnect, theme, version), status strip, navigation,
   not-connected panel, dialogs and toasts, router with the dirty guard, `useSession` and `usePoller`.
3. **Shared widgets** with component tests.
4. **Pages, simplest first:** Overview → Device → Recording → Service → Live → Data. Before each
   one, list the old page's behaviour (guards, busy skipping, zoom kept across refreshes, …) and
   check it off afterwards.
5. **Cleanup.** Delete the old `ui/*.ts`; update `docs/development.md`, `docs/HANDOFF.md`, README.
6. **Verification.** Demo mode on every page, light and dark theme, the unsupported-browser
   banner, a real logger on the Mac (dump before any write), bundle size.

## Status

- [x] 1. Scaffolding
- [ ] 2. Shell
- [ ] 3. Shared widgets
- [ ] 4. Pages: Overview · Device · Recording · Service · Live · Data
- [ ] 5. Cleanup
- [ ] 6. Verification
