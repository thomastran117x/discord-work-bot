# Deployment and operations

[Back to README](../README.md)

## Railway scheduled execution

Railway runs the existing one-shot poller using the same Git-backed SQLite snapshot as manual Actions. No volume, public domain, database service or inbound port is needed.

1. Merge the migration on the default branch. Confirm any old scheduled Actions run has finished; the updated workflow is manual-only.
2. In Railway, create a service from the GitHub repository and select the default branch. Use the existing Dockerfile from the repository root.
3. In the service variables, set the following values (never commit credentials):

| Variable | Value |
| --- | --- |
| `DISCORD_WEBHOOK_URL` | Existing SWE Discord channel webhook |
| `DISCORD_MECHANICAL_WEBHOOK_URL` | Optional separate mechanical engineering channel webhook |
| `GH_TOKEN` | Fine-grained GitHub personal access token for this repository only, Contents read/write; observe organization approval and expiry requirements |
| `STATE_REPOSITORY` | Repository in owner/repo format (e.g. thomastran117x/discord-work-bot) |
| `FIRST_RUN_MODE` | Optional; seed (default) or publish |
| `MAX_NOTIFICATIONS_PER_RUN` | Optional; 25 by default |

4. In service settings, set the start command to `bash scripts/run-job.sh poll`, Cron Schedule to `17 */2 * * *` (every two hours UTC), restart policy Never, and one replica. Do not configure a healthcheck or public domain. Enable automatic deployment from the default branch if desired; wait for CI when supported.
5. Apply settings before starting the service. Trigger a run using Railway's Cron Runs control (or its supported CLI `railway cron run`) and verify logs show acquisition, restore, poll outcome, save and unlock. An empty poll is a successful warning, not an error. Inspect the existing bot-state branch and Discord channel.

The container's ordinary Docker default is still the local long-running scheduler. The Railway start-command override is mandatory. The shared entrypoint bounds polling to 20 minutes, closes out state on ordinary failures, and exits. Railway may skip a scheduled execution if an earlier execution is still active. See [Railway cron documentation](https://docs.railway.com/cron-jobs).

## GitHub Actions (manual fallback)

1. Enable GitHub Actions.
2. Create or reuse the same Discord webhook at **Edit Channel → Integrations → Webhooks**.
3. Add `DISCORD_WEBHOOK_URL` in **Settings → Secrets and variables → Actions → New repository secret**.
4. Open **Actions → Canadian new-grad job bot → Run workflow** on the default branch and select poll or backfill (1–60 days, default 7).

The workflow has no cron trigger. It uses its built-in repository token and the same shared entrypoint, snapshot and lock as Railway; a simultaneous run fails before polling rather than competing for delivery. Use matching first-run and notification-cap settings on both hosts. The independent CI workflow still runs tests.

For a forum or media channel, append `?thread_id=<thread snowflake>` to the webhook URL stored in `DISCORD_WEBHOOK_URL`. Discord requires a thread destination for those channel types; without it, delivery is deferred with API error `220001` and jobs remain pending.

### Workflow modes

| Mode | Description |
| --- | --- |
| `poll` (default) | Normal incremental poll, also used by Railway's schedule. The first successful poll seeds existing matches per source by default. |
| `backfill` | Fetch current matches and queue unsent postings dated within the requested lookback. |

Both manual modes run on the default branch and restore/save SQLite. Manual backfill accepts a whole number of days from 1 to 60 (default 7); Railway and manual poll ignore this input. Both GitHub Actions and the CLI validate the bound. Changing `FIRST_RUN_MODE` later does not replay previously seeded jobs.

### Backfill rules

The lookback is an inclusive rolling UTC window from run start minus X × 24 hours to run start. The bot uses the source-provided normalized posting timestamp (or an earlier known date on a matched alias), not the discovery time, employment start date or last-updated timestamp. Date-only values use midnight UTC. Missing, invalid, future and older dates are not backfilled; newly discovered out-of-window or undated jobs are recorded as seeded to avoid flooding the next poll. A wider later backfill can recover a still-eligible, dated seed record.

