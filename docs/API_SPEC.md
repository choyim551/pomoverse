# Pomoverse — API Specification

Approved · Version 1.0 · Last updated: 28 December 2026  
Interactive OpenAPI UI (when running `apps/api`): `GET /api/docs` (JSON: `GET /api/docs/json`)

---

## 1. Global Conventions

| Aspect | Convention |
| --- | --- |
| Base path | `/api` (unversioned; single SPA client in the same monorepo) |
| Format | `application/json` (UTF-8) |
| Timestamps | ISO 8601 UTC string (e.g. `2026-12-28T04:00:00.000Z`) |
| Local dates | `YYYY-MM-DD` string in the user's IANA time zone |
| IDs | UUID strings (built-in Pomodoro Classic preset uses `id: null`) |
| Auth | Better Auth cookie session (`HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS). 30-day expiry, renewed every 15 minutes of use. |
| Decimals (XP & coins) | Exact 4-decimal strings (`"5.9125"`) + 2-decimal rounded-down display strings (`"5.91"`). |
| Pagination | `?page=1&limit=20` (max `100`), returning `{ items, pagination: { page, limit, total, totalPages } }`. |
| Headers | Every response includes `X-Request-Id`. |

### Error Envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable safe message",
    "requestId": "uuid",
    "fields": {
      "focusMinutes": "Must be between 1 and 180"
    }
  }
}
```

| HTTP | Code | Meaning |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` / `INVALID_BODY` | Schema validation or malformed JSON |
| `401` | `UNAUTHORIZED` | Missing, expired, or revoked session |
| `403` | `EMAIL_NOT_VERIFIED` | Email not verified yet |
| `403` | `ACCOUNT_PENDING_DELETION` | Account is in 30-day deletion grace period |
| `404` | `NOT_FOUND` | Resource missing or owned by another user |
| `409` | `CONFLICT` / `DUPLICATE` | Duplicate email/username or resource conflict |
| `409` | `TIMER_STALE_ACTION` | `occurredAt` is older than `lastActionAt` |
| `409` | `TIMER_INVALID_TRANSITION` | Action invalid for current mode/phase/status |
| `409` | `TIMER_LABEL_LOCKED` | Attempt to change label while segment is active |
| `429` | `RATE_LIMITED` | Too many login/email requests |
| `500` | `INTERNAL_ERROR` | Unexpected server error |

---

## 2. Endpoints by Module

All endpoints require an authenticated, verified, non-pending-deletion session unless marked **Public**.

### 2.1 Health (`apps/api/src/app.ts`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ status: "ok", service: "pomoverse-api", timestamp }`. |

### 2.2 Authentication — `/api/auth/*` (Better Auth `1.7.32`)

| Method | Path | Auth | FR | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/auth/sign-up/email` | Public | FR-001 | Email, username (≥3 chars, no capitals, immutable), password (≥8 chars). Sends 30-min verification link. |
| `POST` | `/api/auth/is-username-available` | Public | FR-001 | Checks username availability & validity. |
| `POST` | `/api/auth/sign-in/email` | Public | FR-001 | Login with email + password (rate-limited). |
| `POST` | `/api/auth/sign-in/username` | Public | FR-001 | Login with username + password (rate-limited). |
| `POST` | `/api/auth/sign-out` | Auth | FR-001 | Revokes current session. |
| `GET` | `/api/auth/get-session` | Auth | FR-001 | Returns current user + session. |
| `POST` | `/api/auth/send-verification-email` | Public | FR-001 | Resends verification link (30-min TTL). |
| `GET` | `/api/auth/verify-email` | Public | FR-001 | Verifies email token. |
| `POST` | `/api/auth/request-password-reset` | Public | FR-002 | Sends 5-min reset link. |
| `POST` | `/api/auth/reset-password` | Public | FR-002 | Sets new password and revokes all sessions. |
| `POST` | `/api/auth/change-password` | Auth | FR-019 | Requires current password; revokes other sessions. |

### 2.3 Settings (`apps/api/src/modules/settings`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/settings` | Auth | FR-014, FR-015 | Get `theme`, `timezone`, `autoStartBreak`, `autoStartFocus`, `lastMode`, `lastPresetId`, `lastRatio`. |
| `PATCH` | `/api/settings` | Auth | FR-014, FR-015 | Partial update of user settings (`lastRatio` 1..5). |

### 2.4 Account (`apps/api/src/modules/account`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `POST` | `/api/account/email-change` | Auth | FR-019 | Body: `{ newEmail, currentPassword }`. Sends 30-min verification to new email and notice to old email. |
| `GET` | `/api/account/deletion-preview` | Auth | FR-020 | Summary of sessions, focus time, XP, coins, presets, labels, and tasks to be lost. |
| `POST` | `/api/account/deletion-request` | Auth | FR-020 | Body: `{ password }`. Sets `deletionRequestedAt`, pauses timer, revokes all sessions, emails permanent deletion date (+30 days). |
| `POST` | `/api/account/restore` | Public | FR-020 | Body: `{ restoreToken }`. Restores account within 30-day grace period. |

### 2.5 Presets (`apps/api/src/modules/presets`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/presets` | Auth | FR-015 | Lists built-in Pomodoro Classic (`id: null, isBuiltIn: true`) + custom presets. |
| `POST` | `/api/presets` | Auth | FR-015 | Create custom preset (`focusMinutes` 1..180, `shortBreakMinutes` 1..45, `longBreakMinutes` 1..60, `sessionsBeforeLongBreak` 2..10). |
| `PATCH` | `/api/presets/:id` | Auth | FR-015 | Update custom preset (applies from next session). |
| `DELETE` | `/api/presets/:id` | Auth | FR-015 | Delete custom preset (`204`). |

### 2.6 Labels (`apps/api/src/modules/labels`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/labels` | Auth | FR-016 | List user labels. |
| `POST` | `/api/labels` | Auth | FR-016 | Create label (`name` 1..50, `color` `#RRGGBB`). |
| `PATCH` | `/api/labels/:id` | Auth | FR-016 | Update label name/color. |
| `DELETE` | `/api/labels/:id` | Auth | FR-016 | Delete label (`204`); sessions & timer move to "No label" (`labelId: null`). |

### 2.7 Tasks (`apps/api/src/modules/tasks`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/tasks` | Auth | FR-017 | List non-deleted tasks (`?status=active\|completed\|all`). |
| `POST` | `/api/tasks` | Auth | FR-017 | Create task (`title` 1..200). |
| `PATCH` | `/api/tasks/:id` | Auth | FR-017 | Update `title` or toggle `completed`. |
| `DELETE` | `/api/tasks/:id` | Auth | FR-017 | Soft-delete task (`204`). |

### 2.8 Timer (`apps/api/src/modules/timer`)

All action endpoints (`POST`) require `{ actionId: uuid, occurredAt: isoUtcString }`.

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/timer` | Auth | FR-005, FR-006 | Re-evaluates timer state on read (24h cycle restart, 55+3 min check-in rollback, conventional completion). |
| `POST` | `/api/timer/start` | Auth | FR-003, FR-004 | Start from idle (locks label) or resume paused timer. |
| `POST` | `/api/timer/pause` | Auth | FR-003, FR-004 | Pause running timer. |
| `POST` | `/api/timer/finish` | Auth | FR-003, FR-004 | Finish phase/run, save session, award eligible XP/coins, update break balance (count up). |
| `POST` | `/api/timer/skip` | Auth | FR-003 | Conventional only: save focus if active, forfeit cycle bonus, advance phase. |
| `POST` | `/api/timer/reset` | Auth | FR-003, FR-004 | Discard current segment (count up focus keeps break balance). |
| `POST` | `/api/timer/continue-focus` | Auth | FR-004 | Count up break only: keep remaining break balance and start new focus. |
| `POST` | `/api/timer/check-in` | Auth | FR-005 | Confirm count up 55-minute check-in within 3-minute window. |
| `PUT` | `/api/timer/tasks` | Auth | FR-017 | Replace tasks attached to active timer (`{ taskIds }`). |

### 2.9 Sessions (`apps/api/src/modules/sessions`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/sessions` | Auth | FR-012 | Paginated history. Filters: `from`, `to`, `mode`, `phase`, `outcome`, `labelId` (UUID or `"none"`), `presetName`, `page`, `limit`. |
| `GET` | `/api/sessions/:id` | Auth | FR-012 | Single session detail with attached tasks and level-ups. |

### 2.10 Streaks (`apps/api/src/modules/streaks`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/streaks` | Auth | FR-010 | Current/longest streak, `activeToday`, Monday–Sunday week bounds, and 2-freeze weekly allowance status. |

### 2.11 Rewards (`apps/api/src/modules/rewards`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/rewards/summary` | Auth | FR-007–FR-009, FR-013 | Current level, XP progress, session vs cycle bonus XP, and total coins. |
| `GET` | `/api/rewards/level-events` | Auth | FR-013 | Paginated level-up history. |

### 2.12 Statistics (`apps/api/src/modules/stats`)

| Method | Path | Auth | FR | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/stats/summary` | Auth | FR-012 | Today/week/month/all-time focus & break totals, outcomes, full cycles, conventional vs count up, completed tasks. |
| `GET` | `/api/stats/series` | Auth | FR-012, FR-013 | `?granularity=daily\|weekly\|monthly&from=...&to=...` focus, break, XP, and coins series. |
| `GET` | `/api/stats/breakdown` | Auth | FR-012 | `?groupBy=label\|preset&from?...&to?...` focus breakdown (includes `"No label"`). |
| `GET` | `/api/stats/heatmap` | Auth | FR-011 | 12-month daily activity heatmap with personal quartiles (0..4) and freeze flags. |
| `GET` | `/api/stats/productive-times` | Auth | FR-012 | Focus aggregated by hour (`0..23`) and day of week (`1..7`) in user's IANA time zone. |
