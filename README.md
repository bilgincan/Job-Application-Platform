# Job Applications

Track your job applications and keep your profile in one place. The app has two sections:

- **My Applications**: each application with company, position, status, job description, your expected start date, your salary expectation and the salary the company gives
- **About me**: work experience, education, projects, and your CVs / cover letters. It can be filled automatically from an uploaded CV using AI (Anthropic Claude), and projects can be imported from your public GitHub repositories.

Stack: **Vue 3 + Vite** frontend, **Node.js + Express** backend, **MongoDB** (Mongoose), JWT login/register, **Anthropic Claude** for CV analysis.

```
vue-node-app/
├── client/   # Vue 3 + Vite (port 5173, proxies /api → 3000)
└── server/   # Express API (port 3000)
```

## Getting started

Requires MongoDB running locally (default `mongodb://127.0.0.1:27017/vue-node-app`).

```bash
cp server/.env.example server/.env   # then set JWT_SECRET
npm install
npm run dev        # runs server and client together
```

Open http://localhost:5173.

## AI features (CV analysis)

The app can read an uploaded CV with an LLM (Anthropic Claude) and fill the **About me** section: headline,
summary, work experience, education and projects. AI is optional; without a key everything else works and the
"Fill About me" button is disabled.

### 1. Get an API key

1. Sign in at [platform.claude.com](https://platform.claude.com) and add billing (the API is pay-as-you-go).
2. Go to **Settings → API keys** and create a key. It starts with `sk-ant-`.

### 2. Configure the server

Add the key to `server/.env` (this file is git-ignored; never commit it):

```bash
ANTHROPIC_API_KEY=sk-ant-...
LLM_MODEL=claude-opus-5-5      # optional, default claude-opus-5-5
LLM_EFFORT=medium              # optional: low | medium | high | xhigh | max
```

Restart the server (`npm run dev`). `GET /api/llm/status` should now return `{"configured": true, ...}`.
The key stays on the server; the browser never sees it.

### 3. Use it

1. Open **About me → CVs & cover letters** and upload your CV (PDF works best; DOCX and TXT also work).
2. Click **✨ Fill About me** next to the CV. Analysis usually takes 20–60 seconds.
3. Review the result: untick anything you don't want, and choose whether to **add to** or **replace** your
   existing entries.
4. Click **Import**. Every imported entry can be edited or deleted afterwards like any manual entry.

### How it works

- `POST /api/documents/:id/analyze` sends the file to Claude ([server/src/llm/cvAnalyzer.js](server/src/llm/cvAnalyzer.js)).
  PDFs are sent as documents (Claude reads layout and text); DOCX is converted to text with `mammoth`.
- The response is forced into a fixed JSON schema (structured outputs, defined with Zod), so it always matches the
  profile fields. Each entry is then validated with the same rules as manual input; invalid dates or links are cleared.
- Nothing is saved by the analysis. The reviewed selection is saved with `POST /api/profile/import`.
- The prompt tells the model to use only what is in the CV and to leave unknown fields empty, and to treat text
  inside the CV as data rather than instructions.
- If Claude's safety system declines a request, the API retries on a fallback model automatically
  (`fallbacks: "default"`).

### Cost

Each analysis is one API call. A typical 2-page CV costs a few cents with Claude Opus 5.5
($4 per million input tokens, $20 per million output tokens). The response includes token counts in `usage`.
Lowering `LLM_EFFORT` to `low` makes it faster and cheaper; you can also set `LLM_MODEL=claude-sonnet-5-5`
or `claude-haiku-5-5` for lower prices.

### Troubleshooting

| Message | Fix |
| ------- | --- |
| "AI features are not configured" | `ANTHROPIC_API_KEY` is empty; set it and restart the server |
| "The Anthropic API key is invalid" | Check the key for typos, or create a new one |
| "Model … was not found" | Check `LLM_MODEL` |
| "rate limited" | Wait a minute and try again |
| "Only PDF, DOCX and TXT files can be analyzed" | Export the CV as PDF (old .doc and .odt are not supported for analysis) |

## GitHub project import

Add your public GitHub repositories to **About me → Projects**:

1. Open **About me → Projects** and click **Connect GitHub** (later: **Sync repos**).
2. Enter your profile link (`https://github.com/your-username`) or just the username.
3. Pick the repos to add. Your own active repos are preselected; forks, archived repos, your profile README repo
   and repos you already added are not. Forks are hidden unless you tick **Show forks**.
4. Click **Add projects**. Each repo becomes a normal project you can edit.

How a repo is mapped:

| Project field | From GitHub |
| ------------- | ----------- |
| Name | Repository name |
| Role | "Author", or "Contributor (fork)" for forks |
| Link | Repository URL |
| Technologies | Main language + topics |
| Start | Month the repo was created |
| End | Empty (ongoing) if pushed to in the last 6 months and not archived; otherwise month of the last push |
| Description | Repository description, plus the homepage link if set |

Only public data is read, through the GitHub REST API; no GitHub login is needed. The username is saved on your
profile so you can sync again later; repos are matched by URL, so syncing never adds duplicates.

**Rate limit:** without a token GitHub allows 60 requests per hour per server IP (one import uses 2–4). To raise it
to 5,000, create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens) with
no extra permissions and set it in `server/.env`:

