# Cron jobs

Background memory hygiene runs on **Vercel** (primary for the web app) with **GitHub Actions** backstops for manual triggers.

## Vercel schedules (`apps/web/vercel.json`)

| Endpoint | Schedule (UTC) | Purpose |
| --- | --- | --- |
| `GET /api/cron/dream-memory?limit=50` | Monday **00:00** | Lightweight note dedupe/cap per learner (no LLM) |
| `GET /api/cron/consolidate-memory?limit=25` | Monday **02:00** | Heavy LLM persona consolidation sweep |
| `GET /api/cron/weekly-gate-due?limit=150` | Daily **08:00** | In-app notices for overdue weekly tests (see below) |

These routes require `CRON_SECRET` via `Authorization: Bearer` (Vercel cron) or `x-cron-secret`.

## GitHub Actions backstops

| Workflow | File | Trigger |
| --- | --- | --- |
| Dream sweep (manual) | `.github/workflows/cron-dream-memory.yml` | `workflow_dispatch` → calls live `WEB_BASE_URL` |
| Consolidate (manual) | `.github/workflows/cron-consolidate-memory.yml` | `workflow_dispatch` (if present) |
| Dreaming (Python worker) | `.github/workflows/cron-dreaming.yml` | `workflow_dispatch` only — placeholder job, does nothing yet |
| Decay sweep | `.github/workflows/cron-decay.yml` | `workflow_dispatch` only — schedule off until the backlog is counted (see below) |

## Before turning the Decay schedule back on

`workers.jobs.decay` archives every memory whose strength is below 0.05, for all learners at once.
It had no successful run between 2026-06-24 and the fix, so the first run works through that backlog.
Archived rows are kept (`archived_at` is set) but default memory searches leave them out.

Run this read-only query against the database first. It returns how many memories would be archived:

```sql
SELECT count(*) AS would_be_archived
FROM (
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM episodic_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM semantic_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM procedural_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM affective_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM context_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM reflective_memories
  UNION ALL
  SELECT salience, decay_tau_days, last_accessed_at, archived_at, deleted_at FROM source_memories
) m
WHERE archived_at IS NULL AND deleted_at IS NULL
  AND salience * exp(-extract(epoch FROM now() - last_accessed_at) / 86400
      / greatest(decay_tau_days, 0.5)) < 0.05;
```

`--dry-run` only logs that the job would run; it does not count.

If the number is acceptable:

1. Make `services/memory/memory_service/stores/database.py` convert plain `postgresql://...?sslmode=require`
   addresses, as `services/diagnostic/diagnostic_service/stores/database.py` does. The memory service
   passes the address on unchanged, so the sweep probably can't connect with the address Neon gives out.
   This also changes the live API, so review it on its own.
2. Turn on one of the two schedules, not both:
   - GitHub Actions, weekly: uncomment `schedule` in `.github/workflows/cron-decay.yml`.
   - Celery beat, every 6 hours: restore `decay-sweep-6h` in `services/workers/workers/celery_app.py`.
     It only runs where the workers are deployed (`infra/fly/asf-workers.toml`, dormant today).

## Required secrets

| Secret | Where | Purpose |
| --- | --- | --- |
| `CRON_SECRET` | Vercel + GitHub | Auth for `/api/cron/*` on the Next.js app |
| `DATABASE_URL` | Vercel + GitHub | Neon Postgres |
| `GROQ_API_KEY` | Vercel | LLM for consolidation + chat |
| `WEB_BASE_URL` | GitHub | Production URL for manual cron backstop (`https://a-step-forward-waij.vercel.app`) |

Wire Vercel env (including `CRON_SECRET`) via:

```pwsh
gh workflow run wire-vercel-env.yml
```

Never commit secret values.

## Local dry-run

Dream/consolidate cron handlers return `401` without `CRON_SECRET`. Set it in `apps/web/.env.local` and call:

```bash
curl -H "x-cron-secret: $CRON_SECRET" "http://localhost:3000/api/cron/dream-memory?limit=5"
```

## Weekly test reminders (`/api/cron/weekly-gate-due`)

Runs once a day. The same check runs for one learner when they open their dashboard. It only writes to
`notifications` (the bell on the site); nothing is emailed.

- Learners with a teacher: teacher and learner are told the weekly test is overdue (`notified` in the answer).
- Learners without an accepted teacher: only the learner is reminded (`reminded` in the answer). At most one
  reminder in 7 days, and none while the last one for that week is unread, the test was passed or waits for a
  grade, or the plan's end date has passed.
- `limit` applies to each group separately.
- To stop only the second group, remove the two calls to `remindLearnersWithoutTeacher`.

## Grading job (`/api/cron/grade-attempts`)

Two callers use the same endpoint: Vercel once a day (`apps/web/vercel.json`), and
`.github/workflows/cron-grade-attempts.yml`, scheduled every 5 minutes (GitHub skips most of those slots).

- Each run takes up to 8 waiting attempts and grades one open question on each, with the site's AI model.
- The workflow fails on any answer other than 200. `401` means `CRON_SECRET` in GitHub differs from
  `CRON_SECRET` in Vercel, where it is a **shared** variable (Environment Variables, Shared tab).
- The endpoint answers `500` when the queue can't be read, when an attempt can't be loaded or throws,
  or when attempts were waiting and none was graded. In the counts, `busy` means all grading slots
  were taken and `ungraded` means the AI model gave no usable answer.
- Slots left behind by a call the host stopped are freed after 2 minutes without grading activity.
- The key can't be read back: GitHub never shows secrets, and Vercel's copy is a sensitive one. To
  match them again, make a new value, set it in both places, then redeploy.
- Keep `BOOKING_SECRETS_KEY` set in Vercel: without it, `CRON_SECRET` also encrypts the saved booking
  details, and changing it would make them unreadable.
- Don't use `wire-vercel-env.yml` to match the key: it also replaces the database, sign-in and model keys.

Python worker jobs (`workers.jobs.dreaming`, `workers.jobs.decay`) still support `--dry-run` when `DATABASE_URL` is unset — see legacy notes in repo `services/workers/`.
