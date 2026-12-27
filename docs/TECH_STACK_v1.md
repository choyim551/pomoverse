# Pomoverse: Technical Stack and Architecture

## 1. Document Information

| Field               | Value                |
| ------------------- | -------------------- |
| Project Name        | Pomoverse            |
| Document Version    | 1.0                  |
| Document Status     | Approved             |
| Last Updated        | 27 December 2026     |
| Source Requirements | `PRD.md` version 1.2 |

## 2. Technical Overview

**Objectives**
- Implement every MVP requirement in the PRD with the simplest maintainable design.
- Keep frontend and backend separate but type-aligned, so AI coding agents stay consistent.
- Keep timer, reward, and streak results accurate across refreshes, closures, and devices.

**Approach.** A client-server system in one repository: a SvelteKit single-page application (SPA) and a modular monolith API backed by PostgreSQL.

**Constraints.** Personal hobby project. Runs locally only for now (hosting is deferred). No Docker.

## 3. System Architecture

```mermaid
flowchart LR
  B["Browser: SvelteKit SPA"] -->|"/api (Vite proxy)"| A["Elysia API on Bun"]
  A --> D[("PostgreSQL")]
  A -->|SMTP| M["Mailpit (local)"]
```

| Component | Responsibility |
| --- | --- |
| `apps/web` | UI, timer display, sounds, browser notifications, offline action queue |
| `apps/api` | Authentication, timer authority, rewards, streaks, statistics, email, cleanup job |
| `packages/shared` | Pure domain rules, constants, shared types |
| PostgreSQL | Persistent storage |
| Mailpit | Captures outgoing email during development |

No WebSocket, cache server, or job queue is used in the MVP.

## 4. Technology Stack

Pin exact versions in `package.json` and commit the lockfile. Versions marked TBD are chosen and pinned at project setup.

| Category | Technology | Version | Rationale |
| --- | --- | --- | --- |
| Language | TypeScript | 6.x | One language across the repository; required by SvelteKit 3 |
| UI framework | Svelte (runes) | 5.57.1 or later | Selected by the owner |
| App framework | SvelteKit, `adapter-static`, SSR off | 3.x | Routing and build for an SPA |
| Build tool | Vite | 8.x | Required by SvelteKit 3 |
| Components | shadcn-svelte | 1.7.2 or later | Owned, customizable components |
| Styling | Tailwind CSS | 4.x (verify at setup) | Selected by the owner |
| Runtime and package manager | Bun | TBD | Selected by the owner; workspaces and test runner |
| Secondary runtime | Node.js | 22.17 or later | Minimum required by SvelteKit 3 |
| API framework | Elysia | 1.4.32 | Stable line; 2.0 was still a release candidate; versions below 1.4.31 have a critical advisory |
| API client | Eden Treaty | Compatible with Elysia 1.4 | End-to-end types |
| Database | PostgreSQL, installed natively | TBD | Relational data and transactions |
| ORM and migrations | `drizzle-orm` / `drizzle-kit` | 0.45.4 / 0.31.11 | Stable line; 1.0 was still a release candidate |
| Authentication | Better Auth | TBD | Avoids hand-written authentication |
| Logging | Pino, `pino-pretty` in development | TBD | Structured logs |
| Email | Nodemailer over SMTP | TBD | Works with Mailpit and later with a real provider |
| Charts | shadcn-svelte Chart (LayerChart) | TBD | Matches the component system |
| Color picker | Native browser color input | n/a | Any color, no extra library |
| API documentation | Elysia OpenAPI plugin | Compatible with Elysia 1.4 | Easier endpoint testing |
| Heatmap | Custom Svelte component | n/a | Small and specific to FR-011 |

## 5. Repository and Project Structure

Monorepo using Bun workspaces. This is a proposed structure; no files exist yet.

