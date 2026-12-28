# Release

`Release` (`.github/workflows/release.yml`) is the single entry point that cuts
a new cospec release: **nine npm packages** plus a compiled-binary GitHub
release with eight platform archives, the two install scripts, and `SHA256SUMS`.
It is `workflow_dispatch`-only — no push or tag trigger — so a maintainer always
chooses the moment and the bump explicitly.

## Package layout

cospec is **not** bun-exclusive: it ships standalone `bun build --compile`
executables so consumers on Node, Deno, or Bun (or with no JS runtime at all,
via mise) can install and run it. The npm side is an esbuild-style set:

- **`@aligned-team/cospec`** — a runtime-agnostic launcher (`bin/cospec.js`,
  plain JS, zero deps) plus eight `optionalDependencies` pinned to the exact
  same version. It ships no runtime source (`files` is `bin`, `README.md`,
  `LICENSE`).
- **`@aligned-team/cospec-<platform>`** — one package per platform
  (`linux-x64-gnu`, `linux-x64-musl`, `linux-arm64-gnu`, `linux-arm64-musl`,
  `darwin-x64`, `darwin-arm64`, `win32-x64`, `win32-arm64`), each carrying only
  its compiled binary, gated by `os`/`cpu` (+ `libc` on the Linux packages).
  Linux is **libc-split** because bun's builds are not cross-libc portable —
  verified empirically (bun 1.3.14, docker): the glibc build fails on Alpine,
  and the "musl" build is **not static** (it needs the musl loader plus
  libstdc++/libgcc and fails on Debian/Ubuntu). So we follow the oxlint/swc
  pattern: separate `-gnu` (`libc: ["glibc"]`) and `-musl` (`libc: ["musl"]`)
  packages; npm/pnpm/bun then install the one matching the host libc, and glibc
  distros are never handed a musl binary. Source templates live in
  `apps/cli/npm/<platform>/`; binaries are built in CI and never committed.

The launcher resolves the installed platform package via `createRequire` +
`require.resolve` (detecting musl at runtime via `process.report`, the
rollup/swc probe) and runs the binary with argv/stdio passthrough. npm/pnpm/bun
install only the one platform package matching the host, so exactly one binary
lands on disk.

The launcher ends as the binary ends: with its exit code or, except on Windows,
by the signal that ended it. Where it cannot end by that signal it exits `1`:
for a signal the runtime ignores or cannot send (Node ignores SIGPIPE), and when
the launcher is PID 1, as in a container with no init. A signal the runtime has
no name for (a real-time signal, SIGEMT on macOS) is not seen: Node and Bun
report it as exit `0`, and Deno prints its own error and exits `1`.

On macOS and Linux, SIGINT, SIGQUIT, SIGHUP and SIGTERM do not end the launcher
while the binary runs. It passes SIGTERM and SIGHUP on to the binary, because
`kill` names one process and a closed terminal can tell the session leader
alone. It does not pass SIGINT or SIGQUIT on: a terminal sends Ctrl-C and Ctrl-\
to the whole process group, so the binary has them already, and a second one can
lose its exit code. So it listens to these two only once the binary is started,
and one that arrives sooner ends the launcher. On Windows it only listens to
SIGINT, and passes nothing on.

For mise, the GitHub release archives are named for the github-backend's asset
autodetection: os token (`linux`/`macos`/`windows`) + arch token
(`x64`/`arm64`), a `musl` token on the musl variants, the version, `tar.gz` for
unix / `zip` for Windows, with the `cospec` binary at the archive root.
`mise use github:aligned-team/cospec` then picks the right asset (mise scores
the libc variant too) and verifies it against `SHA256SUMS`. The same asset names
and `SHA256SUMS` format are a public contract for `scripts/install/install.sh`,
`scripts/install/install.ps1`, and the Nix flake; renaming an asset breaks all
three. What users run is documented in
[Installation](../apps/docs/guide/installation.md).

mise only matches exact 3-part tags (`v{major}.{minor}.{patch}`) — a partial
version like `@0.4` does not resolve and 404s. mise's github backend also
applies a default release-age cooldown (`minimum_release_age`) that hides very
recent releases from "latest"/fuzzy resolution, so a release cut in the last day
or so may not resolve as latest yet; pin the exact version (e.g.
`mise use github:aligned-team/cospec@0.5.2`) to fetch it immediately —
exact-version pins bypass the cooldown.