Already sent or quarantined jobs are not requeued. Each run observes the live source snapshots rather than recovering historical closed postings. Previously pending jobs outside the window stay pending for normal polling; the current backfill delivery pass selects only pending jobs dated inside the window. The normal 25-message default delivery cap applies per enabled discipline; queued jobs can drain on subsequent normal polls. Because normal polling has no age restriction, its previously queued or newly discovered jobs can include older or undated postings.

Date coverage varies by source. Greenhouse's existing adapter does not expose a posting date (an update timestamp is not a publication date); some community lists have no full publication date. Lever's creation timestamp and other providers' published/released dates are the available source signals and may differ from an original publication date. Unknown dates are skipped rather than guessed; this is a safety limit, not a guarantee of complete historical coverage.

Preview and webhook-test diagnostics are intentionally CLI-only; use `npm run preview` and `npm run test:webhook` locally. The latter sends one labelled example card and does not scrape or write job state.

Set these optional **repository Actions variables** in Settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FIRST_RUN_MODE` | `seed` | Use `publish` to queue existing matches for newly initialized sources |
| `MAX_NOTIFICATIONS_PER_RUN` | `25` | Maximum job notifications per discipline per poll (1–500) |

Source changes are made in the versioned [configuration files](sources.md). The workflow does not automatically forward other local environment variables.

## Local development and self-hosting

Use Node.js 24.x. Copy [`.env.example`](../.env.example) to `.env` and set the webhook secret for delivery modes. Commands run from the repository root.

| Command | Purpose |
| --- | --- |
| `npm test` | Offline Node test suite |
| `npm run preview` | Live source preview; reads saved cooldowns if available, no state writes or webhook |
| `npm run test:webhook` | Send a fictional card; no scraping or state changes |
| `npm run once` | One standard poll |
| `npm run backfill -- 14` | One bounded backfill (1–60 days; omit argument for 7) |
| `npm start` | Poll immediately and every 120 minutes by default |

The long-running process skips overlapping polls. Use only one deployment per state database and Discord destination to avoid competing notification queues.

### Docker

After creating `.env`:

~~~sh
docker compose up -d --build
docker compose logs -f job-bot
docker compose down
~~~

The named volume `job-data` persists SQLite under `/app/data`. Keep `DATABASE_PATH` inside that directory in Docker. The container root filesystem and three source configuration mounts are read-only, Linux capabilities are dropped, and privilege escalation is disabled. Restart the service after editing configuration. No inbound ports are exposed. Do not use `docker compose down -v` unless intentionally resetting state.

### Environment reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_WEBHOOK_URL` | Required for delivery | SWE webhook secret |
| `DISCORD_MECHANICAL_WEBHOOK_URL` | Unset (disabled) | Mechanical webhook secret |
| `DATABASE_PATH` | `./data/jobs.db` | SQLite path; the shared hosted entrypoint uses a temporary path |
| `POLL_INTERVAL_MINUTES` | `120` | Long-running poll interval, 1–1440 |
| `FIRST_RUN_MODE` | `seed` | `seed` or `publish` |
| `MAX_NOTIFICATIONS_PER_RUN` | `25` | Delivery cap per discipline, 1–500 |
| `SIMPLIFY_ENABLED` | `true` | Enable SimplifyJobs |
| `SIMPLIFY_URL` | Upstream JSON URL | Override SimplifyJobs feed |
| `BOARDS_PATH` | `./config/boards.json` | Greenhouse, Lever and Ashby boards |
| `FEEDS_PATH` | `./config/feeds.json` | Optional curated feeds |
| `CAREERS_PATH` | `./config/careers.json` | Workday and Oracle career sources |

## Source retry and rate-limit policy