```
pomoverse/
├── apps/
│   ├── web/
│   │   ├── src/
│   │   │   ├── routes/
│   │   │   │   ├── (auth)/          # login, register, password reset
│   │   │   │   └── (app)/           # home, statistics, settings
│   │   │   └── lib/
│   │   │       ├── components/ui/   # shadcn-svelte
│   │   │       ├── features/        # timer, tasks, labels, stats
│   │   │       └── api/             # Eden client
│   │   ├── static/                  # sounds, icons
│   │   └── vite.config.ts           # SvelteKit config and /api proxy
│   └── api/
│       ├── src/
│       │   ├── modules/             # auth, timer, sessions, rewards, streaks,
│       │   │                        # stats, presets, labels, tasks, account
│       │   ├── db/                  # schema/, client.ts
│       │   ├── jobs/                # account purge
│       │   ├── app.ts               # composes Elysia, exports type App
│       │   └── index.ts             # starts the server
│       ├── drizzle/                 # migrations
│       └── test/                    # integration tests
├── packages/shared/src/             # rules and constants
├── docs/                            # PRD.md, TECH_STACK.md
├── .env.example
└── package.json
```

**Boundaries**
- `web` may import `shared`, and only types from `api` (`import type { App }`).
- `api` may import `shared`, never `web`.
- `shared` contains pure functions only: no database, network, or browser access.

SvelteKit 3 uses `#lib` (not `$lib`) and is configured in `vite.config.ts` (not `svelte.config.js`).

## 6. Application Architecture

**Frontend.** Features are grouped by domain. State uses Svelte 5 runes; no state library. The interface is in English. The theme supports light, dark, and system. Label names are always shown beside their color. Animations respect reduced motion.

**Backend.** Each module separates routes (HTTP), service (business logic), and validation schemas. Only services access the database.

**Timer (server authoritative)**
- Elapsed time is derived from timestamps, never from ticks.
- Each account has at most one `timer_states` row.
- The timer state is re-evaluated on every read and action. This applies the check-in rule (prompt after 55 minutes, 3 minutes to answer, roll back to the prompt time) and conventional session completion, even if the app was closed.
- The client refetches state on tab focus, on reconnect, and periodically (interval TBD).
- Actions carry `actionId` (idempotency) and `occurredAt`. Offline actions are queued in the browser and replayed.
- The most recent action wins: an action older than the last applied one is rejected and the client refetches. Future timestamps are clamped to server time.
- Each timer segment can be recorded only once, enforced by a unique constraint.
- The label is locked from Start until reset or session end.
- A cycle restarts after 24 hours with no running timer (not at midnight). Recorded focus time and rewards are kept.

**Rewards**
- Calculated on the server from focus seconds. Eligibility requires at least 600 seconds per session.
- Session XP = `seconds × 11 / 1200` (55% of minutes).
- Coins = `seconds / 240` (25% of minutes).
- Cycle bonus XP = `cycle_seconds / 200` (30% of minutes), conventional mode only, lost on skip, reset, or early finish.
- Values are stored as `numeric(12,4)`, rounded half up. They are displayed with at most two decimals, rounded down. Avoid binary floating point.
- Example: 645 seconds gives 5.9125 XP (shown 5.91) and 2.6875 coins (shown 2.68).

**Streaks.** Days and weeks use the user's IANA time zone. A session belongs to the local date on which it ends, stored at completion. Missed days and freezes (2 per Monday to Sunday week) are evaluated when streak data is read or a session is saved.

## 7. API and Integration Design

- REST under `/api`, unversioned (single client, same repository).
- Validation uses Elysia's `t` schemas.
- Success returns the resource. Errors return `{ error: { code, message, requestId, fields? } }` with a matching HTTP status.
- A global error handler logs details and returns a safe message.
- Timestamps are ISO 8601 in UTC.
- Session history is paginated and filterable by date, mode, label, and preset.
- External integration: SMTP only.

## 8. Data Architecture

| Table | Contents |
| --- | --- |
| `user`, `session`, `account`, `verification` | Managed by Better Auth; `user` also holds username and deletion request time |
| `user_settings` | Theme, time zone, last ratio and preset |
| `presets` | Custom presets (Pomodoro Classic is a code constant) |
| `labels`, `tasks` | Labels and task list |
| `timer_states` | Active timer, cycle progress, break balance |
| `focus_sessions` | Focus and break history: seconds, mode, outcome, local date, label, preset name |
| `session_tasks` | Sessions to tasks |
| `reward_events` | XP and coins, by session or cycle bonus |
| `level_events` | Level-up history |
| `freeze_days` | Days protected by a freeze |

**Integrity**
- Every user-owned row is tied to a user and removed on permanent deletion.
- Session, reward, and level records are written in one transaction.
- Deleting a label sets sessions to "No label". The preset name is copied into the session, so history survives preset deletion.
- Index session queries by user and local date.

