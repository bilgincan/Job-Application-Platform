# Job Applications – Technical Documentation

| | |
|---|---|
| **Scope** | Branch `main` as of commit `1018917`, plus the admin dashboard and AI usage limits from `feature/admin-dashboard` |
| **Written** | 2026-12-20 (admin dashboard added the same day) |
| **Repository** | `bilgincan/Job-Application-Platform` |
| **Status** | Type-check clean (server and client); 154 tests in 25 files pass; 98.3 % line coverage |

This document describes the architecture, data model, API, feature internals, security model, testing and
deployment of the application as it exists on `main`. Work that only exists on other branches (for example the
*Job Search* section on `feature/job-search`) is out of scope. The [README](../README.md) is the user-facing
guide; this document is for developers who need to understand, operate or extend the code.

> **Default administrator account**
>
> | | |
> |---|---|
> | Username | `admin` |
> | Password | `$adm23in67` |
> | Email (for login by email) | `admin@job-applications.local` |
>
> The account is created automatically on server start when the database has no admin (see
> [§9.9](#99-administration)). **Change this password right after the first login.** The admin dashboard shows a
> warning until you do, and the server logs one on every start. The credentials can be changed before the first
> start with `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_EMAIL` and `ADMIN_NAME` (see [§5](#5-configuration)).

---

## Contents

1. [Overview](#1-overview)
2. [Architecture](#2-architecture)
3. [Technology stack](#3-technology-stack)
4. [Repository layout](#4-repository-layout)
5. [Configuration](#5-configuration)
6. [Backend](#6-backend)
7. [Data model](#7-data-model)
8. [API reference](#8-api-reference)
9. [Feature internals](#9-feature-internals)
10. [AI (Claude) integration](#10-ai-claude-integration)
11. [Frontend](#11-frontend)
12. [Security](#12-security)
13. [Testing](#13-testing)
14. [Build, run and deploy](#14-build-run-and-deploy)
15. [Known limitations and technical debt](#15-known-limitations-and-technical-debt)
16. [Extending the application](#16-extending-the-application)

---

## 1. Overview

Job Applications is a single-user-per-account web application for running a personal job search. Each user has:

- **About me**: a structured professional profile (work experience, education, projects) plus uploaded CVs and
  cover letters.
- **My Applications**: a tracker for job applications, with a status workflow, salary data and the job
  description.

Optional integrations build on these two areas:

| Feature | What it does | Depends on |
|---|---|---|
| CV import | Reads an uploaded CV and proposes profile entries for review | Anthropic API key |
| GitHub import | Turns public repositories into project entries | GitHub REST API (optional token) |
| Gmail updates | Classifies recent emails and suggests application status changes | Google OAuth client + Anthropic API key |
| Company research | Web research summary for a company, with sources | Anthropic API key with web search enabled |
| Company overview | All of the user's applications to one company | – |
| Document generation | Tailored CV / cover letter PDF from a job description and the profile | Anthropic API key |
| Admin dashboard | User management (add, edit, delete, reset password, impersonate) and an activity log | Admin role |
| AI usage limits | Token usage per user and feature; monthly limits (default per user, total for the app, per-user override) | Admin role to configure |

A core design rule runs through all AI features: **the AI proposes, the user decides.** Nothing the model
produces is written to the user's profile or applications without an explicit user action. The one exception
is generated PDFs, which are saved as new documents but never overwrite anything.

---

## 2. Architecture

### 2.1 Components

```mermaid
flowchart LR
  subgraph Browser
    SPA["Vue 3 SPA<br/>(client/)"]
  end
  subgraph Server["Node.js process (server/)"]
    API["Express 5 API<br/>/api/*"]
    Static["Static file serving<br/>client/dist (production)"]
    Disk[("Upload directory<br/>server/uploads/&lt;userId&gt;/")]
  end
  Mongo[("MongoDB<br/>(Mongoose)")]
  Claude["Anthropic Messages API<br/>(Claude)"]
  Google["Google OAuth +<br/>Gmail API"]
  GitHub["GitHub REST API"]

  SPA -- "JSON over HTTP<br/>Bearer JWT" --> API
  SPA -. "HTML/JS/CSS" .- Static
  API --> Mongo
  API --> Disk
  API --> Claude
  API --> Google
  API --> GitHub
  Google -. "OAuth redirect<br/>/api/gmail/callback" .-> API
```

- The **client** is a static single-page application. It talks only to its own origin under `/api`.
- The **server** is a stateless HTTP API, except for files on local disk and a few in-process locks
  (see [§15](#15-known-limitations-and-technical-debt)). All third-party calls are made from the server, so API
  keys and OAuth secrets never reach the browser.
- **MongoDB** stores all structured data. Binary files (uploads and generated PDFs) live on the server's file
  system, and their metadata is stored in MongoDB.

### 2.2 Runtime topologies

| Mode | Client | API | Origin(s) |
|---|---|---|---|
| Development (`npm run dev`) | Vite dev server on `:5173` with HMR | `node --watch` on `:3000` | Two origins; Vite proxies `/api` → `:3000` |
| Production (`npm run build && npm start`) | Built into `client/dist`, served by Express | Express on `:3000` | One origin |
| Docker (`docker compose up --build`) | Built in the image, served by Express | Container `app` on `:3000` | One origin; MongoDB in container `mongo` |

In production `NODE_ENV=production` enables static serving and a catch-all route that returns `index.html` for
any path not starting with `/api` (see `server/src/app.ts`).

### 2.3 Request lifecycle

1. `cors()` adds permissive CORS headers, then `express.json()` parses JSON bodies (default limit 100 kB).
2. The router for the path prefix runs. Every router except `auth` (partly) and `gmail/callback` starts with
   `router.use(requireAuth)`.
3. `requireAuth` verifies the `Authorization: Bearer <jwt>` header and sets `req.userId` from the token's `sub`.
4. The route handler is wrapped in `asyncHandler(fn, onError?)`. Rejected promises reach Express, and the optional
   `onError` callback can turn domain errors (`LlmError`, `GmailError`) into proper HTTP responses.
5. Unhandled errors end in the global error handler, which logs them and returns `500 {"error":"Internal server error"}`.

Every response body is JSON. Errors always have the shape `{ "error": string, "code"?: string }`.

---

## 3. Technology stack

| Layer | Technology | Version (from `package.json`) | Notes |
|---|---|---|---|
| Language | TypeScript (strict) | ^6.0.3 | Both apps |
| Runtime | Node.js | ≥ 22.18 (`engines`); image uses `node:24-alpine` | The server runs `.ts` directly via type stripping |
| Web framework | Express | ^5.1.0 | Native async error propagation is not relied on; `asyncHandler` is used |
| Database | MongoDB + Mongoose | Mongoose ^9.13.2; `mongo:8` in Compose | |
| Auth | jsonwebtoken, bcryptjs | ^9.0.3, ^3.0.3 | HS256 JWT, bcrypt cost 12 |
| Uploads | multer | ^2.5.0 | Disk storage |
| DOCX text | mammoth | ^1.13.0 | For CV analysis |
| PDF | pdfkit + dejavu-fonts-ttf | ^0.21.0, ^2.37.3 | Unicode-capable embedded font |
| Schemas for AI output | zod | ^4.6.7 | Via `betaZodOutputFormat` |
| AI | `@anthropic-ai/sdk` | ^1.17.0 | Claude Messages API (beta namespace) |
| Frontend | Vue 3 (Composition API, `<script setup>`) | ^3.5.13 | No router or store library |
| Build | Vite + `@vitejs/plugin-vue`, vue-tsc | ^6.3.5, ^5.2.3, ^3.3.14 | |
| Tests | Vitest, `@vitest/coverage-v8`, Supertest, mongodb-memory-server | ^5.1.2, ^7.3.2, ^11.4.0 | |
| Dev tooling | concurrently | ^9.1.2 | Runs client and server together |

---

## 4. Repository layout

The repository is an npm **workspaces** monorepo with two packages, `client` and `server`.

```
.
├── package.json              # workspaces + root scripts (dev, build, start, typecheck, test)
├── Dockerfile                # 3-stage image: client build → server prod deps → runtime
├── docker-compose.yml        # app + mongo, named volumes
├── docker-entrypoint.sh      # generates/persists JWT_SECRET if unset
├── README.md                 # user-facing guide
├── docs/
│   └── TECHNICAL_DOCUMENTATION.md
├── client/                   # Vue 3 SPA
│   ├── index.html            # applies saved theme before first paint
│   ├── vite.config.ts        # dev server :5173, proxy /api → :3000
│   └── src/
│       ├── main.ts, App.vue  # bootstrap, top-level navigation, session restore
│       ├── api.ts            # typed HTTP client for every endpoint
│       ├── auth.ts           # reactive session state (token in localStorage)
│       ├── theme.ts          # light / dark / system theme
│       ├── types.ts          # API response types
│       ├── fields.ts         # form field model used by EntryForm
│       ├── sections.ts       # UI config for profile sections
│       ├── applications.ts   # UI config + formatting for applications
│       ├── style.css         # global styles, CSS variables per theme
│       └── components/       # 12 single-file components (see §11)
└── server/                   # Express API
    ├── .env.example
    ├── vitest.config.ts      # coverage thresholds 60 %
    ├── src/
    │   ├── index.ts          # connect DB, listen
    │   ├── app.ts            # Express app: middleware, routers, static, error handler
    │   ├── config.ts         # all environment configuration
    │   ├── db.ts             # mongoose.connect
    │   ├── middleware/       # requireAuth, asyncHandler
    │   ├── models/           # Mongoose models + field definitions (sections.ts)
    │   ├── routes/           # one router per resource
    │   ├── services/         # integrations and pure logic (Gmail, GitHub, PDF, crypto, matching)
    │   ├── llm/              # everything that calls Claude
    │   └── types/express.d.ts# adds req.userId
    └── test/
        ├── globalSetup.ts    # one in-memory MongoDB per run
        ├── setup.ts          # test environment variables
        ├── helpers.ts        # useTestDb, api(), registerUser, jsonResponse
        ├── unit/             # 15 files
        └── routes/           # 10 files
```

Source size on `main`: about 2,600 lines of server TypeScript, 2,500 lines of client code (TypeScript, Vue and CSS) and 1,500 lines of tests.

---

## 5. Configuration

All server configuration is read once, at import time, in `server/src/config.ts`. With
`node --env-file-if-exists=.env`, Node loads `server/.env` when it exists. The server **exits on startup if
`JWT_SECRET` is missing.**

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/vue-node-app` | MongoDB connection string |
| `JWT_SECRET` | – (required) | Signs JWTs and Gmail OAuth `state`, and derives the token-encryption key |
| `JWT_EXPIRES_IN` | `7d` | Session token lifetime |
| `UPLOAD_DIR` | `uploads` (relative to `server/`) | Root directory for stored files |
| `ADMIN_USERNAME` | `admin` | Username of the default admin created on first start |
| `ADMIN_PASSWORD` | `$adm23in67` | Initial password of the default admin. In `.env` files put it in single quotes; in Compose files write `$$` for `$` |
| `ADMIN_EMAIL` | `admin@job-applications.local` | Email of the default admin |
| `ADMIN_NAME` | `Administrator` | Display name of the default admin |
| `ANTHROPIC_API_KEY` | empty → AI disabled | Claude API key |
| `LLM_MODEL` | `claude-opus-5-5` | Model for all AI calls |
| `LLM_EFFORT` | `medium` | Reasoning effort for CV analysis, document generation and research |
| `LLM_EMAIL_EFFORT` | `low` | Effort for email classification |
| `GITHUB_TOKEN` | empty | Optional; raises the GitHub limit from 60 to 5,000 requests/hour |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty → Gmail disabled | Google OAuth client |
| `GOOGLE_REDIRECT_URI` | `http://localhost:<PORT>/api/gmail/callback` | Must match the Google Cloud console |
| `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`, `GOOGLE_REVOKE_URL`, `GMAIL_API_URL` | Google endpoints | Overridable only so tests can use fakes |
| `GMAIL_SYNC_DAYS` | `30` | How far back the first sync looks |
| `GMAIL_MAX_PER_SYNC` | `200` | Emails classified per sync request |
| `CLIENT_URL` | `http://localhost:5173` in development, empty in production | Where the OAuth callback sends the browser |
| `NODE_ENV` | – | `production` enables static client serving |

Feature availability is decided at runtime from configuration:

- `llmConfigured()` → `Boolean(ANTHROPIC_API_KEY)`
- `gmailConfigured()` → client ID and client secret are both set

The client finds out through `GET /api/llm/status` and `GET /api/gmail/status`, and disables or explains
features accordingly. The key itself is never sent.

---

## 6. Backend

### 6.1 Module responsibilities

| Directory | Responsibility | Rule of thumb |
|---|---|---|
| `routes/` | HTTP: input parsing, ownership checks, response shaping | Thin. Calls services and LLM modules |
| `models/` | Mongoose schemas, `toJSON` transforms, field definitions | `toJSON` strips `_id`→`id`, `__v`, `user` and internal fields |
| `services/` | Integrations and deterministic logic | No Express types |
| `llm/` | Prompting, structured output schemas, response checks | Throw `LlmError` for user-facing failures |
| `middleware/` | `requireAuth`, `asyncHandler` | |

### 6.2 Error handling conventions

| Error class | Defined in | Mapped to HTTP by |
|---|---|---|
| `LlmError(message, status)` | `llm/client.ts` | `respondLlmError` → `{error}` with `status` |
| SDK errors (`Anthropic.*Error`) | SDK | `toLlmError()` translates them into `LlmError`: invalid key → 503, rate limit → 429, bad request → 400, connection → 502, … |
| `GmailError(message, status, code)` | `services/gmail.ts` | `respondError` in `routes/gmail.ts` → `{error, code}` |
| `GithubError(message, status)` | `services/github.ts` | Caught inline in `routes/profile.ts` |
| Anything else | – | Global handler → 500 |

The `code: "reconnect"` value on Gmail errors tells the client to offer reconnecting.

### 6.3 Input validation

Validation is declarative. `models/sections.ts` defines **field definitions** (`FieldDef`) for each profile
section, and `models/Application.ts` defines `APPLICATION_FIELDS`. `cleanFields(defs, body)`:

- copies **only** the declared keys (a whitelist), trims strings and applies defaults;
- enforces `required`, `max` length, `enum`, `maxValue`, and these types:

| Type | Accepted format |
|---|---|
| `month` | `YYYY-MM` |
| `date` | `YYYY-MM-DD` |
| `url` | `^https?://\S+$` |
| `number` | finite and ≥ 0; empty → `null` |
| `tags` | array or comma-separated string → de-duplicated, at most 50 items |

- checks that `endDate ≥ startDate` when both are set;
- returns `{ data }` or `{ error }` (first error only).

The same definitions build the Mongoose sub-schemas for profile entries (`schemaFor()` in `models/Profile.ts`).
The database shape and the API validation therefore cannot drift apart. The client mirrors these fields in
`client/src/sections.ts` and `client/src/applications.ts` for forms; that copy is maintained by hand.

### 6.4 Concurrency guards

Two operations are long-running and expensive, so each allows only one run per user at a time, using in-memory
`Set`s:

| Operation | Lock key | Conflict response |
|---|---|---|
| Gmail sync (`POST /api/gmail/sync`) | `userId` | `409 A sync is already running.` |
| Company research (`POST /api/companies/research`) | `userId:normalizedCompany` | `409 Research for this company is already running.` |

These locks only work within a single Node process (see [§15](#15-known-limitations-and-technical-debt)).

---

## 7. Data model

Eleven collections. Every document except `User`, `AuditLog`, `AppSettings` and `Lock` carries a `user` reference, and **every
query in the user-facing routes filters by `user: req.userId`**. This is the tenancy boundary. Only the admin
routes ([§8.8](#88-admin-routesadmints)) work across users.

```mermaid
erDiagram
  USER ||--o| PROFILE : has
  USER ||--o{ APPLICATION : tracks
  USER ||--o{ DOCUMENT : owns
  USER ||--o| GMAIL_CONNECTION : connects
  USER ||--o{ EMAIL_MESSAGE : "analyzed mail"
  USER ||--o{ COMPANY_PROFILE : "research cache"
  APPLICATION |o--o{ DOCUMENT : "generated for"
  APPLICATION |o--o{ EMAIL_MESSAGE : "applied to"
  PROFILE ||--|{ EXPERIENCE : embeds
  PROFILE ||--|{ EDUCATION : embeds
  PROFILE ||--|{ PROJECT : embeds
  USER |o--o{ AUDIT_LOG : "acts / is target"
  USER ||--o{ LLM_USAGE : "AI calls"
```

### 7.1 `users` (`models/User.ts`)

| Field | Type | Notes |
|---|---|---|
| `name` | String, required, ≤ 100 | |
| `email` | String, required, **unique**, lowercased | |
| `username` | String, optional, **unique (sparse)**, lowercased | 3–30 characters `[a-z0-9._-]`; lets the user log in without the email (the default admin is `admin`) |
| `password` | String, required, ≥ 8, `select: false` | bcrypt hash (cost 12), hashed in a `pre('save')` hook |
| `role` | enum `user` (default), `admin` | |
| `tokenVersion` | Number, default 0 | Copied into every session token as `ver`. Incrementing it ends all of the user's sessions (password reset, role change) |
| `lastLoginAt` | Date or `null` | Set on each successful login |
| `deletedAt` | Date or `null` | Set when an admin deletes the account. The account is hidden and can't sign in; the document is removed once its data is purged ([§9.9](#99-administration)) |
| `llmLimitMode` | enum `default` (default), `custom`, `unlimited` | Which monthly AI token limit applies, see [§9.10](#910-ai-usage-and-limits) |
| `llmMonthlyLimit` | Number or `null` | Tokens per month when the mode is `custom` (0 = AI off for this user) |
| `createdAt`, `updatedAt` | Date | timestamps |

`toPublic()` returns `{ id, name, email, username, role, createdAt }`. The password hash is never returned.
Registration always creates a `user`; a `role` in the request body is ignored.

### 7.2 `profiles` (`models/Profile.ts`)

One per user (`user` is unique). It is created lazily by an upsert on first access (`getProfile()` in
`routes/profile.ts`).

| Field | Type |
|---|---|
| `headline` | String ≤ 200 |
| `summary` | String ≤ 5000 |
| `githubUsername` | String ≤ 39 (set by GitHub preview) |
| `experiences[]` | Embedded: `company*`, `title*`, `location`, `employmentType`, `startDate*` (month), `endDate` (month, empty = current), `description` |
| `education[]` | Embedded: `school*`, `degree*`, `field`, `location`, `startDate`, `endDate`, `grade`, `description` |
| `projects[]` | Embedded: `name*`, `role`, `url`, `technologies[]`, `startDate`, `endDate`, `description` |

\* required. Embedded entries have their own `_id` (exposed as `id`) and timestamps. The API returns entries
sorted with ongoing entries first, then newest end date, then newest start date.

### 7.3 `applications` (`models/Application.ts`)

| Field | Type | Notes |
|---|---|---|
| `company` | String, required | |
| `position`, `location` | String | |
| `status` | enum | `to_apply` (default), `applied`, `interviewing`, `offer`, `accepted`, `rejected`, `withdrawn` |
| `jobUrl` | String (http/s) | |
| `appliedDate`, `expectedStartDate` | String `YYYY-MM-DD` | Stored as strings to avoid time zone shifts |
| `currency` | enum | EUR (default), USD, GBP, CHF, TRY, SEK, NOK, DKK, PLN, CAD, AUD |
| `salaryExpectation`, `salaryOffered` | Number or `null` | Yearly gross, ≤ 1e9 |
| `jobDescription` | String ≤ 20,000 | |
| `notes` | String ≤ 5,000 | Gmail updates append dated lines here |

Index: `{ user: 1 }`.

### 7.4 `documents` (`models/Document.ts`)

| Field | Type | Notes |
|---|---|---|
| `type` | enum `cv`, `cover_letter` | |
| `label` | String ≤ 200 | User-editable display name |
| `originalName` | String | Upload name (UTF-8 restored from multer's latin1) |
| `storedName` | String | Random UUID file name on disk; **never returned** by the API |
| `mimeType`, `size` | String, Number | |
| `generated` | Boolean | `true` for AI-generated PDFs |
| `application` | ObjectId or `null` | Application the PDF was generated for |
| `company` | String | For generated documents |

Files are stored at `<UPLOAD_DIR>/<userId>/<storedName>`. Index: `{ user: 1 }`.

### 7.5 `gmailconnections` (`models/GmailConnection.ts`)

One per user (`user` is unique): `email` (the Gmail address), `refreshTokenEnc` (AES-256-GCM, see [§12](#12-security))
and `lastSyncAt` (the start of the last *complete* sync).

### 7.6 `emailmessages` (`models/EmailMessage.ts`)

One document per analyzed Gmail message.

- Fields `gmailId` and `relevant` are always set.
- **Irrelevant mail** stores nothing else: no subject, sender or content. It only exists so the message is not
  analyzed again.
- **Relevant mail** also stores `threadId`, `from`, `subject`, `receivedAt`, `category`, `company`, `position`,
  `summary`, `eventDate`, `status` (`pending` / `applied` / `dismissed`) and `application` (the application it was
  applied to).

Indexes: unique `{ user, gmailId }`; `{ user, relevant, status, receivedAt: -1 }`.

### 7.7 `companyprofiles` (`models/CompanyProfile.ts`)

Research cache. Fields: `key` (normalized company name), `name`, `info` (Mixed, the structured research result),
`sources[] {url, title}`, `model` and `researchedAt`. Unique index `{ user, key }`, so there is one cached profile
per company spelling family.


### 7.8 `auditlogs` (`models/AuditLog.ts`)

One document per administrative action:
- `actor`: the admin's id, or `null` for the system; `actorName`;
- `action`: `user.create`, `user.update`, `user.delete`, `user.reset_password`, `user.impersonate` or `admin.seed`;
- `target`: the user's id; `targetName`: "Name <email>", copied so entries stay readable after the user is deleted;
- `details` and `createdAt`.

Passwords are never logged. Index: `{ createdAt: -1 }`. Since the AI limits were added, the actions also include
`user.llm_limit` and `llm.settings`.

### 7.9 `llmusages` (`models/LlmUsage.ts`)

One document per Claude API call:
- `user`: who is charged; `impersonator`: the admin, if the call happened during impersonation;
- `feature`: `cv_analysis`, `document_generation`, `email_classification` or `company_research`;
- `model`, `inputTokens` (including cache reads and writes), `outputTokens`, `totalTokens` (input + output),
  `webSearches` and `createdAt`.

Indexes: `{ user: 1, createdAt: -1 }`, `{ createdAt: -1 }`. Usage is summed with aggregation per calendar month.

### 7.10 `appsettings` (`models/AppSettings.ts`)

App-wide settings, one document per `key` (unique). The `llm` document holds `defaultUserMonthlyLimit` and
`totalMonthlyLimit` (Number, or `null` for no limit).

### 7.11 `locks` (`models/Lock.ts`)

Named locks for `services/locks.ts`: `key` (unique), `owner` and `lockedUntil`. Locks expire after 15 seconds,
so a crashed process can't block others. Used as `admin-membership` around admin role changes and deletions.

---

## 8. API reference

Base path `/api`. Unless marked *public*, endpoints need `Authorization: Bearer <token>`. Resources owned by
another user, and malformed ObjectIds, return **404** rather than 403, so the existence of other users' data is
not revealed.

### 8.1 System

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/health` | public | `{status:"ok", db:"connected"\|"disconnected", time}` |
| GET | `/llm/status` | public | `{configured:boolean, model}` |
| GET | `/llm/usage` | ✓ | The signed-in user's AI usage this month: `{month, resetsAt, used, limit, remaining, blocked, blockedBy, byFeature}` |

### 8.2 Auth (`routes/auth.ts`)

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| POST | `/auth/register` | `{name, email, password}` | `201 {token, user}` | 400 validation (name, email format, password < 8); 409 email exists |
| POST | `/auth/login` | `{login, password}`; `login` is an email or a username (`email` is still accepted for older clients) | `200 {token, user}` | 400 missing; 401 `Invalid login or password` (same message for an unknown account) |
| GET | `/auth/me` | – | `{user, impersonator}`; `impersonator` is `{id, name}` of the admin during impersonation, else `null` | 401 |

### 8.3 Profile (`routes/profile.ts`)

`:section` is one of `experiences`, `education` or `projects`; any other value returns 404.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/profile` | – | Profile (created if missing), entries sorted |
| PUT | `/profile` | `{headline, summary}` | Profile |
| POST | `/profile/:section` | Entry fields | `201` created entry |
| PUT | `/profile/:section/:entryId` | Entry fields (full replace) | Entry |
| DELETE | `/profile/:section/:entryId` | – | `204` |
| POST | `/profile/import` | `{mode:"append"\|"replace", headline?, summary?, experiences?, education?, projects?}` | `{profile, imported:{section:n}, skipped}` |
| POST | `/profile/github/preview` | `{github}` (username or link) | `{user, repos:[{project, meta}]}`. Nothing is saved except `githubUsername` |

Notes on `/profile/import`: at most 100 entries per section are read; invalid entries are skipped and counted,
not rejected; `replace` only overwrites the sections included in the body.

### 8.4 Applications (`routes/applications.ts`)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/applications` | – | All of the user's applications, newest `updatedAt` first |
| GET | `/applications/:id` | – | Application |
| POST | `/applications` | Application fields | `201` Application |
| PUT | `/applications/:id` | Application fields (**full replace**: omitted fields reset to defaults) | Application |
| PATCH | `/applications/:id/status` | `{status}` | Application |
| DELETE | `/applications/:id` | – | `204` |

### 8.5 Documents (`routes/documents.ts`)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/documents` | – | Documents, newest first |
| POST | `/documents` | multipart: `file`, `type`, `label?` | `201` Document. Allowed types: PDF, DOC, DOCX, ODT, TXT; ≤ 10 MB |
| PATCH | `/documents/:id` | `{label?, type?}` | Document |
| GET | `/documents/:id/file` | `?download` for an attachment | File, `inline` by default |
| DELETE | `/documents/:id` | – | `204`; also deletes the file |
| POST | `/documents/:id/analyze` | – | `{proposal, skipped, model, usage, document}`. AI; nothing is saved |
| POST | `/documents/generate` | `{type, jobDescription (≥ 50 chars), company?, position?, applicationId?}` | `201` Document (a generated PDF) |

### 8.6 Companies (`routes/companies.ts`)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/companies?name=` | – | `{name, applications[], byStatus, profile\|null, aiConfigured}` |
| POST | `/companies/research` | `{name, applicationId?}` | `{profile, usage, searches}`; 409 while running |

### 8.7 Gmail (`routes/gmail.ts`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/gmail/status` | ✓ | `{configured, aiConfigured, connected, email, lastSyncAt, pending}` |
| GET | `/gmail/connect` | ✓ | `{url}`: the Google consent URL with a signed `state`; 503 if not configured |
| GET | `/gmail/callback` | public | OAuth redirect target. Always redirects to `CLIENT_URL/#/applications?gmail=connected\|error&reason=…` |
| POST | `/gmail/disconnect` | ✓ | `{deleteData?}`. Revokes the token at Google and removes the connection |
| POST | `/gmail/sync` | ✓ | `{scanned, relevant, discarded, remaining, usage}` |
| GET | `/gmail/events?status=pending\|applied\|dismissed` | ✓ | Relevant emails (≤ 200, oldest first), with a computed `suggestion` for pending ones |
| POST | `/gmail/events/:id/apply` | ✓ | Applies the suggestion: `{ok, action, application}`; 409 if already handled |
| POST | `/gmail/events/:id/dismiss` | ✓ | `{ok}` |

### 8.8 Admin (`routes/admin.ts`)

All routes need an admin session (`requireAuth` + `requireAdmin`). Non-admins get 403. An impersonation session is
never treated as admin, even when the impersonated user is an admin.

| Method | Path | Body | Response / rules |
|---|---|---|---|
| GET | `/admin/status` | – | `{usingDefaultPassword, users, admins}` |
| GET | `/admin/users?q=` | – | Up to 500 users, newest first, each with `lastLoginAt`, `applications`, `documents`, `gmailConnected`, `isSelf`. `q` searches name, email and username (case-insensitive, regex-escaped) |
| POST | `/admin/users` | `{name, email, username?, role?, password?}` | `201 {user, generatedPassword?}`. Without `password`, a random 14-character password is generated and returned once. 409 for a duplicate email or username |
| PATCH | `/admin/users/:id` | Any of `{name, email, username, role}` (`username: ""` removes it) | `{user}`. A role change ends the user's sessions. You can't remove your own admin role |
| POST | `/admin/users/:id/reset-password` | `{password?}` | `{ok, generatedPassword?, token?}`. Ends all of the user's sessions. For your own account a fresh `token` is returned so you stay signed in |
| DELETE | `/admin/users/:id` | – | `204`. Deletes the account and **all** its data (profile, applications, documents and files, emails, Gmail connection with token revocation, research cache). Its sessions end at once; the purge finishes in the background after the user's running requests end. You can't delete yourself or the last admin |
| POST | `/admin/users/:id/impersonate` | – | `{token, user}`: a 1-hour session as that user. Not allowed for yourself or other admins |
| GET | `/admin/audit` | – | The last 100 activity log entries |
| GET | `/admin/llm/settings` | – | `{defaultUserMonthlyLimit, totalMonthlyLimit}` |
| PUT | `/admin/llm/settings` | `{defaultUserMonthlyLimit, totalMonthlyLimit}` (whole numbers ≥ 0; `null` or `""` = no limit) | The saved settings |
| GET | `/admin/llm/usage?month=YYYY-MM` | – | Usage for a month (default: current): `total`, `byFeature[]`, `users[]` (tokens, input/output, requests, web searches, effective `limit`, `limitSource`, `limitMode`, `customLimit`), `settings`, `resetsAt` |
| PUT | `/admin/users/:id/llm-limit` | `{mode: "default"\|"custom"\|"unlimited", tokens?}` | `{limitMode, customLimit}`. `tokens` is required for `custom` |

> The README's API table lists every endpoint in §8.1–8.7 except `GET /api/applications/:id`.

---

## 9. Feature internals

### 9.1 Profile and manual editing

Forms are driven by configuration. `EntryForm.vue` renders any list of `FieldConfig`, and each section's
`fields` and card rendering are defined in `client/src/sections.ts`. The server validates the same keys with
`cleanEntry()`. An "ongoing" checkbox (for example "I currently work here") clears `endDate` on submit.

### 9.2 Uploads and file serving

- `multer.diskStorage` writes directly to `<UPLOAD_DIR>/<userId>/` with a random `UUID + extension` name. The
  client-supplied name is only kept in MongoDB.
- `fileFilter` whitelists MIME types, and `limits` enforce 10 MB and one file. Errors become `400 {error}`.
- If the database insert fails after the file was written, the file is deleted.
- `GET /:id/file` sets `Content-Type` from the stored MIME type and `Content-Disposition` to `inline` (default) or
  `attachment` (`?download`), with an RFC 5987 encoded file name.
- The browser cannot use a plain link, because the endpoint needs the `Authorization` header. The client therefore
  fetches a `Blob` and opens or downloads an object URL.

### 9.3 CV analysis (`llm/cvAnalyzer.ts`, `POST /documents/:id/analyze`)

1. File → Claude content block:
   - **PDF** is sent natively as a base64 `document` block, so Claude sees the layout.
   - **DOCX** is converted to text with mammoth.
   - **TXT** is read as UTF-8.
   - DOC and ODT can be uploaded but **cannot be analyzed**; the UI only offers analysis for the three types above.
2. A structured-output request (`CvProfileSchema`, zod) returns headline, summary and the three sections in the
   profile's own field names.
3. `repairAiEntry()` fixes common model slips field by field: `2018` → `2018-01`, invalid months → `''`, an end
   date before the start date → `''`, and non-http URLs → `''`.
4. Every entry then goes through `cleanEntry()`, the same validation as manual input. Failures are counted as
   `skipped`.
5. The response is a **proposal**. The client shows checkboxes, and the user imports a selection via
   `POST /profile/import` (append or replace).

### 9.4 GitHub import (`services/github.ts`)

- `parseGithubUsername()` accepts `octocat`, `@octocat`, `github.com/octocat` or any `github.com/...` URL. It
  validates GitHub's username grammar, rejects reserved paths, and only accepts the host `github.com` or
  `www.github.com`.
- `fetchGithubRepos()` calls `/users/:u` and `/users/:u/repos?type=owner&sort=pushed`, reading up to 3 pages
  (300 repos).
- Repo → project mapping:
  - `technologies` = language plus topics.
  - `description` = the repo description, plus a "Live:" line if a homepage is set.
  - `role` = `Author`, or `Contributor (fork)` for forks.
  - `startDate` = the creation month.
  - `endDate` = empty if pushed within ~6 months and not archived, otherwise the last push month.
- Error mapping: 404 → "No GitHub user…", and a rate limit (403/429 with `x-ratelimit-remaining: 0`) → 429 with
  minutes until reset.
- The preview flags repos whose URL is already in the profile. The client preselects own, active repos that are
  not the profile README repo and not already added. Import goes through `/profile/import` with `mode: append`.

### 9.5 Company names (`services/companyNames.ts`)

`normalizeCompany()` turns spelling variants into one key:
- lowercases the name and strips accents (NFKD);
- collapses dotted abbreviations (`S.A.` → `sa`);
- turns `&` into `and` and other punctuation into spaces;
- removes legal suffixes (`gmbh`, `ag`, `inc`, `ltd`, `bv`, `sa`, `spa`, …).

`sameCompany(a, b)` is true when the normalized names are equal, or when the shorter one (at least 3 characters)
appears as a **whole word** in the longer one. So "Acme" matches "Acme Logistics" but not "Acmeco". This function
is used by the company overview, the research cache key and Gmail matching.

### 9.6 Company research (`llm/companyResearch.ts`)

Research runs in two calls, because web search answers carry citations and those cannot be combined with
structured output in one request:

1. **Research call:** the server-side `web_search_20260209` tool (`max_uses: 8`) gathers information and Claude
   writes notes. If the API returns `stop_reason: "pause_turn"`, the conversation is resumed, up to 3 times.
   Search errors are collected so a failure can be explained ("web search error: …").
2. **Structuring call:** no tools, effort `low`, structured output (`CompanyInfoSchema`). It turns the notes into
   these fields: overview, industry, headquarters, founded, size, website, products, recent news, culture,
   talking points and caveats.

**Sources are never taken from model-written text.** They come from the `citations` on text blocks, falling back
to `web_search_result` URLs, with at most 10. `website` is cleared if it isn't an http(s) URL, and `recentNews`
is capped at 5. The application's position, location and job URL, if given, are passed along to tell same-named
companies apart. Results are upserted into `companyprofiles`.

### 9.7 Document generation (`llm/documentGenerator.ts`, `services/pdf.ts`)

```mermaid
sequenceDiagram
  participant C as Client (application form)
  participant R as POST /documents/generate
  participant G as documentGenerator
  participant L as Claude
  participant P as pdf.ts
  C->>R: type, jobDescription, company, position, applicationId?
  R->>G: job + profile (+ entry ids) + user name
  G->>L: structured output request (CvSchema / CoverLetterSchema)
  L-->>G: selection by entry id + tailored text
  G-->>R: content
  R->>R: resolveCv(): join ids with real profile entries, drop unknown ids
  R->>P: renderCvPdf / renderCoverLetterPdf
  P-->>R: PDF buffer
  R->>R: write file, create Document {generated:true}
  R-->>C: 201 Document
```

**Factual safety by design:**
- Claude never writes employers, titles, schools, degrees, dates or links into the document. It returns entry
  **ids** with tailored bullet points, and `resolveCv()` fills in the real values from the profile.
- Unknown or duplicate ids are dropped. Bullet counts are capped (6 per experience, 4 per project).
- The system prompt forbids inventing skills, numbers or achievements, and tells the model to treat the job
  description as data.
- The user's email address is not sent to the model.

**Language:** the document is written in the job description's language. The model also returns localized
section headings and the word for "Present". `localeFor(language)` maps the language to a date locale, so a German
CV shows "Apr. 2021 – heute".

**PDF layout (pdfkit):**
- A4 with 54 pt margins.
- DejaVu Sans regular, bold and oblique are embedded, which covers all Latin-script languages, including Turkish
  and Polish.
- Section headings have rules under them; entry headers have the period right-aligned.
- `ensureSpace()` keeps an entry header together with its first lines across page breaks.
- Wrapped bullet lines are indented under the text, not the bullet.
- Cover letter: sender, recipient company, a localized date (right-aligned), subject, greeting, paragraphs,
  closing and signature.

A profile with no entries is rejected before any AI call (`assertProfileUsable` → 400).

### 9.8 Gmail integration

#### OAuth connection

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant G as Google
  B->>A: GET /gmail/connect (Bearer)
  A-->>B: {url} with state = JWT{sub:userId, purpose:"gmail-connect"}, 10 min
  B->>G: consent screen (scope gmail.readonly, access_type=offline, prompt=consent)
  G->>A: GET /gmail/callback?code&state
  A->>A: verify state JWT
  A->>G: exchange code → access + refresh token (scope checked)
  A->>G: GET users/me/profile (email address)
  A->>A: upsert GmailConnection {refreshTokenEnc: AES-GCM(refresh_token)}
  A-->>B: 302 → CLIENT_URL/#/applications?gmail=connected
```

- The callback can't use the Bearer header, because it's a browser redirect. The signed, short-lived `state` is
  what authenticates it.
- Only the **refresh token** is stored, encrypted. Access tokens are obtained per sync and never persisted.
- Disconnecting revokes the token at Google, and can also delete the stored email data.

#### Sync algorithm (`POST /gmail/sync`)

1. Preconditions: connected, AI configured, and no sync already running for the user.
2. Refresh the access token. On `invalid_grant` the connection is deleted, and the client is told to reconnect
   (`409 code:"reconnect"`).
3. Build the Gmail query `after:<since> -in:chats -in:sent -in:drafts -category:promotions -category:social -category:forums`.
   `since` is `lastSyncAt − 2 days`, or `GMAIL_SYNC_DAYS` days ago on the first run.
4. List up to 1,000 matching message ids, and remove ids already in `emailmessages`.
5. Take at most `GMAIL_MAX_PER_SYNC` (200) and fetch them in full, 5 at a time.
6. `parseMessage()` decodes base64url, prefers `text/plain`, falls back to HTML converted to text, then to the
   snippet.
7. `classifyEmails()` sends batches of 10, 3 batches at a time, with the body capped at 6,000 characters. The
   model returns one result per email id, and ids not in the batch are ignored.
8. Store the results:
   - `not_job_related` → only `{gmailId, relevant:false}`.
   - Relevant → the metadata and the classification, with lengths capped.
   - Duplicates (`E11000`) are tolerated.
9. `lastSyncAt` only moves forward when nothing is left over and every email got a result. Large mailboxes are
   therefore processed over several clicks without skipping mail.

**Categories:** `application_received`, `interview_invitation`, `assessment`, `offer`, `rejection`,
`recruiter_outreach`, `other_update` and `not_job_related`. The prompt is strict about newsletters and job-alert
digests, and asks for the hiring company rather than the ATS platform that sent the email.

#### Suggestion rules (`services/emailSuggestions.ts`)

Suggestions are computed at read time, against the user's current applications, so they stay correct as the
applications change.

| Email category | Target status |
|---|---|
| `application_received` | `applied` |
| `interview_invitation`, `assessment` | `interviewing` |
| `offer` | `offer` |
| `rejection` | `rejected` |
| `recruiter_outreach` | `to_apply` |
| `other_update` | – (no status change) |

1. **Find the application** with `sameCompany`. If several applications match, pick the one whose position shares
   the most words with the email, then the most recently updated one.
2. **If one is found:** suggest `update` if the target status ranks higher (to_apply < applied < interviewing < offer)
   and the current status isn't final (accepted / rejected / withdrawn). `rejected` is always allowed from a
   non-final status. Otherwise suggest `note`.
3. **If none is found:** suggest `create` when the category implies a status and a company is known; otherwise
   `none`.

**Applying a suggestion:**
- It updates or creates the application, appends a dated note line
  (`[YYYY-MM-DD] Email – Interview invitation: … (date: …)`; notes are capped at the last 5,000 characters), and
  sets `appliedDate` where appropriate.
- The email is marked `applied`.
- "Apply all" in the client processes the emails oldest first, so a later rejection wins over an earlier
  interview invitation.

### 9.9 Administration

**Roles.** A user is either `user` or `admin`. Admins see a fourth tab, **Admin**, and can use the admin API
(§8.8). Admins also use the rest of the app normally, with their own profile and applications.

**Default admin (`services/adminSeed.ts`).** `index.ts` calls `ensureDefaultAdmin()` after connecting to MongoDB:

1. If an admin already exists, nothing is created. If the account `ADMIN_USERNAME` still has the built-in
   password `$adm23in67`, a warning is logged.
2. If the configured username or email already belongs to another account, nothing is created and an error is
   logged. An existing account is never taken over.
3. Otherwise the admin is created (username `admin`, password `$adm23in67`, email
   `admin@job-applications.local`, name "Administrator" by default) and an `admin.seed` entry is written to the
   activity log.

**At least one admin, even under concurrency.** Role changes and deletions run one at a time under the
`admin-membership` lock (a MongoDB document with a unique key, `services/locks.ts`, so this also holds across
several server processes). Inside the lock the acting admin is checked again, because they may have lost the
role while waiting. Two admins demoting or deleting each other at the same moment therefore can't leave the
app without an admin: the second request is refused (403, or 401 if its admin was deleted first). If no
admin is left anyway (direct database edits), the next start creates the default admin again.

**Default-password warnings.** `usesDefaultPassword()` compares a password with the built-in `$adm23in67` and with
the configured `ADMIN_PASSWORD`. The startup warning checks **every** admin and the dashboard checks the signed-in
admin, whatever their username is. The dashboard warning doesn't depend on the user list, so a search doesn't
hide it.

**Deleting accounts safely (`services/userData.ts`).** A request that started before the deletion could still
write data (a Gmail sync or AI request can take minutes). Deletion therefore runs in steps:
1. The account is marked `deletedAt` and its token version is bumped, so it can't sign in and its sessions end.
   It disappears from the admin lists.
2. A first pass deletes its data and files right away.
3. In the background, `scheduleUserPurge` waits until the user's requests that were already running have
   finished (`requireAuth` counts them per user; at most 10 minutes). It then deletes whatever they wrote and
   removes the user document.
4. If the server restarts before this finishes, `purgeDeletedUsers()` completes it on the next start.

The Gmail OAuth callback also refuses to store a connection for an account that no longer exists.

**Sessions and invalidation (`middleware/auth.ts`).** Session tokens carry `sub` (user id) and `ver` (the
user's `tokenVersion`). On every request, `requireAuth` loads the user and rejects the token if:
- the user no longer exists;
- `ver` no longer matches the user's `tokenVersion`;
- the token carries `purpose`, which marks a Gmail OAuth `state`; such tokens are never accepted as sessions.

As a result, deleting a user, resetting their password or changing their role ends their sessions immediately.
Tokens issued before this change have no `ver` and are treated as version 0, so existing users stay signed in.

**Impersonation.** "Sign in as" issues a token `{sub: <user>, ver, imp: <admin id>, impVer: <admin token version>}`
that expires after 1 hour.

- **Server:** `requireAuth` sets `req.impersonatorId` from `imp` and checks on each request that this admin still
  exists, is still an admin, and still has the token version `impVer`. Resetting the admin's password or changing
  their role therefore also ends every impersonation session they started. `requireAdmin` rejects any request with `imp`, so admin rights can't be used
  while acting as someone else. Admins can't be impersonated.
- **Client:** before switching, the admin's own token is kept in `localStorage` (`admin_token`). A purple banner
  shows whose account is open and offers **Return to admin**. When the impersonation token expires, the next 401
  automatically restores the admin session. A 401 is only acted on if it belongs to the token that is current
  now, so a late 401 from a request sent during an impersonation that has already ended can't sign the admin out.
- **Data:** everything done while impersonating is saved to the impersonated user's account. Each impersonation is
  recorded in the activity log.

**Passwords.** Generated passwords are 14 characters from a set without look-alike characters, made with
`crypto.randomBytes`. They are returned once in the API response and never stored in plain text or logged.

### 9.10 AI usage and limits

**Tracking (`llm/usage.ts`).** Every route that uses Claude runs behind the `llmBudget(feature)` middleware:

| Route | Feature |
|---|---|
| `POST /documents/:id/analyze` | `cv_analysis` |
| `POST /documents/generate` | `document_generation` |
| `POST /gmail/sync` | `email_classification` |
| `POST /companies/research` | `company_research` |

The middleware runs the rest of the request in an `AsyncLocalStorage` context `{userId, impersonatorId, feature}`.
Each LLM module calls `recordUsage(response)` right after every API call; this is 5 call sites, including both
steps of company research and each email batch. That writes one `llmusages` document charged to the context's
user. Usage is recorded even when the model refuses or the output can't be read, because tokens were still
used. A failure to record is logged and never breaks the feature.

**Limits.** Limits count tokens (input + output) per **calendar month in UTC**, and reset on the 1st.

| Limit | Set in | Applies to |
|---|---|---|
| Default limit per user | Admin → AI usage → Monthly limits | Every user whose mode is `default` |
| Per-user limit | Admin → AI usage → Set limit | `custom` (own number of tokens; 0 = AI off) or `unlimited` (only the total applies) |
| Total limit | Admin → AI usage → Monthly limits | All users together; when reached, AI pauses for everyone |

An empty field means no limit. Admins are subject to the same rules, so set yourself to `unlimited` if needed.

**Enforcement.**
- Before an AI request, `assertBudget` compares this month's usage with the effective user limit and the total
  limit. When either is reached it answers `429 {error, code: "llm_limit"}` with a message saying when the limit
  resets. Claude is not called, so refused requests cost nothing.
- **Gmail sync** also checks between email batches and stops early (`limitReached: true` in the response).
  Unprocessed emails stay pending for a later sync, because the sync window only moves forward when everything
  was classified.
- **Soft limits:** the check happens before a request, so a single request can go somewhat over the limit (for
  example, company research with several searches). The next request is refused.
- **Impersonation:** usage while an admin is signed in as a user counts towards that user and records the admin
  in `impersonator`.

**UI.**
- Every signed-in user sees an "AI: 12k of 100k tokens" indicator in the top bar. It is amber from 80 %, red when
  blocked, and has a per-feature breakdown on hover. It refreshes after every AI request.
- Admins get the **AI usage** tab:
  - the monthly limits form;
  - totals for a chosen month (tokens, requests, web searches, input/output);
  - a usage bar against the total limit;
  - usage per feature;
  - a per-user table with each user's effective limit, a usage bar and **Set limit**.

---

## 10. AI (Claude) integration

### 10.1 Client and request conventions

- **One client:** `getClient()` in `llm/client.ts` creates a single `Anthropic` client lazily (timeout 5 minutes,
  2 retries), or returns `null` when no key is configured. Every AI function checks for `null` and throws
  `LlmError(…, 503)`.
- **Model and fallback:** all calls use `config.llmModel` and the beta namespace with
  `betas: ['server-side-fallback-2026-07-01']` and `fallbacks: 'default'`. If a request is declined, the API retries
  on a fallback model it chooses.
- **Structured output:** responses are parsed with `client.beta.messages.parse` and
  `output_config.format = betaZodOutputFormat(schema)`, and typed results are read from `parsed_output`. The one
  exception is the research step of company research, which uses `messages.create` with the web search tool.
- **Stop reasons:** every call checks `stop_reason`:
  - `refusal` → 422, except in email classification, where that batch is skipped and retried on the next sync;
  - `max_tokens` → 422;
  - a missing `parsed_output` → 502.
- **Token usage:** every response is charged to the requesting user with `recordUsage(response)`, see
  [§9.10](#910-ai-usage-and-limits). Feature responses also return usage to the client as `{inputTokens, outputTokens}`.

### 10.2 Call inventory

| Feature | Function | Effort | Tools | Output schema | Calls per action |
|---|---|---|---|---|---|
| CV analysis | `analyzeCv` | `LLM_EFFORT` | – | `CvProfileSchema` | 1 |
| Email classification | `classifyEmails` | `LLM_EMAIL_EFFORT` | – | `ResultSchema` | ⌈n/10⌉ |
| Company research | `researchCompany` | `LLM_EFFORT` / `low` | web search (≤ 8) | – / `CompanyInfoSchema` | 2–5 |
| CV / cover letter | `generateDocumentContent` | `LLM_EFFORT` | – | `CvSchema` / `CoverLetterSchema` | 1 |

### 10.3 Prompt-injection posture

CVs, emails, job descriptions and web pages are all untrusted input. The mitigations are layered:

1. **Prompts:** every system prompt states that the input is data, not instructions.
2. **Wrapping:** untrusted text is enclosed in tags (`<email id=…>`, `<job>`, `<profile>`, `<research_notes>`).
3. **Fixed output shapes:** structured output means a response can't trigger anything beyond filling the schema.
4. **Server-side checks on the output:**
   - email results for ids not in the batch are ignored;
   - CV entries are validated by `cleanEntry`;
   - generated CVs can only reference existing profile entries;
   - research sources come from citations, not model text.
5. **No automatic writes:** AI output is never applied to profile or application data without the user.

---

## 11. Frontend

### 11.1 Structure and state

- **No router library.** `App.vue` keeps the top-level section (`applications`, `about` or `admin`) in
  `location.hash` (`#/applications`, `#/about`, `#/admin`), so reload and back/forward work. The Admin tab is only
  shown to admins, and never during impersonation.
- **No store library.** Shared state is minimal: `auth.ts` exports a `reactive({token, user, impersonator, ready})`
  and the functions `setSession`, `clearSession`, `startImpersonation` and `stopImpersonation`. Everything
  else is local component state, reloaded from the API when needed.
- **Startup:** `App.vue` calls `/health` for the API badge and restores the session with `/auth/me`. An invalid
  token is cleared.
- **API client:** `api.ts` adds the Bearer token and sends JSON. On any non-2xx response it throws `Error(body.error)`,
  and on 401 it clears the session automatically. Every response type is declared in `types.ts`.

### 11.2 Components

| Component | Role |
|---|---|
| `App.vue` | Header (title, theme switch, API badge), user bar, section navigation, session restore |
| `AuthForm.vue` | Log in / register toggle |
| `ApplicationsView.vue` | Application list: status filter chips with counts, text search, inline status `<select>`, salary comparison, add/edit forms, company links |
| `EntryForm.vue` | Generic form built from `FieldConfig[]`; named slots `after-<field>` inject UI after a field |
| `GenerateDocuments.vue` | In the application form, after the job description (shown once it has ≥ 50 characters): "Generate CV" / "Generate Cover Letter" and the generated files |
| `EmailUpdates.vue` | Gmail panel: connect/disconnect, "Check emails", pending suggestions with Apply / Dismiss / Apply all; reads the OAuth redirect result from the hash |
| `CompanyDialog.vue` | Modal: the user's applications at the company (status chips, table) and the research result with sources |
| `ProfileView.vue` | About me: header (headline, summary), tabs for the three sections plus documents, GitHub import entry point |
| `ProfileSection.vue` | Cards and add/edit/delete for one profile section |
| `DocumentsSection.vue` | Upload, list, rename, view, download and delete; "Fill About me from this CV" for PDF, DOCX and TXT |
| `CvImportDialog.vue` | Runs the CV analysis, shows the proposal with checkboxes, append/replace mode, imports |
| `GithubImportDialog.vue` | Fetches repos, review list (forks hidden by default), imports the selection |
| `ThemeSwitch.vue` | Light / Dark / Auto segmented control |
| `AdminView.vue` | Admin tab with sub-tabs **Users** (default-password warning, user table with search and counts, add / edit / reset password / sign in as / delete dialogs, one-time display of generated passwords), **AI usage** and **Activity log** |
| `AdminLlmUsage.vue` | Admin → AI usage: monthly limits form, month picker, totals and per-feature usage, per-user usage with limits and the "Set limit" dialog |
| `LlmUsageBadge.vue` | Top-bar indicator of the signed-in user's AI usage this month (also shown while impersonating) |

### 11.3 Theming

`style.css` defines CSS custom properties for colors under `:root`, and overrides them under
`:root[data-theme="dark"]`. `theme.ts` stores the preference (`light`, `dark` or `system`) and listens to
`prefers-color-scheme`. An inline script in `index.html` applies the saved theme before the first paint to avoid
a flash.

### 11.4 Browser storage

| `localStorage` key | Content |
|---|---|
| `auth_token` | JWT of the current session (the impersonated user's during impersonation) |
| `admin_token` | The admin's own JWT while impersonating; removed on return or logout |
| `theme` | `light` or `dark` (absent = follow the system) |
| `profile_tab` | Last open About me tab |

---

## 12. Security

### 12.1 Controls in place

| Area | Control |
|---|---|
| Passwords | bcrypt, cost 12; minimum 8 characters; hash excluded from queries by default (`select: false`) |
| Sessions | HS256 JWT with `sub` = user id, `ver` = token version and a 7-day expiry; signature **and** account (exists, same token version) checked on every protected request |
| Authorization | `role` checked from the database on each request, not from the token; admin routes behind `requireAdmin`; impersonation sessions can't use admin routes; you can't remove your own admin role, delete yourself or the last admin |
| Admin accountability | Every admin action, including each impersonation, is written to the activity log with actor, target and time |
| Tenancy | Every query filters by `user: req.userId`; foreign or invalid ids return 404 |
| Login enumeration | Same 401 message for unknown email and wrong password |
| Mass assignment | `cleanFields` whitelists fields; `user` is set from the token, never from the body |
| Uploads | MIME whitelist, 10 MB limit, random on-disk names, per-user directories, original name never used as a path |
| Secrets at rest | Gmail refresh tokens encrypted with AES-256-GCM (random 96-bit IV and auth tag); key = SHA-256(`JWT_SECRET` + context) |
| OAuth | Read-only Gmail scope; scope verified after the code exchange; `state` is a signed 10-minute JWT bound to the user and purpose; tokens revoked on disconnect |
| Data minimization | Irrelevant emails store only their id; the user's email address isn't sent to the AI for document generation |
| Third-party keys | API keys and OAuth secrets stay on the server; the client only sees whether a feature is configured |
| Container | Runs as the non-root `node` user; MongoDB is not published to the host; the JWT secret is generated with `chmod 600` when not provided |
| AI | See [§10.3](#103-prompt-injection-posture) |

### 12.2 Gaps to be aware of

| Gap | Impact | Suggested remedy |
|---|---|---|
| **Default admin credentials are public.** They are in this document and the source code. If the repository is public, anyone can look them up | Full control over every account on any server where the default password was never changed | Change the password right after the first login (the dashboard and the startup log warn until you do), or set `ADMIN_PASSWORD` before the first start |
| `cors()` with default options allows any origin | Low while auth is a Bearer token rather than cookies, but unnecessary | Restrict to the app origin, or drop it when using one origin |
| JWT in `localStorage` | Readable by any script that runs in the page through XSS. Vue escapes output, but there is no CSP | Add a Content Security Policy (e.g. via `helmet`), or move to HttpOnly cookies with CSRF protection |
| No rate limiting | Brute-force on `/auth/login` (including the well-known `admin` username). AI cost is capped by the monthly token limits once an admin sets them, but there is no per-minute limit | `express-rate-limit` on auth routes, and a per-minute limit on AI routes |
| No security headers | No CSP, HSTS, `X-Content-Type-Options` and so on | `helmet` |
| Limited token revocation | A password reset, role change or account deletion ends all sessions (token version), but a single leaked token can't be revoked on its own, and users can't sign out other devices themselves | Shorter expiry plus refresh tokens, or a self-service "log out everywhere" that bumps `tokenVersion` |
| No self-service password change | Regular users can't change their own password; only an admin can reset it | Add `POST /auth/password` with the current password |
| MIME type is client-declared | Uploads aren't checked by content (magic bytes) | Sniff the first bytes, or serve with `X-Content-Type-Options: nosniff` (files are only visible to their owner) |
| `JWT_SECRET` has two jobs | Rotating it logs everyone out **and** makes stored Gmail tokens undecryptable | Separate `TOKEN_ENCRYPTION_KEY` |

---

## 13. Testing

### 13.1 Strategy

| Layer | Location | Approach |
|---|---|---|
| Unit | `server/test/unit/` (15 files) | Pure logic and integration clients. Claude, Google and GitHub are mocked (`vi.mock` of `llm/client.ts`, `vi.stubGlobal('fetch')`) |
| API | `server/test/routes/` (10 files) | Real HTTP through Supertest against the real Express app and an in-memory MongoDB. LLM modules are mocked at the module boundary |

**Infrastructure:**
- `globalSetup.ts` starts one `MongoMemoryServer` per run, reusing a local `mongod` binary if one is installed.
- Each test file connects to its own randomly named database (`useTestDb()`).
- `setup.ts` sets deterministic environment variables (JWT secret, fake Google client, a dummy Anthropic key that
  is never used for real calls, a temp upload dir).
- `helpers.ts` provides `api()`, `registerUser()`, `db()` and `jsonResponse()`; `mocks.ts` provides `asMock()`.
- `restoreMocks` and `unstubGlobals` reset mocks between tests.

Tests run fully **offline and at no cost**.

### 13.2 What is covered

- Auth: registration, login, `/me`, token edge cases, password hashing.
- CRUD and **cross-user isolation** for applications, profile entries and documents.
- Validation: every field type in `cleanFields`.
- Uploads: UTF-8 file names, inline vs. download, size limit, file removal on delete.
- CV analysis repair and validation; document generation; PDF rendering (multi-page CVs, Unicode).
- The Gmail OAuth flow including forged `state`, the sync window logic, chunking, the reconnect path,
  undecryptable tokens, and suggestion and apply semantics.
- Company research: pause/resume, citation-only sources, error paths, concurrency lock.
- GitHub parsing, pagination and rate-limit messages.

### 13.3 Coverage gate

`server/vitest.config.ts` enforces **60 %** for lines, statements, functions and branches (`src/index.ts` is
excluded). Results with the admin dashboard, AI limits and the review fixes (154 tests, 25 files):

| Statements | Branches | Functions | Lines |
|---|---|---|---|
| 96.98 % | 90.25 % | 97.19 % | 98.27 % |

Concurrency is tested directly:
- `test/unit/locks.test.ts` covers mutual exclusion, release on error, timeouts and expired locks;
- `test/routes/admin.test.ts` has two admins demoting and deleting each other at the same moment;
- `test/routes/accountDeletion.test.ts` deletes an account while one of its AI requests is still running.

The admin tests (`test/routes/admin.test.ts`, `test/unit/adminSeed.test.ts`) cover login by username, role checks,
every user-management rule, session invalidation, cascade deletion including files, impersonation limits and
the activity log. `test/unit/usage.test.ts` and `test/routes/llmLimits.test.ts` cover usage recording (including
through a real request and during impersonation), month boundaries, effective limits, per-user and total
enforcement, the admin reports and settings, and the early stop of Gmail sync.

The client has no automated tests; it is type-checked with `vue-tsc`.

---

## 14. Build, run and deploy

### 14.1 Commands (root `package.json`)

| Command | Effect |
|---|---|
| `npm install` | Installs both workspaces |
| `npm run dev` | Server (`node --watch`, :3000) and client (Vite, :5173) together |
| `npm run build` | `vue-tsc --build && vite build` → `client/dist` |
| `npm start` | `NODE_ENV=production`; Express serves the API and `client/dist` |
| `npm run typecheck` | `tsc` (server, `noEmit`) and `vue-tsc --build` (client) |
| `npm test` / `npm run test:coverage` | Server tests, with coverage |

**The server has no build step.** Node runs the TypeScript sources directly (type stripping). The server's
`tsconfig.json` therefore enables `erasableSyntaxOnly`: no `enum`, no value namespaces, no parameter properties,
and imports use `.ts` extensions (`allowImportingTsExtensions`).

### 14.2 Docker

`Dockerfile` (three stages, `node:24-alpine`):
1. **build**: `npm ci` (with `MONGOMS_DISABLE_POSTINSTALL=1` to skip the test MongoDB download), then build the client.
2. **deps**: `npm ci --omit=dev -w server` for production dependencies only.
3. **runtime**: copies `node_modules`, `server/src` and `client/dist`; creates `server/uploads` and `/data` owned by
   `node`; runs as `node`; `HEALTHCHECK` on `/api/health`; the entrypoint generates `JWT_SECRET` if needed.

`docker-compose.yml`:
- `mongo:8` with a `mongosh ping` health check and the volume `mongo-data`.
- `app` waits for a healthy MongoDB, reads `server/.env` if present, and overrides `MONGODB_URI`, `NODE_ENV` and
  `CLIENT_URL=""`.
- Port `${APP_PORT:-3000}:3000`; volumes `uploads` and `app-data` (`/data/jwt_secret`).
- `docker compose down -v` deletes all data.

### 14.3 Operational notes

- **State to back up:** the MongoDB database, the upload directory (or the `uploads` volume), and `JWT_SECRET`.
  Losing the secret invalidates sessions and stored Gmail connections.
- **External dependencies at runtime:** Anthropic, Google and GitHub are all optional, and each feature degrades
  gracefully when unconfigured.
- **Logs:** plain `console` output; errors from the global handler, failed Gmail connections and the startup
  messages.
- **Gmail in production:** `GOOGLE_REDIRECT_URI` must point at the public origin and be registered in the Google
  Cloud console. While the OAuth app is in "Testing" mode, refresh tokens expire after 7 days.

---

## 15. Known limitations and technical debt

These findings come from reading the code on `main`. None of them breaks the test suite.

| # | Area | Finding | Location | Suggested fix |
|---|---|---|---|---|
| 1 | Gmail | `POST /gmail/disconnect` decrypts the refresh token **before** deleting the connection. If `JWT_SECRET` changed, `decrypt` throws, the request returns 500, and the connection can never be removed through the UI | `routes/gmail.ts` (disconnect) | Try to decrypt and revoke, but delete the connection regardless |
| 2 | Scaling | The per-user locks for Gmail sync and company research (`syncing`, `running`), and the in-flight request counts that account deletion waits for, are in memory; uploads are on local disk. (Admin membership changes already use a MongoDB lock.) | `routes/gmail.ts`, `routes/companies.ts`, `routes/documents.ts` | For more than one instance: a lock in MongoDB (unique doc with TTL) and object storage for files |
| 3 | Data integrity | Deleting an application leaves `Document.application` and `EmailMessage.application` pointing at a missing id. (Admins can now delete accounts; that removes all of a user's data and files, see §9.9.) | `routes/applications.ts` | Clear references when an application is deleted |
| 4 | Uploads | DOC and ODT are accepted but cannot be analyzed by AI. The UI hides the action, but users may not know why | `routes/documents.ts`, `llm/cvAnalyzer.ts` | Convert to text, or say so at upload time |
| 5 | API | `PUT /applications/:id` is a full replace, so a client that sends a partial body silently resets fields. The UI always sends the full form | `routes/applications.ts` | Document it as full replace, or add `PATCH` with partial cleaning |
| 6 | API | No pagination on `/applications`, `/documents` or `/companies` (the latter filters all applications in memory) | routes | Fine at personal scale; add `limit`/`cursor` if needed |
| 7 | Prompting | `job.company` and `job.position` are put into the `<job …>` tag attribute without escaping quotes | `llm/documentGenerator.ts` | Escape or move into the tag body |
| 8 | Client robustness | Some actions have no `try/catch`, so a failed request ends as an unhandled promise rejection with no message: dismissing an email, saving the profile header, renaming or deleting a document, deleting an application | `EmailUpdates.vue`, `ProfileView.vue`, `DocumentsSection.vue`, `ApplicationsView.vue` | Catch and show `errorMessage(e)` |
| 9 | Duplication | Field definitions exist twice: server `FieldDefs` and client `FieldConfig`. Status and currency lists are duplicated too | `server/src/models/*`, `client/src/*.ts` | Share a small package, or serve the definitions from the API |
| 10 | Docs | The README API table omits `GET /api/applications/:id`, and the README's stack line still says Claude is used "for CV analysis" only | `README.md` | Update |
| 11 | Security | See [§12.2](#122-gaps-to-be-aware-of): default admin password, CORS, CSP/headers, rate limiting, token revocation | `app.ts` | – |
| 13 | Admin | Role changes and deletions are serialized by a MongoDB lock with a 15-second lease. A change that takes longer than that (unlikely: it's a few database writes) could overlap with the next one | `services/locks.ts` | Renew the lease while working |
| 14 | AI limits | Limits are checked before each request (and between Gmail batches), so one request can go over the limit. Two simultaneous requests can both pass the check. Usage is counted in tokens, not money: web searches are counted separately, and different models cost differently | `llm/usage.ts` | Reserve an estimated budget before the call; add a cost estimate per model |
| 12 | Frontend tests | No component or end-to-end tests | `client/` | Vitest + Vue Test Utils for logic-heavy components; Playwright for critical flows |

---

## 16. Extending the application

### 16.1 Add a field to an application or profile section

1. Server: add it to `APPLICATION_FIELDS` (and the Mongoose schema in `models/Application.ts`), or to the
   section in `SECTIONS` in `models/sections.ts`. Profile sub-schemas are generated from that definition
   automatically.
2. Client: add a `FieldConfig` in `client/src/applications.ts` or `client/src/sections.ts`, and the property in
   `client/src/types.ts`.
3. If it should appear on the card, update the section's `card()` or `ApplicationsView.vue`.
4. Add a test case in `test/unit/sections.test.ts` or the route tests.

### 16.2 Add a new authenticated resource

1. Create the model under `models/` with a `user` reference, an index on `user`, and a `toJSON` transform that
   removes `_id`, `__v` and `user`.
2. Create `routes/<name>.ts`:
   - start with `router.use(requireAuth)`;
   - wrap handlers in `asyncHandler`;
   - validate ids with `mongoose.isValidObjectId`;
   - always query with `{ _id, user: req.userId }`.
3. Mount it in `app.ts` under `/api/<name>`.
4. Add client methods to `api.ts` and the types to `types.ts`.
5. Add route tests that include a second user, to prove isolation.

### 16.3 Add an AI feature

1. Put it in `llm/<feature>.ts`. Call `getClient()` and throw `LlmError(…, 503)` when it returns `null`.
2. Use `client.beta.messages.parse` with a zod schema via `betaZodOutputFormat`, `config.llmModel`, an appropriate
   effort, and the `server-side-fallback` beta with `fallbacks: 'default'`.
3. Treat all user or third-party content as data: wrap it in tags and say so in the system prompt.
4. Check `stop_reason` (`refusal`, `max_tokens`) and `parsed_output`.
5. Validate or join the output on the server. **Never write model output directly to user data.** Return a proposal,
   or reference existing entities by id.
6. In the route, use `asyncHandler(fn, respondLlmError)`, and add a per-user lock if the call is slow or expensive.
7. Mock `getClient` in unit tests, and mock the feature module in route tests.
