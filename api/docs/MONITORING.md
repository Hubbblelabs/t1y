# Monitoring (Sentry)

Org `teammistake-technologies`, two projects:

| Project     | Covers                                                        |
| ----------- | ------------------------------------------------------------- |
| `t1dpe-api` | The API, the admin website (server + browser), cron jobs      |
| `t1dpe-app` | The Flutter app (Android + iOS): crashes, errors, API failures |

## Priorities

Every event and log carries `priority` and `category` so triage is a filter.

| Priority | Category         | Meaning                                              | Where it shows up |
| -------- | ---------------- | ---------------------------------------------------- | ----------------- |
| **P0**   | `db_down`        | Database unreachable / connection dropped / pool timeout | Issue (fatal) — one issue per outage |
| **P0**   | `internal_error` | Unhandled exception or any 5xx                       | Issue             |
| **P0**   | `api_down`       | App got 502/503/504 from the server                  | Issue (app project) |
| **P0**   | `app_crash`      | Uncaught Dart/Flutter error, native crash, ANR       | Issue (app project) |
| **P1**   | `user_error`     | Deliberate 4xx a person hit (bad input, wrong password, 403, 404, 429) | Log only (`api.client_error`) |
| info     | —                | Every API call (`api.request`) and, in the app, an `api` breadcrumb on each event | Log / breadcrumb |

P1 and info are deliberately **logs, not issues**: logs have their own quota,
so ordinary mistakes can never use up the error allowance that P0 depends on.

## Message format

Every log and issue title reads `[where] what happened: exact error`, never an
event code:

```
[progress]          POST /api/progress → 500: Cannot read properties of undefined
[auth]              POST /api/auth/sign-in/email → 401: Invalid email or password
[signup-questions]  DATABASE DOWN GET /api/signup-questions → 500: Can't reach database server
[QuizTakeScreen]    POST /api/progress → 500: <server message>          (mobile app)
[/admin/participants/:id]  <browser error message>                        (admin website)
```

* **API**: `where` is the service (`quizzes`, `auth`, `admin/participants`…),
  also searchable as the `service` tag/attribute.
* **Mobile app**: `where` is the screen the person was on (the `screen` tag),
  and the endpoint's service is the `service` tag. A crash shows the screens
  visited before it as breadcrumbs. Tabs inside `HomeShell` are not separate
  screens yet, so those report as `HomeShell`.
* **Admin website**: `where` is the page path. Every page opened writes
  `[/admin/participants] page opened`, with the staff member's email.

The app also writes `[App] started` (with OS), `[ScreenName] opened` for each
screen, and `[ScreenName] GET /api/… → 200` for each successful API call, all
with `userEmail` and `userId` so one person's session can be read in order.

## Quota protection

* Errors are never sampled. A flood is throttled instead: after the first P0 of
  a kind, repeats from the same route (30 s) — or the same database outage
  (60 s) — are held back. In the app, 5 minutes per endpoint. **Nothing is
  lost**: every occurrence is still written as a log.
* Traces are sampled at 10 % in production. Session Replay records only when an
  error occurs, and masks all text.
* To cut volume further, set `SENTRY_API_CALL_LOGS=off` on the API (stops the
  per-request info log only; errors are unaffected).
* Data over the plan's quota is dropped by Sentry, so watch usage at
  Settings → Stats.

## Checking Sentry (what to ask / run)

```bash
# What is on fire right now (P0, last 24h)
sentry issue list teammistake-technologies/t1dpe-api --query "priority:P0" --period 24h
sentry issue list teammistake-technologies/t1dpe-app --query "priority:P0" --period 24h

# Database outage only
sentry issue list teammistake-technologies/t1dpe-api --query "category:db_down" --period 7d

# Follow one report: the request id is in the X-Request-Id response header,
# the `api.request_id` tag on app events, and `request_id` on API events/logs.
sentry log list teammistake-technologies/t1dpe-api --period 1h --query "request_id:<id>"
```

## Privacy

Sentry receives no cookies, headers, request/response bodies, query strings,
names or IPs (IP scrubbing is also on at the project level). The only identity
is the account **id and sign-in email**, deliberately, so a person's problem can
be found by the email they give support (`user.email:…`, or the `userEmail` log
attribute) — in both projects. The
settings are pinned by unit tests (`sentry-observability.test.ts`,
`monitoring_test.dart`) — loosening them is a privacy decision.

## Production checklist

### API on Vercel

Nothing is *required* — the DSN is built in and Vercel supplies `VERCEL_ENV` and
the git SHA (used as the Sentry release) automatically. Set these in
Vercel → Project → Settings → Environment Variables:

Set these two in Vercel → Project → Settings → Environment Variables
(Production), then **redeploy** — `NEXT_PUBLIC_*` values are baked in at build
time:

| Variable | Value |
| --- | --- |
| `SENTRY_DSN` | `https://e4515dfd384a3f1d26de7c96ac3810df@o4512544073449472.ingest.us.sentry.io/4512544098549760` |
| `NEXT_PUBLIC_SENTRY_DSN` | the same value (used by the browser) |

They are not secret (a DSN only lets a client *send* events), and the same value
is already the built-in default, so the site reports even if they are missing.
There is no `SENTRY_AUTH_TOKEN`: source-map upload is disabled on purpose, so
stack traces show compiled file names — the error message, the `[service]`
and the user are what matter here.

There is a single environment: everything deployed reports as `production`;
only a developer's `next dev` reports as `development`.

### Flutter app

The DSN is compiled into the app, so a release build reports with no extra
setup. Before building a release:

1. Set `API_BASE_URL` in `app/.env` to the **deployed** API (it must be
   `https://`). A dev value such as `http://127.0.0.1:3000` ships a build that
   cannot reach production.
2. `flutter build apk --release` (as in `app/docs/RUN-ON-ANDROID.md`).

The app reports from installed builds as `environment: production`; a debug run
from the IDE reports as `development`. Native-crash symbol upload is optional
and not set up.

### Sentry

Alert rules (email, at most every 5 minutes) fire on any *new, regressed or
reappeared* issue tagged `priority:P0` in both projects. Not set up yet: an
**uptime monitor** for "the API is down" — it needs the production URL.
