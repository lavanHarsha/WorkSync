# WorkSync

WorkSync is a workflow automation platform with a visual builder, webhook and scheduled triggers, background execution, and per-attempt traces.

[Open the live demo](https://work-sync-six.vercel.app) · [Local setup](#local-development-setup) · [Connector modes](#connector-modes)

[![CI](https://github.com/lavanHarsha/WorkSync/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/lavanHarsha/WorkSync/actions/workflows/ci.yml)

*45-second workflow-builder GIF goes here.*
<!-- Replace the placeholder above with ![45-second workflow-builder walkthrough](docs/media/workflow-builder.gif) after recording. -->

Select **One-Click Demo Login** to open a one-hour sandbox with sample workflows and run history. The landing page shows a preview while the API starts.

---

## Table of Contents

- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [Core Features](#core-features)
- [Connector Modes](#connector-modes)
- [Database Models & Schemas](#database-models--schemas)
- [Background Queue & Scheduling Architecture](#background-queue--scheduling-architecture)
- [Security & Cryptography](#security--cryptography)
- [API Reference](#api-reference)
- [Environment Variables](#environment-variables)
- [Local Development Setup](#local-development-setup)
- [Deployment Guide](#deployment-guide)
- [Verification & Automated Tests](#verification--automated-tests)

---

## System Architecture

WorkSync follows a decoupled client-server architecture with an asynchronous queue worker pattern:

```
┌─────────────────────────────────────────────────────────────┐
│                       WorkSync Client                       │
│    (React 18 + Vite + Tailwind CSS + Lucide + Context API)  │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTPS / JSON / Cookies
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                    WorkSync API Gateway                     │
│    (Express 4 + TypeScript + Helmet + CORS + Rate Limiter)  │
└──────────────┬───────────────────────────────┬──────────────┘
               │                               │
       Mongoose Documents               BullMQ Enqueue / Schedule
               │                               │
               ▼                               ▼
┌──────────────────────────────┐ ┌─────────────────────────────┐
│      Primary Database        │ │      Queue & Cache          │
│    MongoDB Atlas (Replica)   │ │  Upstash Redis (Serverless) │
│  - Users & Integrations      │ │  - workflow-execution queue │
│  - Workflows & Step Configs  │ │  - Repeatable cron schedules│
│  - Audit Logs & Executions   │ │  - Recurring trigger polls  │
└──────────────────────────────┘ └─────────────┬───────────────┘
                                               │
                                       Job Dispatch
                                               │
                                               ▼
                               ┌──────────────────────────────┐
                               │   Execution Worker Engine    │
                               │  - Variable Interpolation    │
                               │  - Condition Evaluator       │
                               │  - App Integration Clients   │
                               │  - Exponential Backoff Retry │
                               └───────────────┬──────────────┘
                                               │
                               Outbound HTTP Calls / OAuth
                                               │
                                               ▼
                              ┌────────────────────────────────┐
                              │ Third-Party SaaS Ecosystem     │
                              │ (Gmail, Google Sheets, Forms,  │
                              │  Slack, Discord, Teams, GitHub,│
                              │  Notion, Inbound Webhooks)     │
                              └────────────────────────────────┘
```

### Repository Structure
```
WorkSync/
├── frontend/                     # Modern Client SPA
│   ├── public/                   # Static assets & icons
│   ├── src/
│   │   ├── components/           # UI elements (AppIcon, StatusBadge, ExecutionTestModal)
│   │   ├── context/              # AuthContext (JWT, user state, demo login)
│   │   ├── layouts/              # DashboardLayout (Sidebar, topbar, navigation)
│   │   ├── pages/                # Landing, Login, Register, Dashboard, Builder,
│   │   │                         # Workflows, TaskHistory, Apps, Settings
│   │   ├── services/             # Typed API client with auto-refresh & dynamic URL generation
│   │   ├── types/                # Shared TypeScript contracts & interfaces
│   │   ├── App.tsx               # Client routes & protected route wrappers
│   │   └── main.tsx              # React DOM entrypoint
│   ├── vercel.json               # SPA routing rewrite rule for Vercel
│   ├── vite.config.ts            # Vite bundler & development proxy setup
│   └── package.json
│
├── backend/                      # Distributed Node.js / Express API & Worker
│   ├── src/
│   │   ├── controllers/          # Request handlers (auth, workflow, execution, analytics, apps)
│   │   ├── integrations/         # Providers: google, github, notion, triggers, credentials
│   │   ├── middleware/           # authGuard, rateLimiter, requestLogger, errorHandler
│   │   ├── models/               # Mongoose schemas: User, Workflow, Execution, Integration
│   │   ├── queues/               # BullMQ connection & executionQueue management
│   │   ├── routes/               # Express modular route definitions
│   │   ├── services/             # ExecutionEngine, TriggerPoller, SchedulerHelper, DemoService
│   │   ├── utils/                # Crypto (AES-256-GCM), Logger (Pino), Secrets validator
│   │   ├── workers/              # BullMQ ExecutionWorker daemon & repeatable pollers
│   │   └── server.ts             # Server bootstrap, MongoDB connection, graceful shutdown
│   ├── Dockerfile                # Production multi-stage container
│   ├── tsconfig.json             # TypeScript compiler settings
│   └── package.json
│
├── .env.example                  # Master environment variable template
├── docker-compose.yml            # Local containerized orchestration (Mongo + Redis)
└── README.md                     # Comprehensive project documentation
```

---

## Technology Stack

### Frontend
- **Framework**: React 18 with TypeScript
- **Build Tool**: Vite 8
- **Styling**: Tailwind CSS + PostCSS + Autoprefixer
- **Icons**: Lucide React
- **Routing**: React Router DOM 7 with Protected & Guest Routes
- **HTTP Client**: Native Fetch with automatic 401 token refresh interceptor

### Backend API & Workers
- Node.js 24 with TypeScript 5
- **Web Framework**: Express 4
- **Database Layer**: Mongoose 9 (MongoDB ODM)
- **Task Queue & Scheduler**: BullMQ 6 + ioredis 6
- **Logging & Telemetry**: Pino + Pino-HTTP
- **Security**: Helmet, Cookie-Parser, CORS, Express-Rate-Limit, Zod validation
- **Cryptography**: Node.js `crypto` (AES-256-GCM at-rest encryption, HMAC-SHA256 nonces, bcryptjs password hashing)

### Cloud Infrastructure

- MongoDB Atlas M0 and Upstash Redis for hosted storage and queues
- Render free web service for the API and worker, and Vercel Hobby for the frontend
- Docker Compose for local MongoDB and Redis

---

## Core Features

### 1. Visual Workflow Builder (`/workflows/create`, `/workflows/:id/edit`)
- **6-Step Pipeline Designer**:
  1. **Details**: Title, description, and status tags.
  2. **Trigger App**: Gmail, Google Sheets, Google Forms, GitHub, Notion, Webhooks, Cron Schedule.
  3. **Trigger Config**: Filters, polling frequencies, spreadsheet IDs, or auto-generated webhook URLs.
  4. **Action App**: Slack, Gmail, Google Sheets, Discord, MS Teams, Notion, GitHub, Webhook.
  5. **Action Config**: Dynamic message templating using `{{trigger.variable}}` tags.
  6. **Review & Test**: Interactive execution test modal with simulated payload generators.
- **Dynamic Variable Interpolation**: Replaces placeholders like `{{trigger.subject}}`, `{{trigger.sender}}`, `{{trigger.body.url}}` in real-time.
- Conditions gate the action with `contains`, `equals`, `not_contains`, `greater_than`, `less_than`, and `exists`.

### 2. Dual-Engine Execution Pipeline
- `POST /api/workflows/webhook/:webhookId` accepts authenticated events for background dispatch.
- Cron schedules and connector polls feed the same execution queue.
- **Simulated Test Runner**: Safe sandbox execution modal on frontend for verifying workflows without altering live external data.

### 3. Asynchronous BullMQ Execution Queue
- Decouples HTTP request ingestion from heavy third-party API dispatching.
- Retryable failures receive up to three attempts, with backoffs of 2 seconds and 4 seconds. [Queue implementation](backend/QUEUE_IMPLEMENTATION.md#execution-states-and-recovery)
- Configurable job retention (24 hours for completed, 7 days for failed audits).

### 4. Interactive SaaS Dashboard (`/dashboard`)
- Metric telemetry cards: Total Workflows, Active Workflows, Executed Tasks, Failed Tasks, Success Rate %.
- Visual 7-day activity chart illustrating successful vs. failed runs.
- Quick workflow activation controls and recent execution history.

### 5. Audit Logging & Execution History (`/history`)
- The Step Trace Inspector shows measured node durations, redacted input/output diffs, and retry history.
- Seeded demo runs show sample outcomes with timing marked unavailable.

### 6. App Marketplace & OAuth Central (`/apps`)
- Connector setup supports OAuth, incoming webhook URLs, and API credentials according to the provider.
- OAuth callbacks verify state, and integration credentials are encrypted at rest.

## Connector Modes

The tables describe operations implemented in the repository. **Live OAuth** requires a configured OAuth app, provider authorization, and access to the requested resource. **Webhook/API Key** uses signed HTTP, a provider webhook URL, or a provider token or API credential. **Sandbox/Simulated** uses sample or submitted data in the test runner. The demo simulates external actions. Live provider use depends on provider access, quotas, and any provider charges. [Polling adapters](backend/src/integrations/triggers.ts) · [Action dispatch](backend/src/integrations/index.ts) · [OAuth registry](backend/src/integrations/oauth.ts)

### Triggers

| Connector | Mode | Operation |
| --- | --- | --- |
| Gmail | Live OAuth | Poll new inbox email or email with attachments. |
| Google Sheets | Live OAuth | Poll appended rows in a configured sheet. |
| Google Forms | Live OAuth | Poll new form responses. |
| GitHub | Live OAuth | Poll newly opened issues or pull requests in a repository. |
| Notion | Live OAuth | Poll new items in a configured database. |
| Airtable | Webhook/API Key | Poll new records using an Airtable token. |
| Webhooks | Webhook/API Key | Receive JSON over an authenticated HTTP `POST`. |
| WorkSync schedule | Built-in | Run on a UTC cron schedule. |
| Slack | Sandbox/Simulated | Simulate a channel message or mention. |
| Discord | Sandbox/Simulated | Simulate a channel message. |
| Stripe | Sandbox/Simulated | Build and test sample payment or customer events. |
| Microsoft Teams, OpenAI, Telegram, Twilio, Linear, Todoist | Unavailable | No connector trigger is offered. |

The builder also lists Gmail starred email and Google Sheets updated-row options. The live pollers use the inbox and append-only detection described above.

### Actions

| Connector | Mode | Operation |
| --- | --- | --- |
| Gmail | Live OAuth | Send email. |
| Google Sheets | Live OAuth | Append a row. |
| GitHub | Live OAuth | Create an issue. |
| Notion | Live OAuth | Create a database page. |
| Slack | Webhook/API Key | Post to the channel configured by an incoming webhook. |
| Discord | Webhook/API Key | Post a message through a Discord webhook. |
| Microsoft Teams | Webhook/API Key | Post a message through a Teams webhook. |
| Webhooks | Webhook/API Key | Send an HTTP request with configurable headers and body. |
| Airtable | Webhook/API Key | Create a record. |
| OpenAI | Webhook/API Key | Generate text, summarize text, or classify sentiment. |
| Telegram | Webhook/API Key | Send a message using a bot token. |
| Twilio | Webhook/API Key | Send an SMS using Twilio credentials. |
| Stripe | Webhook/API Key | Create a customer. |
| Linear | Webhook/API Key | Create an issue in an authorized team. |
| Todoist | Webhook/API Key | Create a task in the Inbox or an authorized project. |
| Google Forms, WorkSync schedule | Unavailable | No connector action is offered. |

### Connect Linear or Todoist

1. In **Apps**, connect a Linear personal API key or Todoist API token. WorkSync checks read access before saving the encrypted credential.
2. Choose **Create Issue** or **Create Task** in the builder. Load the connected account's teams or projects, or paste the destination ID. A blank Todoist project uses the Inbox.
3. Run a sandbox test to check your payload and interpolation. For a live check, use a test team or project you control and send a signed event to the workflow's WorkSync webhook. The run history records the provider response, retries, and terminal outcome.

Todoist uses a stable command ID for retries of the same run. Linear delivery can repeat if the provider creates an issue before WorkSync loses its response. [Linear API](https://linear.app/developers/graphql) · [Todoist API](https://developer.todoist.com/api/v1/)

---

## Database Models & Schemas

### 1. `User` Model (`backend/src/models/User.ts`)
| Field | Type | Details |
| :--- | :--- | :--- |
| `name` | `String` | Required, trimmed |
| `email` | `String` | Required, unique, indexed, lowercase |
| `password` | `String` | bcrypt hash for regular accounts |
| `refreshTokenHash` | `String` | SHA-256 hash of active refresh token for rotation verification |
| `preferences` | `Object` | Email digests, error alerts, retry toggles |
| `expiresAt` | `Date` | TTL cleanup for a demo account |

### 2. `Workflow` Model (`backend/src/models/Workflow.ts`)
| Field | Type | Details |
| :--- | :--- | :--- |
| `userId` | `ObjectId` | Indexed reference to `User` |
| `name` | `String` | Required workflow display name |
| `enabled` | `Boolean` | Default: `true` |
| `trigger` | `Object` | `app`, `event`, `parameters`, `webhookId` |
| `action` | `Object` | `app`, `action`, `parameters` |
| `conditions` | `Array` | Logical filters: `field`, `operator`, `value` |
| `triggerState` | `Object` | Connector cursor and polling metadata |
| `cursorRevision` | `Number` | Optimistic revision used to guard cursor updates |
| `executionCount` | `Number` | Recorded terminal runs and inline simulations |

### 3. `Execution` Model (`backend/src/models/Execution.ts`)
| Field | Type | Details |
| :--- | :--- | :--- |
| `workflowId` | `ObjectId` | Indexed reference to `Workflow` |
| `userId` | `ObjectId` | Indexed reference to `User` |
| `status` | `String` | `pending`, `queued`, `running`, `retrying`, `succeeded`, `failed`, or `skipped` |
| `triggerData` | `Object` | Sanitized snapshot of the trigger payload |
| `attempts` | `Array` | Attempt journal with step logs, timing, and retry details |
| `clearedAt` | `Date` | Hides a run from history while preserving its deduplication receipt |
| `error` | `String` | Sanitized error message if execution failed |
| `duration` | `Number` | Total runtime in milliseconds |

### 4. `Integration` Model (`backend/src/models/Integration.ts`)
| Field | Type | Details |
| :--- | :--- | :--- |
| `userId` | `ObjectId` | Reference to `User`, unique together with `appId` |
| `appId` | `String` | Connector identifier |
| `authData` | `Object` | Encrypted connector credentials, excluded from API responses |
| `connected` | `Boolean` | Stored connection flag |

---

## Background Queue & Scheduling Architecture

WorkSync uses **BullMQ** over Redis to prevent long-running tasks from locking the Express event loop:

1. **Repeatable Poller (`poll-triggers`)**:
   - Every minute, a background worker sweeps enabled workflows whose triggers require polling (e.g., checking for unread emails in Gmail or newly added rows in Google Sheets).
   - Stores event receipts before advancing the cursor with a revision check.

2. **Cron Scheduler (`scheduleRepeatableJob`)**:
   - Workflows with a `schedule` trigger register UTC cron schedules in BullMQ.

3. **Job Worker (`executionWorker`)**:
   - Workers pick jobs off the queue, pull encrypted credentials from MongoDB, decrypt them in memory, run the interpolation engine, execute outbound API calls, and persist step telemetry back to the database.

MongoDB stores the terminal run and attempt journal independently of Redis job retention. A downstream service can apply an action before a worker loses confirmation, so a retry can repeat external side effects. [Execution states and recovery](backend/QUEUE_IMPLEMENTATION.md#execution-states-and-recovery)

---

## Security & Cryptography

- Connector credentials are encrypted at rest with AES-256-GCM. [Encryption utility](backend/src/utils/crypto.ts)
- Regular accounts use 15-minute access tokens and rotating refresh cookies with a seven-day lifetime. Demo session tokens are capped by the workspace expiry.
- Webhook ingestion verifies HMAC against the raw request body or accepts the workflow's secret header. Login, demo creation, and webhook ingestion have separate rate limits.

---

## API Reference

Run the backend and open `/api/docs` for Swagger UI or `/api/docs/openapi.json` for the generated OpenAPI 3.1 document. [Zod-backed API specification](backend/src/docs/openApi.ts)

### Authentication (`/api/auth`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Register new user account |
| `POST` | `/api/auth/login` | Authenticate user & issue tokens |
| `POST` | `/api/auth/demo` | Create an expiring sandbox with seeded workflows and history |
| `POST` | `/api/auth/refresh` | Rotate refresh token & issue new access token |
| `POST` | `/api/auth/logout` | Invalidate refresh token & clear cookies |
| `GET` | `/api/auth/me` | Fetch authenticated user profile |
| `PUT` | `/api/auth/profile` | Update the display name |
| `PUT` | `/api/auth/password` | Change password with current password verification |
| `PUT` | `/api/auth/preferences` | Update notification preferences |

### Workflows (`/api/workflows`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/workflows` | List workflows with status, search, and sort options |
| `POST` | `/api/workflows` | Create a new workflow |
| `GET` | `/api/workflows/:id` | Get workflow details |
| `PUT` | `/api/workflows/:id` | Update workflow definition |
| `DELETE`| `/api/workflows/:id` | Delete a workflow and archive its execution history |
| `PATCH`| `/api/workflows/:id/toggle` | Toggle enabled/disabled status |
| `POST` | `/api/workflows/:id/duplicate`| Clone an existing workflow |
| `POST` | `/api/workflows/:id/test` | Trigger simulated test execution |
| `POST` | `/api/workflows/webhook/:webhookId` | Public ingestion webhook trigger |

### Execution History (`/api/history`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/history` | List execution logs with status filters |
| `GET` | `/api/history/:id` | Inspect granular execution run details & steps |
| `DELETE`| `/api/history` | Archive execution history and preserve deduplication receipts |

### Analytics & Apps (`/api/analytics`, `/api/apps`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/analytics/stats` | Dashboard statistics & 7-day timeline telemetry |
| `GET` | `/api/apps` | List available apps & connection status |
| `POST` | `/api/apps/:appId/connect` | Store API key / webhook credentials |
| `GET` | `/api/apps/:appId/oauth/start`| Initiate OAuth consent flow |
| `GET` | `/api/apps/:appId/oauth/callback`| OAuth callback with state verification |
| `POST` | `/api/apps/:appId/disconnect` | Disconnect an app in WorkSync |

### System Probe (`/api/health`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Liveness & readiness probe verifying MongoDB and Redis statuses |

---

## Environment Variables

### Backend (`backend/.env`)
```env
PORT=5000
NODE_ENV=production
LOG_LEVEL=info

# Databases (MongoDB Atlas + Upstash Redis)
MONGODB_URI=mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/worksync?retryWrites=true&w=majority
REDIS_URL=rediss://default:<password>@<endpoint>.upstash.io:6379

# Cryptography (64 hex characters = 32 bytes)
ENCRYPTION_KEY=replace_with_64_character_hex_string_generate_using_crypto

# JWT signing secrets
JWT_SECRET=replace_with_random_string_at_least_32_characters
JWT_REFRESH_SECRET=replace_with_random_string_at_least_32_characters

# CORS & Domains (No trailing slashes)
API_PUBLIC_URL=https://your-service.onrender.com
FRONTEND_URL=https://your-project.vercel.app
CORS_ORIGINS=https://your-project.vercel.app

# Optional OAuth Integrations
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
NOTION_CLIENT_ID=
NOTION_CLIENT_SECRET=
```

### Frontend (`frontend/.env`)
```env
VITE_API_URL=/api
```

---

## Local Development Setup

### 1. Clone and install dependencies with Node.js 24
```bash
git clone https://github.com/lavanHarsha/WorkSync.git
cd WorkSync

npm ci
npm ci --prefix backend
npm ci --prefix frontend
```

### 2. Configure the backend and start its dependencies

Copy the [local environment template](.env.example) into `backend/.env` and fill in the local secrets. The frontend uses the Vite API proxy by default. [Optional frontend environment template](frontend/.env.example)

```bash
cp .env.example backend/.env
docker compose up -d --wait mongo redis

# Generate encryption key:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Run Locally (Concurrent)
From the project root:
```bash
# Run backend (port 5000) and frontend (port 5173) simultaneously:
npm run dev
```

Or run each service individually:
```bash
# Backend:
cd backend && npm run dev

# Frontend:
cd frontend && npm run dev
```

---

## Deployment Guide

### 1. Database (MongoDB Atlas M0)

Create a free cluster, configure network access for the backend, and provide a database user scoped to the WorkSync database. Set its connection string as `MONGODB_URI`. [MongoDB Atlas](https://www.mongodb.com/cloud/atlas/register)

### 2. Task Queue (Upstash Redis)
1. Sign up at [Upstash](https://console.upstash.com/) and create a Regional Redis database.
2. Select the **TCP** tab under Connect and copy the `rediss://...` connection URL.

### 3. Backend Deployment (Render.com)
1. In the [Render Dashboard](https://dashboard.render.com/), create a **New Web Service** connected to your repository.
2. Set:
   - **Root Directory**: `backend`
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`
3. Configure `MONGODB_URI`, `REDIS_URL`, a random `JWT_SECRET` of at least 32 bytes, and a 32-byte hex or base64 `ENCRYPTION_KEY`. Keep the existing valid encryption key when upgrading so saved connections remain readable. If you set `JWT_REFRESH_SECRET`, use a separate random secret of at least 32 bytes.
4. Deploy and use the assigned service URL as `API_PUBLIC_URL`. Free instances can sleep, which delays the first backend response.

### 4. Frontend Deployment (Vercel)
1. Import your repository on the [Vercel New Project page](https://vercel.com/new).
2. Set:
   - **Root Directory**: `frontend`
   - **Framework Preset**: `Vite`
3. Point the API rewrite at your assigned Render URL and keep `VITE_API_URL=/api` so browser requests use the frontend origin. [Frontend Vercel configuration](frontend/vercel.json)
4. Deploy and set the backend's `FRONTEND_URL` and `CORS_ORIGINS` to the Vercel URL. [Optional health probe setup](backend/QUEUE_IMPLEMENTATION.md#demo-workspace-and-api-docs)

---

## Verification & Automated Tests

```bash
npm test --prefix backend
node scripts/check-readme-links.mjs
```

The integration suite uses Dockerized MongoDB and Redis. It exercises trigger-to-worker execution, overlapping polls, webhook verification, retry recovery, demo isolation, and trace redaction. Provider reads and outbound HTTP use fixtures. The README check verifies repository files, image paths, and Markdown headings offline. [Run the integration suite](backend/QUEUE_IMPLEMENTATION.md#run-the-integration-suite) · [GitHub Actions workflow](.github/workflows/ci.yml)

The release smoke suite builds the production images locally and tests Nginx routing, Swagger assets, demo isolation, session rotation, and signed webhook delivery through BullMQ. The QA database and Redis run in disposable containers on a separate network. Run the steps from the repository root with Bash. [Release Compose file](qa_automation/compose.release.yml) · [Smoke suite](qa_automation/smoke-release.mjs)

```bash
export WORKSYNC_QA_JWT_SECRET="$(openssl rand -hex 32)"
export WORKSYNC_QA_ENCRYPTION_KEY="$(openssl rand -hex 32)"
docker compose -f qa_automation/compose.release.yml up --build -d --wait
node qa_automation/smoke-release.mjs
docker compose -f qa_automation/compose.release.yml down
```

---

## License

[MIT License](LICENSE)
