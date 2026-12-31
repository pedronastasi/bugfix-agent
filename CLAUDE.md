# CLAUDE.md

## Project overview

A GitHub Actions workflow that takes an issue holding a production error, looks
for its cause with an AI agent, and proposes a fix with a test that failed
without it. The design is `specs/001`. Three parts are
built: the pick, which chooses the issues and records each try (`src/pick/`,
`specs/005`), the fence, the closed box the agent (Pi, ADR-0001) runs in
(`src/fence/`, `specs/002`), and the check, which proves a change with three
runs of the tests (`src/check/`, `specs/003`). `src/marks.ts` holds the marks of
a try and its branch's name, which `pick` and `publish` (`specs/004`) share. This repository is public and
holds invented examples only.

## Commands

| Command             | Purpose                              |
| ------------------- | ------------------------------------ |
| `pnpm typecheck`    | `tsc --noEmit`                       |
| `pnpm lint`         | ESLint, with type-aware rules        |
| `pnpm format:check` | Prettier; `pnpm format` applies      |
| `pnpm test`         | Vitest                               |
| `pnpm test:fence`   | The fence's containers; needs Docker |
| `pnpm test:check`   | The check's containers; needs Docker |

## Conventions

Read by the `sdlc` plugin's skills
([pedronastasi/dev-standards](https://github.com/pedronastasi/dev-standards)).
Keep the keys exactly as written; change only the values. A value of `none`
means the repository does not have that thing.

| Key               | Value                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Specs             | `specs/`                                                                                              |
| Constitution      | `specs/000-constitution.md`                                                                           |
| ADRs              | `docs/adr/`                                                                                           |
| ADR index         | `docs/adr/README.md`                                                                                  |
| Tests             | `test/`                                                                                               |
| Spec citation     | header comment `specs/NNN-slug.md § Verification`; `(specs/NNN Vn)` in name                           |
| Bootstrap         | `pnpm install --frozen-lockfile`                                                                      |
| Checks (CI order) | `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test`                                       |
| Checks env        | none                                                                                                  |
| Build             | none                                                                                                  |
| Screenshots       | none                                                                                                  |
| Private data      | Anything from a repository that uses this project: names, code, errors, logs, issues, addresses, keys |
| Leak words        | Ask the user; none are stored on disk, and none may be written here                                   |
| Language          | English for everything in the repository                                                              |
| Worktrees         | `.claude/worktrees/`                                                                                  |
| Merge style       | merge commits                                                                                         |
| Example spec      | `specs/001-an-agent-proposes-fixes-it-can-prove.md`                                                   |
| Example ADR       | `docs/adr/0001-pi-runs-the-agent-so-any-model-can.md`                                                 |
| Example PR        | none yet                                                                                              |
