# Pomoverse — Product Requirements Document

Approved · 27 December 2026

## 1. Document Information

| Field | Value |
| --- | --- |
| Product Name | Pomoverse |
| Document Version | 1.2 |
| Document Status | Approved |
| Last Updated | 27 December 2026 |

## 2. Product Overview

**Description.** Pomoverse is a responsive web application that combines Pomodoro-style focus timing with game mechanics (XP, levels, coins, streaks) and a detailed statistics dashboard.

**Vision.** Make focused work feel like a game whose progress is always visible.

**Core value proposition.** Focus with flexible timer modes, earn rewards for real focus time, and see progress over time.

## 3. Problem Statement

The initial user (the product owner) wants to focus in a game-like way and to see personal progress through statistics. A plain timer offers neither rewards nor a lasting record of progress.

**Opportunity.** Link every focus session to rewards and data, so that consistency becomes visible and motivating.

## 4. Goals and Objectives

- Support both fixed-interval and open-ended focus sessions.
- Reward focus time with XP, levels, and coins.
- Encourage daily consistency through streaks.
- Show progress in a comprehensive dashboard.

## 5. Target Users

**Primary user:** the product owner, for personal use in the initial release. The user wants a minimal, modern interface with a game feel, on both laptop and phone.

## 6. Product Scope

**MVP:** accounts with email verification, password reset, and soft deletion; conventional and count up timers; timer persistence and cross-device sync; XP, levels, coins; streaks with freezes; statistics dashboard with activity heatmap; labels and task list; sounds and notifications; light, dark, and system themes; responsive, animated UI. This is a personal hobby project.

**Future enhancements:** spending coins; level rewards and unlocks; background ambient sounds.

**Out of scope for MVP:** activity detection based on mouse or keyboard input.

## 7. User Roles and Permissions

A single role: registered user. Each user can access only their own data. Registration is required before using the app.

## 8. Functional Requirements

All requirements below are in MVP scope. **Must** means essential; **Should** means it can be built last within the MVP. Items marked “recommended” are approved as part of this version.

### FR-001 Registration and Login (Must)

- A user registers with email, username, and password.
- Email addresses and usernames are unique; duplicates are rejected with a message.
- Usernames have at least 3 characters and no capital letters.
- The username cannot be changed after registration.
- Passwords have at least 8 characters, with no required character types.
- The email must be verified through a link, valid for 30 minutes, before the account can be used.
- A user logs in with either username or email, plus password.
- Users stay logged in by default, with no “remember me” checkbox.
- A login session lasts 30 days and is renewed every 15 minutes while the app is in use.
- Logout is available.

### FR-002 Password Reset (Must)

- A user can request a reset link by email, valid for 5 minutes, and set a new password with it.
- A password reset logs out all devices.

### FR-003 Conventional Mode (Must)

- A long break occurs after every 4 focus sessions by default; the number is adjustable.
- Controls: Start, Pause, Skip, Reset, Finish.
- Finish saves the focus time completed so far and awards any eligible XP and coins. Finishing early forfeits the cycle bonus.
- Skip during focus saves the focus time and awards eligible XP and coins, but forfeits the cycle bonus.
- Reset discards the current progress.

### FR-004 Count Up Mode (Must)

- Focus time counts upward.
- The user chooses a focus-to-break ratio: 1:1, 2:1, 3:1, 4:1, or 5:1 (default 5:1).
- **Focus, Pause:** stops the timer temporarily.
- **Focus, Finish:** saves the session, awards rewards, adds focus time divided by the ratio (to the second) to the break balance, and starts the break.
- **Focus, Reset:** discards the current focus only; the break balance is kept.
- **Break, Pause:** stops the break temporarily.
- **Break, Continue Focus:** keeps the remaining break balance and starts a new focus.
- **Break, Finish:** ends the run and clears the break balance.
- When the balance reaches zero, a sound plays and the user is invited to focus again.
- Example: 50 minutes at 5:1 gives 10 minutes. After a 4-minute break, 6 remain. Another 25 minutes of focus raises the balance to 11.

### FR-005 Active-User Check-In, Count Up (Must)