## Dispatch input

| input  | type   | options                           | default |
| ------ | ------ | --------------------------------- | ------- |
| `bump` | choice | `auto`, `major`, `minor`, `patch` | `auto`  |

`auto` derives the bump from conventional commits since the last tag via
`cog bump --auto --dry-run`. If cocogitto finds nothing bumpable it prints an
informational message instead of a version; the `version` job treats that as a
failure (re-dispatch with an explicit `patch`/`minor`/`major` to force a
release).

## The jobs

1. **`version`** — computes the next semver with cocogitto
   (`cog bump --dry-run`; no manifest edit, no commit), strips a leading `v`,
   regex-validates the result is an exact `x.y.z` (guarding against cog's
   "nothing to bump" message leaking into `$GITHUB_OUTPUT`), and fails if the
   derived tag already exists on origin.
2. **`bump`** — checks out `main` normally (no deploy key, no SSH) and refuses
   unless main's own CI passed for that commit: its `ci-gate` check, which on a
   push to `main` runs every CI job and every test suite whole, must have
   completed with success (still running counts as not passed — dispatch again
   once it is green). Before anything is committed or tagged it then requires
   every package the release publishes (`apps/cli/package.json` plus each
   `apps/cli/npm/<platform>/package.json` of that same checkout) to already
   exist on npm, because trusted publishing cannot authenticate a package that
   does not exist yet (see "Adding a platform package"); an unreadable manifest
   fails the step rather than shortening the list. Then it runs
   `mise run release:set-version -- <v>` to stamp the version into **every**
   manifest — `apps/cli/package.json` (including its `optionalDependencies`
   pins), all eight `apps/cli/npm/<platform>/package.json`, the matching
   workspace entry + optional-dependency pins in `bun.lock` (which bun never
   refreshes on install), and the `"npm:@aligned-team/cospec"` pin in the
   commit-gate template `apps/cli/src/canon/gate/mise.toml.tpl` (which
   `cospec init` writes into a user's `mise.toml`) — then runs
   `mise run generate` so every managed file's `generatedBy: cospec@<version>`
   provenance stamp (`.claude/`, `.codex/`, `.opencode/`, `openspec/schemas/`)
   matches the version just stamped. This ordering is load-bearing: `generate`
   reads `COSPEC_VERSION` from `apps/cli/package.json` at process start, so it
   must run **after** `release:set-version`. Only then does the job mint a
   short-lived installation token from the `cospec-release` GitHub App
   (`actions/create-github-app-token`, variable `RELEASE_APP_ID` + secret
   `RELEASE_APP_PRIVATE_KEY`) and create the commit via GitHub's GraphQL
   `createCommitOnBranch` mutation and the annotated tag via the REST
   git-tags/git-refs API — both authenticated with that app token. Because
   `generate` runs before the `git diff` that becomes the mutation's
   `fileChanges`, the version stamp and any regenerated managed files land in
   the **same** bump commit — never split across two. `expectedHeadOid` guards
   the mutation against a race (main moved since checkout); a mismatch fails the
   step clean and a re-dispatch recovers. Idempotent: if the manifests are
   already at that version (and `generate` finds no drift), the commit is
   skipped and only the tag is created. Outputs the bump commit's `sha`. See
   "Signed commits without a bypass actor" below for why this replaces the old
   SSH deploy-key push.
3. **`build`** — a matrix on `ubuntu-latest` that cross-compiles
   `bun build --compile --target=<t>` (with all four
   `--no-compile-autoload-dotenv|bunfig|tsconfig|package-json` flags, so the
   binary reads nothing from the directory it runs in, and with `--splitting`,
   so OpenSpec's code stays out of the file every command loads and its
   directory listings are ordered, and with `--bytecode --format=esm`, so the
   binary holds its modules already parsed and stays split) for `bun-linux-x64`,
   `bun-linux-x64-musl`, `bun-linux-arm64`, `bun-linux-arm64-musl`,
   `bun-darwin-x64`, `bun-darwin-arm64`, `bun-windows-x64`, and
   `bun-windows-arm64`. Each leg emits **two** artifacts from the one binary: a
   GitHub release archive `cospec-<version>-<os>-<arch>[-musl].tar.gz` (or
   `.zip` for Windows) with the binary at the archive root plus
   `README.md`/`LICENSE`, and an `@aligned-team/cospec-<platform>` npm tarball
   (`npm pack` of the template package with the binary dropped into `bin/`). The
   `bun-linux-x64` (gnu) leg additionally runs the compiled binary and asserts
   `--version` matches the version computed in `version`. `--version` never
   starts the OpenSpec code inside the binary; the smoke jobs and `stage-npm`'s
   standalone gate below run commands that do. OpenSpec's CLI bundle
   (`apps/cli/src/vendor/openspec.bundle.js`) and the built-in schemas
   (`apps/cli/src/vendor/openspec-schemas.json`) are **not** produced per leg:
   they are platform-independent, generated once by `mise run vendor:openspec`
   (which also regenerates the released-output table,
   `apps/cli/src/harness/released-fingerprints.ts`, and
   `apps/cli/THIRD-PARTY-LICENSES.md`), committed, drift-gated in CI by
   `vendor:openspec:check`, and compiled into every target from the source
   entry's imports. The build matrix is unchanged. Bytecode does not depend on
   the architecture, so the Linux x64 runners make it for all eight targets. A
   runtime with another engine version ignores it and parses the source instead.
   `scripts/smoke-windows.ps1` fails when a process of a Windows binary parses a
   module of the executable instead of starting it from the stored form.
   - **`smoke-musl`** and **`smoke-windows`** run the binaries the ubuntu build
     host cannot. `smoke-musl` installs each musl archive with `install.sh`
     inside an Alpine container (`docker run`, on `ubuntu-latest` for x64 and
     `ubuntu-24.04-arm` for arm64, since GitHub's JavaScript actions cannot run
     inside Alpine on arm64), then checks `cospec --version`, that
     `cospec version --json` reports install type `standalone`, and that
     `schemas` and `list --json` answer. `smoke-windows` installs the Windows
     archives with `install.ps1` on `windows-latest` and `windows-11-arm` and
     checks `cospec.exe --version`, twice on each runner: once under `pwsh` and
     once under Windows PowerShell 5.1 (`shell: powershell`), into a separate
     install directory so the first install cannot satisfy the second. The 5.1
     step fails if `powershell` is not 5.1. The `pwsh` step also runs
     `scripts/smoke-windows.ps1` on the installed binary: `version`, `schemas`
     (which starts the OpenSpec code and writes the schema files to a cache of
     the smoke's own), `list --json`, and `schemas` again with Bun's cache log
     on (the bytecode check above). Both jobs lay the downloaded archives out
     like a release on disk (with a `SHA256SUMS` computed there) and point the
     installer at it through `COSPEC_RELEASE_BASE`, so the installers and
     binaries are proven together before anything is public. `publish` needs
     both. A pull request that changes the binary or the launcher runs
     `scripts/smoke-windows.ps1` on an x64 binary `ci.yml` cross-compiles with
     these flags (`ci-install-ps1`), with `-Launcher`: the script then also runs
     the npm launcher under Node against that binary. A release runs it without
     the switch.
4. **`stage-npm`** — checks out the bump commit, runs `mise run test:pack`, then
   the bun-less standalone gate `mise run test:pack:standalone`: builds the host
   (linux-x64-gnu) platform package, `npm install`s the launcher + platform
   tarballs with **bun stripped from PATH**, and runs `cospec --version` + a
   real subcommand on Node only. Then `bun pm pack`s `apps/cli` to produce the
   **exact** main tarball `publish` ships, and uploads it as an artifact.
5. **`publish`** — downloads the release archives (`archive-*`) and the nine npm
   tarballs (`npm-*`), copies in `install.sh` and `install.ps1`, fails unless
   exactly the eight expected archives are present, generates `SHA256SUMS` over
   the archives and both scripts, runs `communique` to write `RELEASE_NOTES.md`
   (using `ANTHROPIC_API_KEY_COMMUNIQUE`), creates a **draft** GitHub release
   with the notes, archives, install scripts, and `SHA256SUMS` attached (npm
   tarballs are not attached — they ship to npm), then flips the draft to
   published — by release ID, not by tag, since drafts aren't addressable by tag
   — using a short retry loop (the releases list can lag a moment behind the
   create call). Only after the release is published does it `npm publish` all
   nine packages — authenticated via **trusted publishing (OIDC)** with
   `--provenance`, no npm token — **the eight platform packages first, the main
   package last** — as the job's **last** step: `npm publish` is irreversible (a
   version can never be republished), so nothing fallible runs after it, and
   publishing platforms before the main package means its `optionalDependencies`
   resolve the instant it goes live. The GitHub release is created and published
   first, so a failure before the flip leaves only a draft, which `cleanup`
   deletes. The publish step itself is **not atomic** (nine per-package
   publishes), so it is made **idempotent** instead: each publish is guarded by
   `npm view <name>@<version>`, skipping any package already live. A mid-loop
   failure that leaves the first N platform packages published is therefore
   recoverable: re-running the failed jobs (`gh run rerun <run-id> --failed`)
   skips the live packages and resumes with the remaining packages + the main
   launcher. When the tag's release is already published (a `release-state` step
   checks), a rerun skips the notes, create and flip steps and goes straight to
   npm.