```bash
GITHUB_TOKEN=github_pat_...
```

## Production

```bash
npm run build      # builds client/dist
npm start          # Express serves the API and the built client on :3000
```

## API

| Method | Path               | Auth | Description |
| ------ | ------------------ | ---- | ----------- |
| GET    | /api/health        |      | Health + DB status |
| POST   | /api/auth/register |      | `{name, email, password}` → `{token, user}` |
| POST   | /api/auth/login    |      | `{email, password}` → `{token, user}` |
| GET    | /api/auth/me       | ✓    | Current user |
| GET    | /api/profile       | ✓    | Your profile (created on first access) |
| PUT    | /api/profile       | ✓    | Update `{headline, summary}` |
| POST   | /api/profile/:section     | ✓ | Add an entry |
| PUT    | /api/profile/:section/:id | ✓ | Replace an entry |
| DELETE | /api/profile/:section/:id | ✓ | Delete an entry |
| GET    | /api/llm/status    |      | Whether AI is configured, and which model |
| POST   | /api/documents/:id/analyze | ✓ | Read a CV with AI and return proposed profile data (not saved) |
| POST   | /api/profile/github/preview | ✓ | `{github}` (link or username) → public repos as proposed projects (not saved) |
| POST   | /api/profile/import | ✓   | Save profile data in bulk `{mode: "append"|"replace", headline?, summary?, experiences?, education?, projects?}` |
| GET    | /api/applications  | ✓    | List your applications |
| POST   | /api/applications  | ✓    | Create an application |
| PUT    | /api/applications/:id | ✓ | Replace an application |
| PATCH  | /api/applications/:id/status | ✓ | Change only `{status}` |
| DELETE | /api/applications/:id | ✓ | Delete an application |
| GET    | /api/documents     | ✓    | List uploaded documents |
| POST   | /api/documents     | ✓    | Upload (multipart: `file`, `type` = `cv`/`cover_letter`, `label?`) |
| PATCH  | /api/documents/:id | ✓    | Update `{label?, type?}` |
| GET    | /api/documents/:id/file | ✓ | View inline (`?download` to download) |
| DELETE | /api/documents/:id | ✓    | Delete document and file |

Authenticated routes need `Authorization: Bearer <token>`. Passwords are hashed with bcrypt; every user only sees their own data.

### Profile sections

`:section` is one of `experiences`, `education`, `projects`. Fields are defined in
[server/src/models/sections.js](server/src/models/sections.js) (validation) and
[client/src/sections.js](client/src/sections.js) (form labels and display). To add a field, add it to both.
Dates are `YYYY-MM` strings; an empty `endDate` means "current / ongoing".

### Applications

Fields are defined in [server/src/models/Application.js](server/src/models/Application.js) and
[client/src/applications.js](client/src/applications.js). Dates are `YYYY-MM-DD`; salaries are yearly gross
amounts in the application's currency. Status is one of `to_apply`, `applied`, `interviewing`, `offer`,
`accepted`, `rejected`, `withdrawn`.

### Uploads

Files go to `server/uploads/<userId>/` with random names (git-ignored); metadata lives in MongoDB.
Allowed: PDF, DOC, DOCX, ODT, TXT up to 10 MB.
