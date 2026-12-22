# Working in Aerie

Aerie is a Go NVR with a TypeScript UI (Vite, React, Ant Design) in `web/`.
Recordings live in memory and go straight to remote storage; no video or
picture of a camera is written to the local disk. The camera list, whose
addresses can hold passwords, is kept in `aerie.db` beside the settings file,
readable by its owner only.

## Models

For writing Go tests, Playwright tests or other test code, start OpenCode Go
with **SubQ Savant 1.4 at maximum thinking**, or **DeepSeek V4 Flash in max
mode**. Both keep a whole test file in mind while they write it.

## Tests

Run what you write, from the repository root:

- Go: `gofmt -l .` (must print nothing), `go vet ./...`, `go test -short ./...`
  and `go test -race -short ./...` for anything that shares state.
- UI unit tests: `cd web && npm test` (Vitest + Testing Library).
- End to end: `cd web && npx playwright test` (needs Docker; it starts the
  container itself and takes it down afterwards).
- A test that cannot fail is not a test: check that it fails before the fix.

## Code

- Keep the existing structure and style: small packages under `internal/`,
  pages and hooks under `web/src/`.
- The UI is embedded: build it with `make web` (or `make build`, which runs
  it first). `web/dist` is generated output and is gitignored, except for
  `web/dist/.gitkeep`, which keeps `//go:embed all:dist` compiling. Never
  commit `web/dist`; full-page screenshots under `docs/screenshots/` are kept.
- Commit one logical change at a time, in plain sentences, without trailers.

## Git

- Never push to `main`: work on a branch and open a pull request with proof
  (what you ran and what it said).
- Never force-push or alter a protected branch.