6. **`cleanup`** — runs only `if: failure()`. It deletes only this tag's
   **draft** releases, re-reading each by id. It never deletes a published
   release (with immutable releases, deleting one burns its tag for good), never
   deletes the tag (the ruleset refuses it, and a rerun needs it), and never
   checks npm, so it carries no package list. A failed re-read of a draft fails
   the job instead of passing as "published". It prints the rerun command, and
   never touches `main` or the bump commit.

Release runs are serialized by a workflow-level `concurrency` group (`release`,
never cancelled), so two dispatches cannot overlap: one cannot compute the same
tag as another, and one run's `cleanup` cannot delete a draft another run is
about to publish. A second dispatch, or a rerun, waits for the running one. 7.
**`pin-flake`** — after `publish`, downloads the release's `SHA256SUMS`,
rewrites `nix/release.json` with `mise run release:flake-pin` (the version plus
each Nix system's archive name and SHA-256), and commits it to `main` through
the same app-token `createCommitOnBranch` path as `bump`, as
`chore(release): pin the nix flake to v<version>`. The hashes only exist after
`build`, so they cannot ride the bump commit, and the tag therefore never
carries its own pin. The job is not in `cleanup`'s `needs`: npm is already live,
so a failure (usually `main` moving under `expectedHeadOid`) is fixed by
re-running the job, or by running `mise run release:flake-pin -- <version>` in a
PR. `build-docs` and `deploy-docs` run alongside it.

## Recovering a failed release

Fix the cause, then re-run only the failed jobs of the same run:

```sh
gh run rerun <run-id> --failed
```

This re-runs the failed jobs and their dependents against the same tag and bump
commit, and reuses the run's artifacts within the artifact-retention window.
Live npm packages and an already-published release are skipped.

A re-run uses the run's original commit and workflow file, and GitHub allows it
only within 30 days of the original run. If the cause is in `release.yml`
itself, or the run is too old or its artifacts have expired, abandon the version
(leave its tag) and dispatch the next one.

- **Do not re-dispatch to resume.** At the tagged bump commit,
  `cog bump --auto --dry-run` computes the next patch, and `version` refuses an
  existing tag.
- **Never delete a published release by hand.** With immutable releases, its tag
  can never get a published release again (v0.12.0, run 45510000794).
- **To abandon a failed version,** leave its tag. The next dispatch cuts the
  next version.

## Signed commits without a bypass actor

`main` carries two rulesets:

- **"Protect default branch"** — applies to everyone, no exempt bypass actors,
  and requires signed commits. A plain `GITHUB_TOKEN` `git push` produces an
  unsigned commit and is rejected outright; an SSH deploy-key push is also
  unsigned and would need to be listed as an exempt bypass actor to get through
  — which this ruleset does not allow. GitHub's GraphQL `createCommitOnBranch`
  mutation sidesteps both problems: the resulting commit is authored and signed
  by GitHub itself (shown as "Verified" in the UI, attributed to
  `cospec-release[bot]`), so it satisfies the signed-commit requirement on its
  own, with no bypass actor needed.
- **"Require PRs"** — requires an open, approved PR before a push lands, except
  for the **`cospec-release` GitHub App**, which is configured as an exempt
  bypass actor. The `bump` job mints a short-lived installation token from that
  app and authenticates the mutation with it, so the API-created commit lands
  directly on `main` without opening a PR. (The GitHub Actions integration
  itself cannot be a bypass actor on this org — the ruleset API rejects it with
  a 422 — which is why a dedicated app is used instead of `GITHUB_TOKEN`.)

The `cospec-release` app is an org-owned GitHub App with **Contents:
read-write** permission only, installed on this repo only. Together these mean
the release bump commit needs no deploy key and no PR — only the one-time
repo-settings work: create the app, install it, add variable `RELEASE_APP_ID`
and secret `RELEASE_APP_PRIVATE_KEY`, and list the app as the "Require PRs"
bypass actor.

### CI runs on the bump commit

Because the bump commit is created with the app's installation token — not
`GITHUB_TOKEN` — GitHub's workflow-trigger suppression does not apply (per
GitHub's docs, using "a GitHub App installation access token or a personal
access token instead of `GITHUB_TOKEN`" is exactly how you trigger workflows
from a workflow). `ci.yml` triggers on push to `main`, so the bump commit gets a
normal CI run of its own — an improvement over both the old deploy-key setup and
a hypothetical `GITHUB_TOKEN` path, where the bump commit's CI run would have
been suppressed.