- After every 55 minutes of running focus time, a “Still focusing?” prompt appears with a sound and, if permitted, a browser notification.
- The user has 3 minutes to respond; the timer keeps running meanwhile.
- If the user confirms, the session continues.
- If there is no response, the timer pauses and recorded time returns to the moment the prompt was due.
- This rule applies even if the tab or browser was closed.
- The user can then resume or finish with the recorded time.

### FR-006 Timer Persistence and Sync (Must)

- Timer state and break balance survive pause, refresh, tab or browser closure, and device sleep.
- A paused timer keeps its value until the user acts on it.
- A running timer continues counting while the app is closed, subject to FR-005.
- State is stored in the browser and on the server, and can be continued on another device.
- Each account has at most one active timer.
- If devices conflict, the most recent action wins, and focus time is never counted twice.
- If a conventional session ends while the app is closed, it is recorded as complete on reopening, and the next phase does not start automatically.
- If the connection drops, the timer keeps running and syncs when the connection returns.

### FR-007 XP (Must)

- A session earns XP equal to 55% of its completed focus minutes.
- A session with fewer than 10 focus minutes earns no XP.
- Break time earns no XP.
- Conventional mode only: completing a full cycle up to the long break adds a bonus of 30% of the cycle’s total focus minutes.
- Skipping or resetting any session in the cycle forfeits the bonus.
- The cycle restarts from zero after 24 hours with no running timer. Focus time and rewards already earned are kept.
- Example: four 25-minute sessions earn 55 XP plus a 30 XP bonus, 85 XP in total.

### FR-008 Coins (Must)

- A session earns coins equal to 25% of its completed focus minutes, with the same 10-minute minimum.
- There is no cycle bonus for coins.
- Coins accumulate and cannot be spent in the MVP.
- XP and coin values are calculated from focus time in seconds and stored with decimals; displayed values show up to two decimal places, rounded down.

### FR-009 Levels (Must)

- There is no maximum level. Users start at level 1.
- XP needed to move from level L to L+1, for L from 1 to 29: 50 + (L − 1) × 25.
- For L of 30 and above: 750 + (L − 29) × 50.
- Reference totals: level 10 at 1,350 XP; level 30 at 11,600 XP; level 50 at 37,100 XP.
- A progress bar shows progress to the next level, and a level-up is announced.

### FR-010 Streaks and Freezes (Must)

- A day is active when at least one session has 10 or more focus minutes.
- Days and weeks follow the user’s local time; a session belongs to the day it ends.
- Each calendar week (Monday to Sunday) provides 2 freezes. The allowance resets to 2 each week and does not accumulate.
- A freeze is applied automatically to a missed day. It preserves the streak without increasing it.
- No freeze is used while the streak is 0.
- A missed day with no freeze left resets the streak to 0.
- Consecutive freezes across two weeks are allowed (up to 4 days).
- Days while an account is pending deletion count as missed days.

### FR-011 Activity Heatmap (Must)

- A GitHub-style calendar shows daily total focus time for the last 12 months.
- Days with no focus use the empty (darkest) color.
- Days with focus use 4 increasingly bright levels, based on quartiles of the user’s own active days, with no fixed minute thresholds.
- All focus time counts toward color, including sessions under 10 minutes.
- Freeze days have a distinct color (recommended).
- Selecting a day shows its date, focus time, sessions, XP, and coins (recommended).

### FR-012 Focus Statistics (Must)

- Total focus and break time: today, this week, this month, all time.
- Daily, weekly, and monthly focus charts.
- Counts of completed, skipped, and reset sessions, and full cycles.
- Conventional versus count up comparison.
- Focus time by label (the main grouping) and by preset.
- Number of completed tasks.
- Most productive hours and days (Should).
- Session history, filterable by date, mode, label, and preset.

### FR-013 Gamification Statistics (Must)

- Current level, progress bar, and XP remaining to the next level.
- Total XP and coins, and XP split between sessions and cycle bonuses.
- Level-up history.
- Current and longest streak.
- XP and coin growth charts (Should).

### FR-014 Pages and Theme (Must)

- Home is the main page after login, showing the timer, label, and task list.
- Home starts with the Pomodoro Classic preset, and later with the settings of the last session.
- A Statistics page holds the dashboard.
- Settings opens from the profile or username button and holds account settings and Pomodoro preferences.
- Login, registration, and password reset pages support access.
- The theme can be light, dark, or follow the system.

