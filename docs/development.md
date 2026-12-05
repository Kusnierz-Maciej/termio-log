# Development

TermioLog has two apps over one protocol: the .NET 10 command-line tool (`src/`) and the web app
(`web/`). Protocol notes are in [protocol.md](protocol.md) and [register-map.md](register-map.md);
the plan and status in [roadmap.md](roadmap.md).

The logger: USB VID `0x7878`, PID `0x7000`, product string `Logger`, manufacturer
`Termoprodukt`. It speaks Modbus RTU over raw HID and needs no driver.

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

The web code is TypeScript (Vite, Bootstrap, Chart.js). Its HAL is a port of the C# one; both
test suites read the same protocol vectors from `testdata/protocol-vectors.json`.

```sh
cd web
npm install
npm run dev    # http://localhost:5173 (WebHID accepts localhost as secure)
npm test
npm run build  # dist/index.html
```

## Releases

Pushing a signed `v*` tag builds the command-line archives for every platform and creates the
GitHub release (`.github/workflows/release.yml`), and publishes the web app to GitHub Pages
(`.github/workflows/pages.yml`), so the page always matches a release and shows its version.