## Required secrets and variables

| name                           | kind     | purpose                                                                         |
| ------------------------------ | -------- | ------------------------------------------------------------------------------- |
| `RELEASE_APP_ID`               | variable | app id of the `cospec-release` GitHub App                                       |
| `RELEASE_APP_PRIVATE_KEY`      | secret   | the app's private key; mints short-lived installation tokens for bump/pin-flake |
| `ANTHROPIC_API_KEY_COMMUNIQUE` | secret   | lets `communique` generate AI release notes                                     |

npm publishing needs **no secret**: the `publish` job authenticates via trusted
publishing (OIDC) — see below. (`NPM_TOKEN` has been retired; delete the repo
secret and revoke the token on npm if either still exists.)

`RELEASE_DEPLOY_KEY` has been retired: the bump commit and tag are created via
GitHub's API with the `cospec-release` app token, so no deploy key, and no
bypass-actor entry for one, are needed. See "Signed commits without a bypass
actor" above.

### Setting up the `cospec-release` app

1. Org Settings → Developer settings → GitHub Apps → New GitHub App:
   `cospec-release`, permissions **Contents: read and write** only, no webhooks.
2. Install the app on this repo only.
3. Repo Settings → Secrets and variables → Actions: add the app id as variable
   `RELEASE_APP_ID` and a generated private key as secret
   `RELEASE_APP_PRIVATE_KEY`.