**Migrations.** `drizzle-kit generate`, then `drizzle-kit migrate`. Commit migration files; do not use `push` on real data.

## 9. Authentication and Security

**Authentication (Better Auth)**
- Email, username, and password; login with username or email.
- Required email verification; password reset revokes all sessions.
- Cookie sessions: 30-day expiry, renewed every 15 minutes of use.
- Minimum password length 8, no character rules.
- Username: at least 3 characters, no capital letters.
- Link lifetimes: verification (including a new email) 30 minutes, password reset 5 minutes.

**Custom work to verify against Better Auth's capabilities**
- Email change: requires password, verifies the new address, keeps the old one until then, and notifies it.
- Password change logs out other devices.
- Deletion: password confirmation, 30-day pending state, revoke sessions, stop the timer, send the date by email, offer restore on login, keep email and username reserved.
- The purge job runs inside the API at startup and periodically.

**Practices**
- Every query is scoped to the authenticated user; never trust a client-supplied user ID.
- `HttpOnly`, `SameSite=Lax` cookies; `Secure` once served over HTTPS.
- Limit repeated failed logins. Keep origin checks enabled.
- Secrets live in `.env`, which is not committed.
- Environment variables are validated at startup; the server fails fast if one is missing or invalid.

## 10. Testing Strategy

| Level | Scope | Tool |
| --- | --- | --- |
| Unit | XP, coins, levels, streaks, timer transitions | `bun test` |
| Integration | API services and routes against a separate test database | `bun test` |
| UI and end-to-end | Deferred | Manual checks |

**Quality gate:** tests, type check, and lint pass before a task is considered done.

Priority cases: check-in rollback, offline replay, device conflict, no double counting, week and time zone boundaries.

## 11. Development Standards and Tooling

- Package management: Bun only.
- Type safety: TypeScript strict mode; `svelte-check` for the frontend.
- Formatting and linting: Prettier and ESLint with Svelte plugins.
- Local services: PostgreSQL and Mailpit run as native programs.
- Version control: Git. Commit and branch rules are defined in `AGENTS.md`.

## 12. Infrastructure, Deployment, and Logging

- **Hosting and deployment:** deferred; local only.
- **CI/CD:** none for now.
- **Backup:** manual `pg_dump` once real data matters.
- **Logging:** Pino JSON in the API. Log method, path, status, duration, and request ID.
  - `error`: unexpected failures. `warn`: suspicious events. `info`: registration, deletion, jobs. `debug`: development only.
  - Never log passwords, cookies, session tokens, or verification and reset links. Mask email addresses.
- **Monitoring:** no external service. The frontend uses `console` sparingly.

## 13. Architecture Decision Records

| ID | Decision (Approved) | Rationale | Trade-off | Alternative |
| --- | --- | --- | --- | --- |
| ADR-001 | Monorepo, Bun workspaces | Shared types and context for AI agents | Boundaries need discipline | Two repositories |
| ADR-002 | SvelteKit SPA with a separate Elysia API | One server-side logic layer; no SEO need | Slower first load | SvelteKit full stack with SSR |
| ADR-003 | Better Auth | Less security code to write | Its schema and behavior constrain custom flows | Hand-written authentication |
| ADR-004 | Server timestamps with refetch | Simple and reliable for one user | Other devices update with a delay | WebSocket or SSE |

Implementers must not change these decisions or the module boundaries without approval.

## 14. Constraints and Technical Risks

- SvelteKit 3 is recent; AI agents may generate SvelteKit 2 patterns.
- Elysia and Drizzle will need planned upgrades once their next major versions are stable.
- Compatibility of the pinned Better Auth version with Elysia 1.4 and Drizzle 0.45 must be confirmed at setup.
- Browser notifications require a secure context: they work on `localhost`, but not over a plain HTTP LAN address. Phone testing of notifications needs HTTPS.
- Cross-device use is limited to the local network until hosting is chosen.
- Offline replay and device conflicts are the most error-prone area.

## 15. Open Technical Questions

- Exact versions of Bun, PostgreSQL, Better Auth, Pino, and other TBD items.
- Timer refetch interval.
- Final sound assets.
- Hosting and production email provider.
