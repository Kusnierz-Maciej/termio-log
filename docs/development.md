# Development

TermioLog has two apps over one protocol: the .NET 10 command-line tool (`src/`) and the web app
(`web/`). How the code is laid out: [overview.md](overview.md); the plan and status:
[roadmap.md](roadmap.md); what still needs a real logger: [hardware-checks.md](hardware-checks.md).

There are two kinds of logger, told apart by USB ID; neither needs a driver:

| In the docs and the app | In the code | USB | Protocol |
|---|---|---|---|
| with docking station | Modbus line | `7878:7000`, product `Logger` | Modbus RTU over raw HID: [protocol.md](protocol.md) |
| with USB port | XML line | `0403:6030`, product `FT260` | XML files over XMODEM: [xml-protocol.md](xml-protocol.md) |

## Command-line tool (.NET)

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```sh
# build everything and run the tests
dotnet build src/TermioLog.slnx
dotnet test src/TermioLog.slnx

# run without installing
dotnet run --project src/TermioLog.Console -- info

# publish a standalone binary for Apple Silicon (into ./out)
dotnet publish src/TermioLog.Console -c Release -r osx-arm64 --self-contained -o out
./out/termiolog info
```

Use `-r osx-x64` for Intel Macs.

## Web app

The web app is Vue 3 (Composition API, `<script setup>`) with BootstrapVueNext, Chart.js and
Vite, built into a single `dist/index.html`. Its HAL is a port of the C# one; both test suites
read the same files from `testdata/`: the Modbus vectors (`protocol-vectors.json`), made-up XML files
and the files of the two real loggers with USB port.

```sh
cd web
npm install
npm run dev        # http://localhost:5173 (WebHID accepts localhost as secure)
npm test
npm run typecheck  # vue-tsc
npm run build      # typecheck, then dist/index.html
```

Layout of `web/src`:

- `hal/` (device, protocol, transports) and `app/` (session, CSV, the pages' rules as pure
  functions) are plain TypeScript with no Vue in them, so they are tested without a browser.
- `composables/`: shared state and behaviour (`useSession`, `useShell` for the status strip,
  polling and unsaved-edit guards, `usePage` for a page's hooks, dialogs and toasts, theme).
- `components/`: reusable pieces (panels, info lists, charts, buttons), with a folder per page
  for that page's own parts.
- `pages/`: one per route (`router.ts`, hash URLs such as `#/live`); `App.vue` is the frame.
- `charts.ts` wraps Chart.js (zoom, overview box, annotations, theme colours).

Styling is stock Bootstrap and BootstrapVueNext with no custom CSS, so library updates keep the
page looking right; use the components' props and Bootstrap's utility classes for spacing.

Tests use Vitest; component and page tests mount with `@vue/test-utils` on happy-dom and drive
the Demo loggers. happy-dom has no canvas, so those tests stand in for `charts.ts`.

TypeScript stays on 6.x for now: `vue-tsc` (which checks the `.vue` files) does not run on
TypeScript 7 yet. Move to 7 once Vue's language tools support it.

## Releases

Pushing a signed `v*` tag builds the command-line archives for every platform and creates the
GitHub release (`.github/workflows/release.yml`), and publishes the web app to GitHub Pages
(`.github/workflows/pages.yml`), so the page always matches a release and shows its version.