4. Repo Settings → Rules → Rulesets → "Require PRs" → Bypass list → add the
   `cospec-release` app as an exempt bypass actor.

### Setting up `ANTHROPIC_API_KEY_COMMUNIQUE`

Mint a dedicated Anthropic API key for this repo only (never share one across
repos) and add it as the `ANTHROPIC_API_KEY_COMMUNIQUE` repo secret.

## Trusted publishing (OIDC) and provenance

The `publish` job authenticates to npm with **trusted publishing**: the job
carries `permissions: id-token: write`, and `npm publish` (npm ≥ 11.5.1 — the
job asserts this) mints and exchanges a short-lived OIDC token per package on
its own. No `.npmrc`, no `NODE_AUTH_TOKEN`, no long-lived npm token anywhere in
the repo. Every publish also passes `--provenance`, so each package version
ships a signed attestation linking it to this repo, the `release.yml` workflow,
and the exact commit. The flag is technically redundant — trusted publishing
generates provenance automatically — but automatic generation is best-effort and
silently skipped where unsupported (per npm's docs, a private repo still
publishes, just unattested). The explicit flag makes it a hard gate: the publish
fails rather than shipping unattested.

This requires one-time registry-side configuration for **each** of the nine
packages (`@aligned-team/cospec` + the eight `@aligned-team/cospec-<platform>`):
in the package's npm settings, add a **GitHub Actions trusted publisher** with
organization `aligned-team`, repository `cospec`, and workflow filename
`release.yml` (no environment). The `bump` preflight refuses a release whose
package does not exist on npm. An existing package without a trusted publisher
still fails its `npm publish` with an auth error (npm has no public API to check
this), so configure the publisher and re-run the failed jobs.

