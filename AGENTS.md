# AI Agent Instructions: Pomoverse

Status: Approved · Version 1.0 · Last updated: 28 December 2026

## 1. Project Context

Pomoverse is a responsive Pomodoro web app with XP, levels, coins, streaks, and statistics. It is a personal hobby project that runs locally only.

- Product requirements: `docs/PRD.md` (version 1.2)
- Architecture and technology: `docs/TECH_STACK.md` (version 1.0)

Read the sections relevant to your task before changing code.

## 2. Source of Truth

In order of priority:

1. Explicit decisions from the owner
2. `docs/PRD.md`
3. `docs/TECH_STACK.md`
4. Existing code and configuration

If these conflict, stop and ask. Never choose silently.

## 3. Workflow

The owner does not approve plans in advance. Work through to a pull request (PR), where the owner reviews the result.

### Task size

A task is **large** if it does any of these:

- Touches more than one app or package
- Changes the database schema
- Touches authentication, timer logic, rewards, or streaks
- Adds a dependency

All other tasks are **small**.

### Steps

1. Read the task, the related documentation, and the existing code.
2. Large task: use a GitHub Issue (create one with `gh` if none exists) and write the plan in it. Do not create plan files in the repository.
3. Create a branch from an up-to-date `main`.
4. Implement, then run the checks in section 7.
5. Review your own diff.
6. Open a PR, report as described in section 11, and stop.

### Planner and executor

A stronger model may plan and a cheaper model may implement.

- **Planner:** writes the plan in the Issue and does not edit code. The plan lists ordered steps, affected files, requirement IDs, boundaries, and tests.
- **Executor:** follows the plan. If the plan is wrong or incomplete in a way that changes behavior or design, stop and explain it in the Issue and to the owner.

One model may fill both roles.

### When to stop and ask

Continue without asking, except when:

- A requirement is unclear or conflicts with the PRD.
- The task needs a change to the architecture or technology, including a dependency not covered by `docs/TECH_STACK.md`.
- An action could destroy data, such as dropping a table or column, resetting a database, or deleting untracked files.

Ask one focused question and explain what it affects. For other minor details, choose the simplest option and note it in the PR.

## 4. Architecture Boundaries

| Area | Responsibility |
| --- | --- |
| `apps/web` | SvelteKit SPA: UI, timer display, sounds, notifications, offline action queue |
| `apps/api` | Elysia API: authentication, timer authority, rewards, streaks, statistics, email, cleanup job |
| `packages/shared` | Pure domain rules, constants, and shared types |

- `web` may import `shared`, and only types from `api` (`import type { App }`).
- `api` may import `shared`, never `web`.
- `shared` has no database, network, or browser access.
- In `apps/api`, separate routes, service, and validation schemas in each module. Only services access the database.
- The server is the authority for timer state and rewards. The browser never decides XP or coins.
- Do not add services, layers, WebSockets, caches, queues, or Docker without approval.

## 5. Coding Standards

### General

- Use TypeScript in strict mode. Avoid `any`.
- Use Bun only. Do not use npm, pnpm, or yarn.
- Pin exact dependency versions and commit the lockfile. For versions marked TBD, check compatibility at setup and report what you pinned.
- Reuse existing code before adding new abstractions.
- Keep changes focused on the task. No unrelated refactoring.
- Add brief, professional English comments only on major functions, modules, or task-relevant sections explaining what they are and what they do; avoid overly granular line-by-line comments.

### Versions that are easy to get wrong

- SvelteKit 3, not 2: use `#lib` (not `$lib`), configure in `vite.config.ts` (not `svelte.config.js`), and use Svelte 5 runes. Check current documentation when unsure.
- Elysia: stay on the 1.4 line, 1.4.31 or later. Do not upgrade to 2.0.
- Drizzle: `drizzle-orm` 0.45.4 and `drizzle-kit` 0.31.11. Do not upgrade to 1.0.

### Frontend

- Group features by domain. Do not add a state management library.
- Use shadcn-svelte components and Tailwind CSS.
- The interface is in English and supports light, dark, and system themes on phone and laptop.
- Show label names beside their colors. Respect reduced motion.

### API and data

- Validate input with Elysia `t` schemas.
- Return errors as `{ error: { code, message, requestId, fields? } }` with a matching HTTP status.
- Use ISO 8601 UTC timestamps.
- Change the schema with `drizzle-kit generate`, then `drizzle-kit migrate`. Commit migration files. Never use `push` on real data.
- Write session, reward, and level records in one transaction.

## 6. Domain Rules That Must Not Break

See `docs/TECH_STACK.md` section 6 for formulas and details.

- Compute elapsed time from timestamps, never from ticks.
- One active timer per account.
- A timer segment is recorded only once. Actions are idempotent (`actionId`).
- The most recent action wins. Reject older actions and clamp future timestamps.
- Avoid binary floating point for XP and coins.
- Streak days and weeks use the user's IANA time zone.

## 7. Testing and Quality

Required before opening a PR:

- `bun test` passes.
- Type check passes, including `svelte-check`.
- ESLint and Prettier checks pass.

During project setup, add `check` and `lint` scripts to `package.json` (`lint` includes the Prettier check) and run them with `bun run`.

- Add unit tests for changed domain rules and integration tests for changed API behavior.
- Add a regression test for every logic bug fix.
- Run integration tests only against the separate test database.
- Priority cases: check-in rollback, offline replay, device conflict, no double counting, week and time zone boundaries.
- UI and end-to-end checks are manual. List the steps the owner should try in the PR.
- Never disable or weaken a test to make it pass.
- Never claim a check passed unless you ran it and it passed. If something fails and you cannot fix it, open a draft PR and explain.

## 8. Git and GitHub

- Never commit or push directly to `main`.
- Never merge a PR. Only the owner merges.
- Never force push or rewrite shared history.
- One task, one branch, one PR. This includes small tasks.
- Branch names: `feat/12-count-up`, `fix/15-login-button`. Omit the number if there is no Issue. Other prefixes: `docs/`, `test/`, `chore/`.
- Use Conventional Commits, such as `feat: add count up timer`.
- Link the Issue in the PR (`Closes #12`).
- If the owner requests changes, update the same branch and PR.
- If the owner closes a PR, leave the Issue open and wait for new instructions.
- Record a bug or idea outside the current scope as a new Issue. Do not fix it in the current task.

## 9. Security

- Scope every query to the authenticated user. Never trust a user ID from the client.
- Use Better Auth. Do not hand-write what it already provides.
- Do not disable login rate limits, origin checks, or cookie protections.
- Keep secrets in `.env` and never commit it. Keep `.env.example` current with placeholder values.
- Validate environment variables at startup.
- Never log passwords, cookies, session tokens, or verification and reset links. Mask email addresses.
- Never put secrets or personal data in Issues, commits, or PRs.

## 10. Definition of Done

A task is ready for review when:

- It meets the relevant PRD requirements.
- All checks in section 7 pass.
- Documentation affected by the change is updated.
- The PR is open with an accurate report.

It is done when the owner merges it.

## 11. PR Report

Include:

- **Summary:** what changed
- **Requirements:** FR or NFR IDs, and the Issue
- **Files:** important files changed
- **Testing:** commands run and their actual results
- **Manual checks:** steps for the owner to try
- **Limitations:** unfinished work and risks
- **Decisions:** choices the owner should know about
