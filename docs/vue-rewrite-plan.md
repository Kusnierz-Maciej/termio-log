# Vue rewrite plan (branch `vue-rewrite`)

> **Historical:** done, merged and released in v0.12.0 (2026-12-09). The web app's layout today:
> `development.md`.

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
| Styling | Stock Bootstrap and the libraries' own CSS, as they come. Not attached to the old look; no custom CSS, so library upgrades keep looking right. Only real gaps (missing spaces, broken spacing) are fixed, with utility classes. |
| Components | BootstrapVueNext over stock `bootstrap.min.css` (no theme, no Sass): `BModal`, `useToast`, `BPopover`, `BDropdown`, `BNav`, `BCard`, `BBadge`, `BAlert`, `BSpinner`, form controls. Imported per component. Not `BTable`: it adds ~35 kB for sorting and paging
the small tables here do not need, so they are plain Bootstrap tables. Its own `bootstrap-vue-next.css` is imported too: layout and transitions of its components (toast fade, close-button margins, modal stacking), no colours. |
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

## Layout

`src/hal/`, `src/app/` (unchanged, plus each page's rules as pure functions) · `src/format.ts`
(pure formatters, from `ui/dom.ts`) · `src/files.ts` · `src/charts.ts` (from `ui/charts.ts`,
unchanged) · `src/composables/` (session, shell, page, notify, poller, theme, stored) ·
`src/components/` (shared, plus a folder per page) · `src/pages/` (one per route) ·
`src/router.ts` · `src/App.vue`. The old `src/ui/` is gone (phase 5).

## Reusable pieces

- **Layout:** `AppShell`, `TopBar`, `StatusStrip`, `SideNav`, `NotConnectedPanel`.
- **Widgets:** `IconText`, `ReadingDisplay`, `BatteryStatus`, `AlarmStatus`, `RecordingStatus`,
  `ClockStatus`, `YesNo`, `BusyButton` (BButton `loading` with its own label), `DemoButton`,
  `HelpPopover` (BPopover, help as markup in a slot), `Panel` (card with title, help and header
  actions), `InfoList` / `InfoItem` (label / value rows), `StatusItem`, `SeriesToggles`.
- **Charts:** `TimeChart` and `OverviewChart` own the canvas (make, remake when humidity changes,
  destroy) around `charts.ts`; pages feed data through the exposed Chart.js instance.
- **Composables:** `useSession`, `useShell` (connect / demo / disconnect, status values, polling,
  error reporting, page hooks, unsaved-edits guard), `usePage` (a page's `load` / `refresh` /
  `dirty` / `revert` hooks), `useTheme`, `notify.ts` (`ask` / `askWithInput` / `info` / `error` /
  `toast`, callable from anywhere), `Poller`.
- **Formatters:** the pure helpers from `dom.ts` (`temp`, `hum`, `plural`, `tempTone`, …) moved to
  `src/format.ts` unchanged.

## Phases

Each phase builds, typechecks and passes the tests.

1. **Scaffolding.** Add `vue`, `vue-router`, `bootstrap-vue-next`, `@vitejs/plugin-vue`, `vue-tsc`.
   Check that the single-file build still inlines everything. Measure the `dist/index.html` size
   against `main`. Result: works on Vite 8 with TypeScript 6.0.3; 1,274.7 → 1,369.9 kB
   (gzip 531 → 567 kB) with a spike `App.vue` (`BApp` + `BBadge`) in the top bar.
2. **Shell.** Top bar (connect, demo, disconnect, theme, version), status strip, navigation,
   not-connected panel, dialogs and toasts, router with the dirty guard, `useSession` and `usePoller`.
   Result: done, pages are placeholders. Old `#live` links are rewritten to `#/live`. The status
   widgets it needed (`IconText`, `AlarmStatus`, `BatteryStatus`, `RecordingStatus`, `StatusItem`,
   `DemoButton`) came with it. 1,355.9 kB (gzip 568 kB).
3. **Shared widgets** with component tests. Result: done. Styling: library look as is; only real
   gaps fixed, with utility classes (user's call, 2026-12-08). Found on the way: BFormCheckbox
   sets `undefined` when unticked unless given `unchecked-value`.
4. **Pages, simplest first:** Overview → Device → Recording → Service → Live → Data. Before each
   one, list the old page's behaviour (guards, busy skipping, zoom kept across refreshes, …) and
   check it off afterwards. Result: done, each page checked in Chrome on the Demo logger against
   `main`. Two old bugs fixed on the way: renaming the logger did not update the top bar, and the
   link test left the page "not connected". 1,502.6 kB (gzip 611 kB).
5. **Cleanup.** Delete the old `ui/*.ts`; update `docs/development.md`, `docs/HANDOFF.md`, README.
   Result: done; `charts.ts` moved to `src/`, `@types/bootstrap` dropped (no Bootstrap JS left),
   the web section of `development.md` describes the Vue layout. The README only links to it.
6. **Verification.** Demo mode on every page, light and dark theme, the unsupported-browser
   banner, a real logger on the Mac (dump before any write), bundle size. Result: done. Demo,
   themes, banner and phone width checked in Chrome against `main`; 1,502.6 kB (gzip 611 kB).
   The user tried the pages on a real TERMIOPLUS (2026-12-09): all working. The same session
   found humidity's own alarm arrows (now shown) and that a second program polling the logger
   corrupts reads (now rejected and retried).

## Status

- [x] 1. Scaffolding
- [x] 2. Shell
- [x] 3. Shared widgets
- [x] 4. Pages: Overview ✓ · Device ✓ · Recording ✓ · Service ✓ · Live ✓ · Data ✓
- [x] 5. Cleanup
- [x] 6. Verification
