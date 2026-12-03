# Hosting: Vercel + Render (free)

Since December 2026 Cram Club runs on free plans, and nothing is on Vultr any more
([vultr.md](vultr.md) describes the hackathon setup it replaced):

```
Browser ── https://cramclub.study ──▶ Vercel (Hobby)          apps/web: pages, /api/*, Auth0
   │                                   └──▶ Tiger Data Postgres (unchanged)
   │
   └── wss://cramclub-game.onrender.com ──▶ Render (free web service)   apps/game-server (Colyseus)
                             └── POST https://cramclub.study/api/internal/fenwick-chat (signed)
```

| Piece       | Where                                                  | Config                                                                                    |
| ----------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Web app     | Vercel project `cramclub` (root `apps/web`, Node 26)   | env in Vercel; `apps/web/vercel.json` holds the daily cron                                |
| Game server | Render service `cramclub-game`, Docker, free, Virginia | `deploy/Dockerfile.game`; env `GAME_TICKET_SECRET`, `ALLOWED_ORIGINS`, `WEB_INTERNAL_URL` |
| Database    | Tiger Data (as before)                                 | `DATABASE_URL`                                                                            |
| Domain      | Porkbun DNS → Vercel                                   | apex A record and `www` CNAME as Vercel's domain page says                                |

**No file storage for now.** There's no bucket (the user chose not to set up Cloudflare R2), so
`storageUsable()` (lib/storage) is false on Vercel. Cloud lessons are switched off: the "Make a
cloud lesson" form says so, the Librarian makes lessons in-request, and narration plays live.
Uploads must fit in one request (4 MB in all). Lesson files from the Vultr days were not kept. To
turn it all back on, create any S3-compatible bucket (R2's free 10 GB is the obvious one), set
`OBJECT_STORAGE_*` in Vercel (region `auto` for R2), give the bucket a CORS rule for
`https://cramclub.study` (GET, PUT, HEAD; header content-type), and redeploy.

## What changed to make that possible

- **Game server on Render's free plan.** Vercel can't hold WebSockets open, so Colyseus runs on
  Render. A free service sleeps after 15 minutes with no traffic and takes about a minute to wake;
  the title screen pings its `/health` (`wakeGameServer()` in `lib/net/connection.ts`), so it is
  usually up by the time someone walks in. Until it is, the library works alone and the client
  keeps retrying. `PORT` comes from Render; `GAME_SERVER_PORT` still wins locally.
- **No worker process.** On Vercel (`VERCEL` is set, or `LESSON_JOBS=inline`) the web app runs
  lesson jobs itself (`lib/jobs/runner.ts`): a new or retried lesson, a status poll that finds a
  job nobody holds, or the daily cron sends a signed `POST /api/internal/lesson-jobs`, which works
  for 150 s in the background of that request (`after()`, `maxDuration` 300) and chains another
  run if a job is still going. The pipeline's checkpoints make each run pick up where the last
  stopped. Locally, `pnpm dev` still starts the worker process (`LESSON_JOBS` unset, no `VERCEL`).
- **Storage is any S3 bucket, when there is one.** `lib/storage/s3.ts` takes `OBJECT_STORAGE_ENDPOINT`,
  `_BUCKET`, `_ACCESS_KEY`, `_SECRET_KEY`, `_REGION` (`auto` for R2). The old
  `VULTR_OBJECT_STORAGE_*` names still work. Jobs stored as `"vultr"` read as `"s3"`.
- **Uploads over 4 MB skip Vercel.** Vercel refuses request bodies over 4.5 MB. A form whose
  files add up to more than 4 MB asks `POST /api/uploads` for presigned PUT URLs, sends the files
  to the bucket, and posts references instead (`lib/uploads/`). With no bucket that route answers
  413 and the form says files over 4 MB can't be uploaded yet. The notes and PDF routes read them back and
  delete them; the daily cron sweeps any left behind for a day.

## Deploying

Both deploy from GitHub on a push to `library-remake` (Vercel's production branch and Render's
branch), so the web app and the game server stay on the same version (an older game server
disconnects clients that send a message type it doesn't know). Render's build filter only rebuilds
the game server when `apps/game-server/`, `packages/`, `deploy/Dockerfile.game`, the root
`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` or `tsconfig.base.json` change, so web-only
pushes don't restart it and kick everyone out of the library.

By hand: `npx vercel deploy --prod` from the repo root (the Vercel link lives in the root
`.vercel/`; `.vercelignore` keeps the upload to what the web app needs), and Render's **Manual
Deploy** button.

## Environment

Vercel (Production): `DATABASE_URL`, `LEARNER_SECRET`, `EMAIL_HASH_SECRET`, `AUTH0_DOMAIN`,
`AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_SECRET`, `APP_BASE_URL=https://cramclub.study`,
`GAME_TICKET_SECRET`, `GEMINI_API_KEY`, `TINYFISH_API_KEY`, `ELEVENLABS_API_KEY`,
`OBJECT_STORAGE_*` (only with a bucket), `CRON_SECRET`, `NEXT_PUBLIC_GAME_SERVER_URL=wss://GAME_HOST` (inlined at
build time: redeploy after changing it), `ENABLE_EXPERIMENTAL_COREPACK=1` (so Vercel uses the
pnpm in `packageManager`).

Render: `GAME_TICKET_SECRET` (the same value), `ALLOWED_ORIGINS=https://cramclub.study`,
`WEB_INTERNAL_URL=https://cramclub.study`.

## Free-plan limits to know

- Vercel Hobby is for non-commercial use. Functions get 4.5 MB per request and 300 s each.
- Render free: 750 instance hours a month (one always-awake service fits), 512 MB, sleeps when idle.
- Render's free service is public at `cramclub-game.onrender.com`; only `ALLOWED_ORIGINS` may
  open a room from a browser, and joining needs a ticket the web app signs.