All configured sources share one read-only HTTP client. Requests must use HTTPS and redirects are rejected so a configured origin cannot redirect the runner to another network destination. Responses are streamed with a 16 MiB decoded-body limit and may contain at most 25,000 raw rows; after filtering historical or inactive data, an adapter may return at most 10,000 jobs per poll. Requests are sequential; minimum start-to-start spacing is one second per hostname, or two seconds for Workday hosts. A request may be attempted up to four times (one initial request and three retries), with a 20-second timeout per attempt.

| Condition | Behaviour |
| --- | --- |
| Network failure, timeout, HTTP 408/425/500/502/503/504 | Exponential waits starting at 2 seconds (2, 4, 8), plus up to 25% jitter |
| HTTP 429 | Slower exponential waits starting at 15 seconds (15, 30, 60), plus jitter |
| Retry-After on retryable response | Honour seconds or HTTP date, never wait less than the header or the backoff |
| Required wait exceeds 60 seconds, or rate-limit attempts exhausted | Defer the affected host; repeated 429s open at least a 30-minute cooldown |
| Permanent HTTP errors, invalid JSON or incompatible schema | Fail without retry |
| Redirect or oversized response | Reject immediately without following or retrying |

An active host cooldown prevents new requests to that host, even across employer boards sharing it. Production cooldowns are saved as hostnames and expiry timestamps in SQLite and restored on later hosted runs. Local preview reads saved cooldowns if a database is available but does not persist new observations; do not repeatedly run previews to probe a throttled provider. Workday has a four-minute per-employer deadline, and Oracle/SmartRecruiters two minutes; deadline cancellation stops both HTTP requests and retry sleeps. These are conservative local limits, not a claim that providers allow this traffic. Disable persistently blocked sources rather than using alternate endpoints or attempting to circumvent restrictions.

### Structured HTTP diagnostics

Each application log is JSON with service, schemaVersion, level, time and event. Poll events carry runId and mode; source HTTP events also carry source, requestId (shared across retries), sourceRequestNumber (actual network attempt count within the source), method, endpoint category, host, status, attempt and durationMs. Filter Railway logs by event or runId. The existing shell-wrapper output and GitHub workflow annotations remain plain text.

- source_http_response: status and diagnostic classification, confidence, evidence, allowlisted Cloudflare headers, MIME type and parsed Retry-After milliseconds.
- source_http_network_error / source_http_body_error: transport or response-read failure.
- source_http_retry / source_http_deferred / source_http_cooldown: retry and suppression decisions.
- poll_started / poll_finished / poll_aborted and source_started / source_fetched / source_failed: lifecycle, counts and duration.

| Classification | Meaning |
| --- | --- |
| cloudflare_challenge | cf-mitigated: challenge; confirmed challenge, underlying rule unknown |
| suspected_cloudflare_challenge | Challenge-specific markers in a bounded response prefix |
| cloudflare_rate_limit | Cloudflare evidence plus error 1015 or rate-limit marker |
| rate_limit_likely | HTTP 429 with Retry-After; not definitive attribution |
| rate_limit_unknown | HTTP 429 without stronger evidence |
| access_denied | HTTP 403 without challenge evidence |
| unexpected_html | HTML returned for a JSON endpoint without challenge evidence |

Confirmed or suspected challenges stop immediately and persist a host cooldown of at least 30 minutes, or longer if Retry-After requests it. Other 429s retain the existing retry policy. No automatic bypass is attempted. A CF-Ray or Server header alone does not establish a challenge. The diagnostic reader inspects at most 8 KiB of a failed or unexpected response, logs only derived evidence, and never logs raw bodies, cookies, full URLs, query strings or search payloads. The prefix can miss markers, so unknown classifications are intentional.

