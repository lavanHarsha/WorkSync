# Workflow execution and delivery

Webhook requests, provider polls, and cron ticks create Mongo execution records before dispatching BullMQ jobs. A receipt is uniquely identified by `(userId, workflowId, source, eventKey)` when `eventKey` is a string. Each queued execution uses `run-<Mongo execution ID>` as its BullMQ job ID. Redis carries the run ID and retry offset. The execution record holds encrypted input until the run reaches a terminal state.

## Webhooks and polling

- `POST /api/workflows/webhook/:webhookId` verifies `X-WorkSync-Signature` against the exact accepted JSON request bytes. Clients can also authenticate with `X-WorkSync-Secret`. Compressed JSON requests are rejected. The legacy `?secret=` form remains supported for existing callers. Use the header for new integrations.
- Send an `Idempotency-Key` per delivery. The API returns `202` with `jobs[].executionId` and `jobs[].jobId`. The same key and bytes return the original IDs. The same key with different bytes returns `409`. An authenticated request without a key creates a new execution.
- BullMQ schedules one provider sweep per configured poll interval. Manual polls share the same receipt logic. A poll advances `cursorRevision` and the cursor only after Mongo accepts the batch. A competing cursor change or trigger edit invalidates the old revision. Provider fetch limits and cursor semantics still bound which upstream events a connector can observe.
- Clearing history sets `clearedAt`. History and analytics omit archived records, and the receipt stays in Mongo for deduplication. Deleting a workflow also archives its executions. There is no automatic archival purge in this phase.

## Execution states and recovery

| State | Meaning |
| --- | --- |
| `pending` | Mongo accepted the event. Redis dispatch is due or leased. |
| `queued` | Redis acknowledged the job. The worker has yet to claim the attempt. |
| `running` | A worker atomically claimed the run and opened an attempt entry. |
| `retrying` | A retryable action failed and another attempt is due. |
| `succeeded` | The action completed. |
| `failed` | The action failed permanently, exhausted its attempts, or the worker lost confirmation of its outcome. |
| `skipped` | The condition rejected the event or the workflow was paused or removed before execution. |

At startup and every 30 seconds, the dispatcher leases at most 25 due records per pass with `nextDispatchAt`. An ambiguous Redis write leaves the lease in place for 30 seconds. Redis rejects a duplicate job ID while the original job exists. The dispatcher rechecks acknowledged or interrupted runs after five minutes. It can requeue a missing job for a queued or retrying run. A running job whose outcome cannot be confirmed fails with an explicit reason. The dispatcher uses single-document atomic updates and runs against standalone MongoDB.

Retryable failures receive three total attempts, with 2-second and 4-second exponential delays. Permanent integration failures use BullMQ `UnrecoverableError`. The attempt journal and terminal outcome stay in Mongo after Redis removes the job. Outbound HTTP webhook actions supply the run ID as the default `Idempotency-Key`. The receiver controls whether repeated delivery can repeat the external side effect.

View the authoritative state at `GET /api/history/:id/status` and the attempt journal at `GET /api/history/:id`. Historical records using `success` remain readable. `POST /api/workflows/:id/test` returns its inline execution with HTTP `200`.

## Run the integration suite

From the repository root with Node 24 and Docker running:

```sh
npm ci --prefix backend
docker compose -f compose.integration.yml up -d --wait
npm test --prefix backend
npm run test:integration --prefix backend
docker compose -f compose.integration.yml down
```

The suite uses loopback connections, a fresh Mongo database, and a fresh Redis prefix per suite. GitHub Actions starts disposable MongoDB 7 and Redis 7 service containers and runs both test suites. Provider reads and the outbound HTTP transport use fixtures. The local Compose stack maps Mongo to `27018` and Redis to `6380`.

## Demo workspace and API docs

`POST /api/auth/demo` provisions a one-hour sandbox workspace. Demo documents share an expiry and Mongo TTL indexes clean them up asynchronously. Access and refresh tokens are capped by the same expiry. The demo endpoint allows five new workspaces per IP in ten minutes. Set `ENABLE_DEMO_MODE=false` on the backend to turn off provisioning.

The frontend uses `/api` by default. Keep the Vercel API rewrite pointed at the Render backend for same-origin cookies. The landing page starts a readiness probe, and the demo preview stays available while the API wakes. The scheduled [demo health probe](../.github/workflows/demo-health.yml) runs only when `WORKSYNC_KEEPALIVE_ENABLED=true` is set as a GitHub Actions repository variable. Its scheduled window is 08:07 to 11:57 UTC on weekdays. Manual runs are available independently of the schedule.

Live and simulated steps record measured node durations and redacted field diffs. Each stored diff is capped at 16 KB. Seeded execution history is labeled as sample data with no measured timing. Swagger UI is available at `/api/docs` and the OpenAPI 3.1 document at `/api/docs/openapi.json`.
