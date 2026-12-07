# released-corpus

Test data, never shipped (`apps/cli/package.json` `files` excludes `test/`).

`v0.23.0.json` is the tree that the real `@fission-ai/openspec@0.23.0` npm
release (MIT, Copyright (c) 2024 OpenSpec Contributors, from
[Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec)) writes for
`openspec init --tools all`, in a throwaway project and HOME. It holds every
pre-opsx legacy command format, the root config blocks, `openspec/AGENTS.md`
and the home Codex prompts, which no 1.17.0 init writes.

Shape: `{ version, files, home, blobs }`. `files` maps a project-relative path
and `home` a HOME-relative path to a blob id (the first 16 hex digits of the
file's sha256); `blobs` maps each id to the file's text, so identical files are
stored once. Every file is valid UTF-8.

The corpus is a historical release: it does not change on an OpenSpec pin bump.
Re-take it only on purpose, from `apps/cli`:

    COSPEC_FIXTURE_WRITE=1 bun test/contract/support/released-corpus-capture.ts

The script installs the release with `npm install --ignore-scripts` into a cache
outside the repository (`$COSPEC_RELEASE_CACHE`, else
`<tmpdir>/cospec-release-cache`) and runs it under Node in a private
HOME/XDG sandbox. The output is deterministic.

The file is excluded from `bun fmt` (`bunfig.toml`, `hk.pkl`) so it stays
byte-identical to what the script writes.