On the next ordinary Railway poll, filter source_http_response for workday_search. Compare sourceRequestNumber, status, classification, cfRay and retryAfterMs. A challenge on request 1 establishes that the current source had not made a preceding request in this run, not that the provider never saw other traffic. If challenges persist, disable the affected source and seek an authorised feed. Do not repeatedly probe a blocked provider. See [Cloudflare challenge response detection](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/) and [error 1015](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1015/).

## State and recovery

Both hosted runners are ephemeral. The shared wrapper creates a temporary Git repository, acquires the exclusive `bot-state-lock` branch, restores `jobs.db` from `bot-state`, runs the one-shot bot, saves a SQLite backup and the search index, then releases the lock. The original state branch is reused; no migration or reset is required. The wrapper saves after ordinary poll failures and skips unchanged snapshots. GitHub Actions uses its built-in contents-write token; Railway uses the scoped service secret. The poll subprocess does not inherit GH_TOKEN.

**Lock recovery:** a failed state save or abrupt termination can leave `bot-state-lock` in place; it deliberately has no automatic expiry. Stop/disable scheduled execution temporarily, confirm no Railway or Actions run is active, review the failed job's delivery and save logs, and only then delete that lock branch (not bot-state) from GitHub. A crash before saving can lose confirmed notification state and cause duplicate delivery on the next run; verify the channel first. A failed state restore releases the acquired lock. A rejected lock acquisition performs no source calls or delivery; retry after the other run finishes.

Do not delete, force-update or manually edit `bot-state`. If restore fails, the workflow aborts rather than silently resetting. Keep a backup if continuity matters. Deleting the branch resets deduplication; already-sent jobs may be published again if using backfill or publish mode.

In a public repository, this branch and its history are public. It contains posting metadata and Discord message IDs, not webhook credentials or full descriptions from the current ingestion pipeline. Do not upload a pre-existing local database that contains private or restricted data. Use a private repository or a private state store if necessary. Preview logs are also public.

Normalized posting fields are bounded before persistence. Discord payloads show the destination hostname and accept only HTTPS application links. Local validation, HTTP 413, and Discord payload error codes `40005` or `50035` identify a permanently invalid job payload; the job is recorded in `delivery_rejections` and later queued jobs continue. Other failures—including forum/media destination error `220001`—remain pending and stop delivery only for the affected discipline so transient outages and webhook, permission, channel or thread configuration problems can be fixed without losing notifications.

## Poll outcomes

A successful empty poll emits a warning (including a GitHub Actions warning annotation) and exits with code 0. Partial source outages also warn and exit with code 0 if delivery succeeds; this does not imply complete coverage. If all sources fail, or a Discord delivery, configuration or database operation fails, one-shot execution exits nonzero. Existing pending notifications can still be processed when sources fail. Invalid notification payloads are quarantined and warned about, rather than blocking the rest of the queue. Local preview uses the same partial-source policy but does not issue an empty-notification warning. State restore and save failures remain fatal.

### Diagnosing low backfill counts

Check `swe_classification` for per-source rejection counts (location, role, seniority/employment, discipline evidence, experience, early-career evidence, invalid rows). For backfill, `backfill_date_breakdown` separates in-window, too-old, missing, malformed and future posting dates per source/category before deduplication. Compare these with `source_complete` for duplicate/seed/requeue counts and `category_delivery_queue` / `poll_complete` for selected and remaining pending jobs. A run that delivers the configured cap but leaves zero pending is not necessarily cap-limited. Provider outages and unavailable posting dates still limit historical coverage.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Green workflow, no Discord messages | Inspect `delivery_queue` and `no_notifications`. Use bounded backfill for recent seeded matches and the local test:webhook command for independent connectivity. |
| Webhook test fails | Confirm repository secret, URL, intended channel, webhook permissions and any Discord API error code. Rotate a deleted or exposed webhook. |
| Source HTTP 429 | Check source_http_retry, source_http_deferred and source_http_cooldown. Honour the logged retry time; disable the affected source if throttling persists. |
| Source HTTP 403 or 404 | Check the provider's public interface, identifier and terms; disable invalid or disallowed sources. |
| Workflow succeeds with warnings | No new notifications, partial source failures/cooldowns or quarantined payloads are non-fatal. Inspect `poll_warning` and source logs for incomplete coverage. |
| Workflow marked failed | All sources failed, Discord delivery failed, or configuration/database/state persistence failed. Inspect `poll_error`, source logs and the state-save step. |
| Rejected count increases | Inspect `notification_rejected`; the posting was quarantined after local payload validation or Discord rejected it as permanently invalid. |
| Duplicates after a runner crash | Check whether the state-save step completed. Discord delivery and state persistence are not atomic. |
| State restore/save fails | Inspect workflow permissions, branch health and Git logs. Do not reset state merely to clear an error. |