Note the workflow-filename coupling: renaming `release.yml` breaks publishing
until all nine trusted-publisher entries are updated to the new filename.

### Adding a platform package

npm only offers trusted-publisher settings on a package that already exists, so
a new platform package cannot ship through OIDC on its first release. Before the
first release that includes it:

1. As an `aligned-team` org owner, publish a placeholder once from a copy of
   `apps/cli/npm/<platform>/` with version `0.0.0` and no binary, using
   `npm publish --access public`. npm may stage it; the registry then shows a
   `0.0.0-stage` stub, which is enough. The package only needs to exist, and
   `0.0.0` is never installed because the launcher pins the release version.
2. In the package's npm settings, add a GitHub Actions trusted publisher:
   organization `aligned-team`, repository `cospec`, workflow `release.yml`, no
   environment.
3. Complete a CI publish (the next Release dispatch) within npm's two-day window
   for a new trusted-publisher configuration.

Adding a platform also means a new `build` matrix leg, a launcher entry in
`apps/cli/bin/cospec.js`, an `optionalDependencies` pin, the platform list in
`release:set-version` (and its test), and the `publish` asset-set check. The
`bump` preflight reads the new `apps/cli/npm/<platform>/package.json` on its own
and refuses a release until step 1 is done, so such a release is stopped before
anything is tagged.

## Nix flake pin

`flake.nix` reads `nix/release.json` and wraps the release binaries through
`fetchurl`, using the SHA-256 values copied verbatim from that release's
`SHA256SUMS` (Linux uses the glibc archive, patched with `autoPatchelfHook`).
`pin-flake` keeps it on the latest release. To pin by hand:

```sh
mise run release:flake-pin -- 0.12.0                  # downloads SHA256SUMS
mise run release:flake-pin -- 0.12.0 --sums SHA256SUMS # from a local copy
```

`mise run test:flake` (needs Nix) builds the package, runs it, and builds the
consumer flake in `nix/test/consumer`, which uses only `overlays.default` and
checks that `pkgs.cospec --version` matches the pin. CI's `ci-nix` job runs the
same checks whenever `flake.nix`, `flake.lock`, or `nix/**` change. Bump the
`nixpkgs` input with `nix flake update` in an ordinary PR.

## Bumping the OpenSpec pin

cospec runs the copy of OpenSpec committed under `apps/cli/src/vendor/`.
`mise run vendor:openspec` builds it from the `@fission-ai/openspec`
devDependency of `apps/cli`, so a bump changes that devDependency, the
`mise.toml` tool and `PINNED_OPENSPEC_VERSION` (`core/openspec.ts`) together and
then runs `mise run vendor:openspec`. Editing the manifest alone changes nothing
cospec runs. An npm install of cospec carries no OpenSpec, so `engines.node`
does not follow that package's Node floor. The `mise.toml` `node` pin runs the
package in tests and must satisfy it.

One step of a bump runs by hand, because no CI job runs it: the old-release tier
of the leftover-cleanup differential test. It installs each listed OpenSpec
release into a cache outside the repository and takes the `init --tools all`
tree that release wrote and compares `cospec init --harness none --remove-opsx`
with the pinned binary's `openspec update` over it, in every mode (untouched,
CRLF, BOM, one edited file per class). Run it from `apps/cli`, with the release
list below plus the release the pin is leaving if it is not listed:

```sh
COSPEC_DIFFERENTIAL_RELEASES=0.12.0,0.23.0,1.0.0,1.2.0,1.5.0,1.8.0,1.11.0,1.15.0 \
  bun test test/contract/leftover-cleanup-differential.test.ts -t "tier 3" --timeout 120000
```

Every row must pass. `COSPEC_RELEASE_CACHE` moves the install cache from
`<tmpdir>/cospec-release-cache`. Without the variable the tier is skipped, and a
green CI run says nothing about it. The other steps of a bump are under
"Dependencies" in `.agents/shared.md`.