### FR-015 Presets and Preferences (Must)

- Pomodoro Classic (25-minute focus, 5-minute break, 15-minute long break every 4 sessions) is built in and cannot be deleted.
- Users can add, edit, and delete named custom presets.
- Limits: focus 1–180 minutes, short break 1–45, long break 1–60, sessions before a long break 2–10.
- Auto start for breaks and auto start for focus are separate switches.
- The last count up ratio is remembered.
- Edits to a preset apply from the next session.

### FR-016 Labels (Must)

- A label states what the focus is for, and has a name and a color. The user can choose any color.
- The label is locked from Start until the timer is reset or the session ends.
- Each session has one label; sessions without one appear as “No label”.
- Deleting a label moves its sessions to “No label”, so no focus time is lost.
- Labels are the main basis for focus statistics.

### FR-017 Task List (Must)

- Users can add, edit, delete, and check off tasks.
- A session can include several tasks.
- Unfinished tasks remain visible on later days.
- Tasks give no XP.

### FR-018 Sounds and Notifications (Must)

- Focus end, break end, and check-in each have a sound and a browser notification; level-up has a short sound.
- Each event has a distinct sound. The product owner may supply the sound assets.
- The app has no switch to turn sounds or notifications off; users control this on their device.
- If notification permission is denied, in-app sounds still play and the app shows a reminder.
- Sounds and notifications may not appear while the tab or browser is closed.

### FR-019 Account Settings (Must)

- The username is shown but cannot be edited.
- Changing email requires the password and verification of the new address. The new address is verified through a link valid for 30 minutes. The old email stays active until then, and receives a notice.
- Changing password requires the current password and logs out other devices.

### FR-020 Account Deletion (Must)

- Deletion requires the password and shows which data will be lost.
- The account is then pending deletion for 30 days: all devices are logged out, the active timer stops, and an email states the permanent deletion date.
- Logging in during this period offers to restore the account with all its data.
- After 30 days, the account and all its data are permanently deleted.
- The email and username stay reserved until permanent deletion.

## 9. Non-Functional Requirements

- **NFR-001 Accuracy:** elapsed time is calculated from timestamps, not from counting screen ticks.
- **NFR-002 Security:** passwords are stored hashed; repeated failed logins are limited; verification and reset links expire.
- **NFR-003 Privacy:** a user’s data is visible only to that user.
- **NFR-004 Responsiveness:** all core functions work on laptop and phone browsers.
- **NFR-005 Visual design:** clean, minimal, modern, with animations.
- **NFR-006 Accessibility:** animations are reduced when the device requests reduced motion (recommended).
- **NFR-007 Language:** the user interface is in English.

Recommended animations: a smooth progress ring, focus-to-break color transition, reward feedback after a session, a dismissible level-up celebration, and gradual chart loading.

## 10. User Stories

- As a user, I want custom presets, so that I can match the timer to different kinds of work.
- As a user, I want an open-ended timer, so that my focus is not cut off by a fixed interval.
- As a user, I want my timer kept across devices, so that I do not lose progress.
- As a user, I want XP and levels, so that focusing feels like a game.
- As a user, I want a heatmap and statistics, so that I can see my consistency.

## 11. User Flows

**Conventional session**

1. Log in and choose a preset.
2. Start focus; pause as needed.
3. The session ends, and rewards are awarded.
4. Take the break, then continue until the long break.
5. A completed cycle awards the XP bonus.

**Count up session**

1. Choose a ratio and label, then start.
2. Answer check-ins when they appear.
3. Select Finish to receive rewards and start the break.
4. Select Continue Focus to save the remaining break, or Finish to end the run.

## 12. Constraints and Dependencies

- An email delivery service is required for verification, password reset, and deletion notices.
- Browser notifications depend on user permission and browser support.
- Server storage is required for accounts and cross-device sync.
- The full dashboard increases MVP effort.

## 13. Assumptions and Open Questions

**TBD**

- Final sound assets.

## 14. Glossary

- **Cycle:** consecutive focus sessions that lead to a long break.
- **Count up:** a timer that counts focus time upward with no fixed end.
- **Freeze:** a protected missed day that does not break a streak.
- **XP:** experience points used to gain levels.