Useful structured events: `poll_warning`, `poll_error`, `no_notifications`, `source_http_retry`, `source_http_deferred`, `source_http_cooldown`, `source_complete`, `source_failed`, `delivery_queue`, `notification_sent`, `notification_rejected`, `delivery_deferred`, `poll_complete`, `webhook_test_confirmed` and `webhook_test_failed`.

### Observed deployment issue

In [the Nov 17, 2026 production run](https://github.com/thomastran117/discord-work-bot/actions/runs/44024277333), 13 of 15 sources completed, 19 Discord notifications were delivered, and both Ciena and RBC returned HTTP 429. Nokia returned 70 postings but none passed the classifier. These are run-specific observations, not permanent source health or evidence that all eligible openings were found. Ciena and RBC remain configured; disable them in `config/careers.json` if the rate-limit problem persists.

## Optional /ask service

Deploy a separate always-running Railway service from the same Dockerfile with start command `npm run start:ask`, no cron, public HTTPS networking, and healthcheck `/health`. Do not reuse the poller's secrets. See [interactive search deployment](ask.md).

## Mechanical engineering feed

Create a second channel webhook and set `DISCORD_MECHANICAL_WEBHOOK_URL` on the Railway poller and in Actions secrets. No database reset or new cron service is needed. An unset secret disables mechanical ingestion and delivery (existing records stay intact); previews include both categories. Normal first-run seeding applies independently to mechanical source matches, so use bounded backfill to publish recent dated jobs. Existing records without a category remain SWE, and previously recorded identities are not moved or replayed across channels. Run `npm run test:webhook -- --mechanical` locally for a labelled fictional mechanical card. A failed destination leaves its queue pending while the other can continue; the overall poll still reports a delivery failure. The `/ask` service requires no webhook secrets; redeploy and re-register the updated command to use its category option.

### Mechanical discovery troubleshooting

The Nov 17, 2026 backfills [44225997638](https://github.com/thomastran117x/discord-work-bot/actions/runs/44225997638) and [44226600715](https://github.com/thomastran117x/discord-work-bot/actions/runs/44226600715) each matched 71 SWE and zero mechanical jobs; three Workday sources were rate-limited. This was a discovery issue, not an observed Discord delivery error. Inspect `career_search_complete` for scanned/query candidates, `mechanical_classification` for rejection counts and `category_delivery_queue` for pending selections. `notification_sent` includes the category. Test webhook independently with `npm run test:webhook -- --mechanical`.

Optional `MECHANICAL_FIRST_RUN_MODE=publish` (Railway variable or GitHub Actions repository variable) overrides seeding for newly initialized mechanical sources on a normal poll, leaving SWE seeding unchanged. Set it before the first normal poll of new sources if you want to post currently listed jobs, including undated ones. It does not replay previously seeded jobs or override backfill's 1–60 day reliable publication-date rule. Set it back to `seed` after the initial poll if desired. Already sent jobs remain deduplicated; the per-category delivery cap still applies. Greenhouse does not provide reliable original publication dates, so use normal polling for such listings rather than fabricating dates or deleting state.
