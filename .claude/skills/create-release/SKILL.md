---
name: create-release
description: Cut a new termio-log release — push a signed v* tag, let CI build the per-platform binaries and create the raw release, then transcribe the auto-generated commit list into polished notes. Use when the user asks to release, tag, publish, or ship a new version.
disable-model-invocation: true
argument-hint: "[version, e.g. 1.0.0]"
---

# Creating a release

Cut a new release of termio-log. Pushing a `v*` tag triggers the
[`Release`](../../../.github/workflows/release.yml) workflow, which:

- derives the version from the **tag** (`-p:Version=<version>`), so there is no
  csproj bump to do — the tag is the source of truth;
- runs the tests, then publishes a self-contained, trimmed single-file `termiolog-cli` binary
  for `osx-arm64`, `osx-x64`, `linux-x64`, `linux-arm64` and `win-x64`, each
  archived as `termiolog-cli-<tag>-<rid>.tar.gz` (`.zip` for Windows), plus
  `SHA256SUMS.txt`;
- on success, auto-creates a GitHub release with those assets, whose notes are
  the **raw commit list** (`- <sha> <title>`) since the previous tag.

Your job is then to **transcribe** that raw release into readable notes.

> **If the build fails** the tag is left dangling: it exists, but there is no
> release. For a transient failure (runner/network) re-run the same tag:
> `gh workflow run release.yml -f tag=<tag>`. For a real code failure, fix
> forward on `main` and release the next patch version — do not reuse or
> rewrite the dangling tag.

## Versions

The target version is `$ARGUMENTS`.

**If none was given**, find the previous release with
`git describe --tags --abbrev=0`, look at `git log <prev>..HEAD --oneline`, and
propose the next version:

- **patch** — fixes, CI, docs, refactors only
- **minor** — any `feat:` commit
- **major** — breaking changes

Confirm the chosen version with the user before proceeding.

**Normalize the version.** Strip any leading `v`/`V` to get `<version>` (bare,
`1.0.0`) and derive `<tag>` (`v1.0.0`, always `v`-prefixed). Substitute both in
the commands below.

## Confirmation gates

1. **Version** — only when no version argument was given (after proposing the inferred version).
2. **Polished notes** — show the rewritten "What's changed" bullets and get the
   user's go-ahead before `gh release edit`.

All other steps run automatically without stopping.

## Steps

### 0. Preflight

Run these and **stop and report** if any fails:

```bash
git branch --show-current                  # must be: main
git status --porcelain                     # must be empty (clean tree)
git fetch origin && git rev-list --left-right --count origin/main...HEAD   # must be: 0	0
git config user.signingkey                 # must print a key — tags are signed
gh auth status                             # must be authenticated
git tag -l <tag>                           # must be empty (tag doesn't exist yet)
```

### 1. Tag and push

No csproj edit, no bump commit. Create a **signed, annotated** tag on `HEAD`
and push it:

```bash
git tag -s <tag> -m "<tag>" HEAD
git merge-base --is-ancestor <tag>^{commit} main && echo "on main ✓"
git push origin <tag>
```

Pushing the tag triggers the release workflow (run name `Release <tag>`).

### 2. Wait for the build + auto-release

```bash
gh run list --workflow=release.yml --limit 1 --json databaseId,displayTitle,status
gh run watch <databaseId> --exit-status    # non-zero if the run fails
```

If the run fails, follow the dangling-tag guidance above and **stop**.

Confirm all assets landed (5 archives + `SHA256SUMS.txt`):

```bash
gh release view <tag> --json assets -q '.assets[] | "\(.name)\t\(.size)"'
```

Then smoke-test the macOS build from the release, as a user would get it:

```bash
dir=$(mktemp -d) && gh release download <tag> -p '*osx-arm64*' -p SHA256SUMS.txt -D "$dir"
(cd "$dir" && shasum -a 256 -c SHA256SUMS.txt --ignore-missing && tar xzf *.tar.gz \
  && ./termiolog-cli --version && ./termiolog-cli info --mock)
```

`--version` must start with `<version>`.

### 3. Transcribe the notes

The workflow produces two sections: a raw `## Commits` list (`- <sha> <title>`)
and a final `## Download` section (platform table + checksum/macOS notes).
**Only the commits part needs transcribing — leave `## Download` as-is.**

Read the auto-generated notes and split off the download section:

```bash
body=$(gh release view <tag> --json body -q .body)
download=$(printf '%s' "$body" | sed -n '/^## Download$/,$p')   # keep verbatim
```

Rewrite the commit bullets into a readable **## What's changed** section: group
related commits, lead with user-facing features and fixes (new commands,
options, device behaviour), drop pure CI/chore noise unless it matters to users,
and phrase each bullet around user impact rather than implementation. Mention
anything verified (or not) on real hardware when it matters. Then recombine
with the untouched `## Download`:

```
## What's changed

- <grouped, rewritten bullets>

<the verbatim ## Download section from $download>
```

**Show the user the polished "What's changed" bullets and wait for
confirmation**, then update the release in place:

```bash
gh release edit <tag> --notes "$(cat <<EOF
## What's changed

- <polished bullets>

${download}
EOF
)"
```

## Report

Tell the user: the version and tag, the workflow result, the assets found, the
smoke-test result, and the release URL. If any step was skipped or failed
(e.g. a dangling tag), say so.
