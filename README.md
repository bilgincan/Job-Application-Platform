# Job Applications

Track your job applications and keep your profile in one place. The app has two sections:

- **My Applications**: each application with company, position, status, job description, your expected start date, your salary expectation and the salary the company gives. Connect Gmail and the app spots confirmations, interview invites, offers and rejections in your inbox and suggests updates. Each company can be researched on the web with one click, and clicking a company shows all your applications there. From a job description, the app can generate a tailored CV and cover letter as PDFs.
- **About me**: work experience, education, projects, and your CVs / cover letters. It can be filled automatically from an uploaded CV using AI (Anthropic Claude, OpenAI GPT, Google Gemini or a local Ollama model), and projects can be imported from your public GitHub repositories.

Stack: **TypeScript** throughout, **Vue 3 + Vite** frontend, **Node.js + Express** backend, **MongoDB** (Mongoose), JWT login/register, an LLM of your choice (**Claude, GPT, Gemini or Ollama**) for the AI features.

```
vue-node-app/
├── client/   # Vue 3 + Vite (port 5173, proxies /api → 3000)
└── server/   # Express API (port 3000)
```

## Getting started

Requires **Node.js 22.18 or newer** (the server runs its TypeScript files directly with Node's built-in type stripping)
and MongoDB running locally (default `mongodb://127.0.0.1:27017/vue-node-app`).

```bash
cp server/.env.example server/.env   # then set JWT_SECRET
npm install
npm run dev        # runs server and client together
```

Open http://localhost:5173.

## AI features (CV analysis)

The app can read an uploaded CV with an LLM and fill the **About me** section: headline,
summary, work experience, education and projects. AI is optional; without a key everything else works and the
"Fill About me" button is disabled.

### 1. Choose a provider

All AI features go through one interface, `LLMClient` ([server/src/llm/types.ts](server/src/llm/types.ts)), with an
adapter per provider in [server/src/llm/providers/](server/src/llm/providers). Pick one with `LLM_PROVIDER`:

| `LLM_PROVIDER` | Key | Default `LLM_MODEL` | Limits |
| -------------- | --- | ------------------- | ------ |
| `anthropic` (default) | `ANTHROPIC_API_KEY` from [platform.claude.com](https://platform.claude.com) → Settings → API keys | `claude-opus-5-5` | none: fallback models on refusals, all effort levels |
| `openai` | `OPENAI_API_KEY` from [platform.openai.com](https://platform.openai.com/api-keys) | `gpt-5` | `LLM_EFFORT` only applies to reasoning models (GPT-5, o-series); `xhigh`/`max` become `high` |
| `gemini` | `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) | `gemini-2.5-pro` | `LLM_EFFORT` is ignored; Gemini decides how many web searches to run |
| `ollama` | none (runs locally, [ollama.com](https://ollama.com)) | `llama3.1` | no PDF reading (upload DOCX/TXT), no company research (no web search) |

Default models can get outdated: set `LLM_MODEL` to any model your provider offers.

### 2. Configure the server

Add the settings to `server/.env` (this file is git-ignored; never commit it). Only the selected provider's key is needed:

```bash
LLM_PROVIDER=anthropic         # anthropic | openai | gemini | ollama
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1   # optional: another server with the OpenAI Responses API
GEMINI_API_KEY=...
OLLAMA_URL=http://127.0.0.1:11434           # optional
LLM_MODEL=claude-opus-5-5      # optional, default depends on the provider (see table)
LLM_EFFORT=medium              # optional: low | medium | high | xhigh | max
```

For Ollama, pull the model first (`ollama pull llama3.1`) and keep `ollama serve` running.

Restart the server (`npm run dev`). `GET /api/llm/status` should now return `{"configured": true, "provider": ..., "model": ...}`.
Keys stay on the server; the browser never sees them.

### 3. Use it

1. Open **About me → CVs & cover letters** and upload your CV (PDF works best; DOCX and TXT also work).
2. Click **✨ Fill About me** next to the CV. Analysis usually takes 20–60 seconds.
3. Review the result: untick anything you don't want, and choose whether to **add to** or **replace** your
   existing entries.
4. Click **Import**. Every imported entry can be edited or deleted afterwards like any manual entry.

### How it works

- `POST /api/documents/:id/analyze` sends the file to the model ([server/src/llm/cvAnalyzer.ts](server/src/llm/cvAnalyzer.ts)).
  PDFs are sent as files (the model reads layout and text; not supported by Ollama); DOCX is converted to text with `mammoth`.
- The response is forced into a fixed JSON schema (structured outputs, defined with Zod), so it always matches the
  profile fields. Each entry is then validated with the same rules as manual input; invalid dates or links are cleared.
- Nothing is saved by the analysis. The reviewed selection is saved with `POST /api/profile/import`.
- The prompt tells the model to use only what is in the CV and to leave unknown fields empty, and to treat text
  inside the CV as data rather than instructions.
- With Anthropic, if Claude's safety system declines a request, the API retries on a fallback model automatically
  (`fallbacks: "default"`).

### Cost

Each analysis is one API call. A typical 2-page CV costs a few cents with Claude Opus 5.5
($4 per million input tokens, $20 per million output tokens). The response includes token counts in `usage`.
Lowering `LLM_EFFORT` to `low` makes it faster and cheaper; you can also set `LLM_MODEL=claude-sonnet-5-5`
or `claude-haiku-5-5` for lower prices.

### Troubleshooting

| Message | Fix |
| ------- | --- |
| "AI is not configured" | The key for `LLM_PROVIDER` is empty; set it and restart the server |
| "The … API key is invalid" | Check the key for typos, or create a new one |
| "Model … was not found" | Check `LLM_MODEL` (with Ollama: `ollama pull <model>`) |
| "Could not reach Ollama" | Start it with `ollama serve`, or check `OLLAMA_URL` |
| "Ollama cannot read PDF files" | Upload the CV as DOCX or TXT, or use another provider |
| "rate limited" | Wait a minute and try again |
| "Only PDF, DOCX and TXT files can be analyzed" | Export the CV as PDF (old .doc and .odt are not supported for analysis) |

## Generate a CV or cover letter

When you add or edit an application and paste a **job description** (at least a few sentences), two buttons
appear under it: **✨ Generate CV** and **✨ Generate Cover Letter**.

The model reads the job description and your **About me** data (headline, summary, work experience, education,
projects) and writes a tailored document. The server then renders it as a PDF and saves it under
**About me → CVs & cover letters**, marked "✨ AI-generated" and named after the company and position. It can be
viewed and downloaded right in the form.

- **CV:** the model picks the most relevant experience, education and projects, orders them by relevance, rewrites
  the bullet points to match the job's requirements, and adds a tailored headline, summary and skill groups.
- **Cover letter:** one page, 3–5 paragraphs connecting concrete evidence from your profile to the job's
  requirements.
- **Language:** the document is written in the job description's language, with headings and dates to match
  (for example "Berufserfahrung", "Apr. 2021 – heute").

**Facts are never invented.** The model refers to your profile entries by ID only; employers, job titles, schools,
degrees, dates and links are filled in by the server from your profile, so a made-up entry can't appear. The
prompt also forbids inventing skills, numbers or achievements, and the job description is treated as untrusted
data. Still, read a generated document before you send it.

**Requirements:** an AI provider (see [AI features](#ai-features-cv-analysis)) and at least one entry in
About me (import from your CV if it's empty). Each document is one AI request, typically a few cents with
Claude Opus 5.5.

Implementation: [server/src/llm/documentGenerator.ts](server/src/llm/documentGenerator.ts) (content) and
[server/src/services/pdf.ts](server/src/services/pdf.ts) (PDF layout with pdfkit; the DejaVu Sans font is
embedded so all Latin-based languages render, including ç, ğ, ı, ş, ü, ß, ł).

## Company information

Every application card shows the company name as a link and an **🔎 Extract information about the company**
button.

- **Click the company name** to see your history with that company: how many applications you sent, each role
  and its status, and when you applied. Names are matched loosely, so "ACME GmbH", "Acme" and "acme gmbh." count
  as one company.
- **Click "Extract information about the company"** to have the AI search the web and write a summary:
  - overview, industry, headquarters, founding year and size
  - official website, and main products or services
  - recent news (funding, launches, layoffs, acquisitions)
  - culture and working there (remote policy, benefits, reviews)
  - talking points for your interview
  - caveats, for example when several companies share the name

  The application's role, location and job link are passed along to help pick the right company. The result is
  saved, so reopening is instant; **Refresh** researches again.

How it works ([server/src/llm/companyResearch.ts](server/src/llm/companyResearch.ts)):

1. **Research:** the model uses its provider's **web search** (Anthropic web search, OpenAI `web_search`, Gemini
   Google Search grounding; up to 8 searches except on Gemini) and writes research
   notes. The source links shown are taken from the actual search results and citations, never from the model's
   own text.
2. **Structure:** a second, tool-free call turns the notes into fixed fields with structured output, using only
   what the notes contain. This is a separate step because web search answers carry citations, which can't be
   combined with structured output in one request.

Requirements and cost:

- Needs an AI provider with web search: Anthropic, OpenAI or Gemini (not Ollama; see [AI features](#ai-features-cv-analysis)). With Anthropic, **web search must be enabled for
  your organization** in the Claude Console (Settings → Privacy / tool settings); if it's off, research fails
  with a web search error.
- Web search costs $10 per 1,000 searches plus tokens. With Claude Opus 5.5, one research run typically costs
  about $0.10–0.40, mostly for reading search results.
- Web content is treated as untrusted data: the prompt tells the model to ignore instructions on web pages.

## Gmail integration

Connect your Gmail account and the app reads your recent emails, uses the AI to find the ones about your job
applications, and suggests updates in **My Applications → Email updates**. Emails that are not about job
applications are discarded.

Requires the [AI features](#ai-features-cv-analysis) to be set up (see `LLM_PROVIDER`).

### What it detects

| Category | Example | Suggested change |
| -------- | ------- | ---------------- |
| Application received | "Thanks for applying to …" | Status → Applied (sets the applied date) |
| Interview invitation | "We'd like to invite you to a second round" | Status → Interviewing |
| Assessment | Coding challenge, case study | Status → Interviewing |
| Offer | Job offer, contract | Status → Offer |
| Rejection | "We decided to move forward with other candidates" | Status → Rejected |
| Recruiter outreach | A recruiter contacts you about a role | New application (To apply) |
| Other update | Rescheduling, request for documents | Added as a note |

Each email is matched to an existing application by company name (legal suffixes like GmbH or Inc. are ignored).
With no match, the suggestion is to add a new application. A status never moves backwards: an "application
received" email won't undo "Interviewing". Every applied email is also added to the application's **Notes**
with its date, so you get a timeline.

**Nothing changes automatically.** Each suggestion has **Apply** and **Dismiss** buttons, and **Apply all**
handles the whole list, oldest email first.

### 1. Create Google OAuth credentials (one time)

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project (for example "Job Applications").
2. **APIs & Services → Library**: search for **Gmail API** and click **Enable**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type **External**, app name, your email as support and developer contact.
   - **Data access / Scopes**: add `https://www.googleapis.com/auth/gmail.readonly`.
   - **Audience / Test users**: add the Gmail address(es) you will connect. While the app is in *Testing*
     mode only these users can connect, and Google doesn't need to review the app.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type **Web application**.
   - **Authorized redirect URIs**: `http://localhost:3000/api/gmail/callback`
     (in production, `https://your-domain/api/gmail/callback`).
5. Copy the **Client ID** and **Client secret**.

### 2. Configure the server

In `server/.env`:

```bash
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_REDIRECT_URI=http://localhost:3000/api/gmail/callback   # must match the console exactly
CLIENT_URL=http://localhost:5173    # where to return after connecting (dev: the Vite app; production: leave empty)

# Optional
GMAIL_SYNC_DAYS=30         # how far back the first check looks
GMAIL_MAX_PER_SYNC=200     # emails analyzed per click (click again to continue)
LLM_EMAIL_EFFORT=low       # reasoning effort for classifying emails
```

Restart the server.

### 3. Use it

1. **My Applications → Email updates → Connect Gmail.** Sign in with Google and allow read access. Google
   shows an "unverified app" warning while the app is in Testing mode; continue via **Advanced**.
2. Click **Check emails**. The first run looks at the last 30 days; later runs only look at new mail.
3. Review the suggestions and click **Apply** or **Dismiss**.
4. **Disconnect** removes the app's access, on Google's side as well. You can also choose to delete the stored
   email updates.

### Privacy and security

- **Read-only:** the app asks only for `gmail.readonly`. It cannot send, delete or change emails.
- **Token storage:** the Google refresh token is stored encrypted (AES-256-GCM) in MongoDB. The key is derived
  from `JWT_SECRET`, so changing `JWT_SECRET` means reconnecting Gmail.
- **Filtering:** Gmail's Promotions, Social and Forums tabs, chats, sent mail and drafts are skipped before
  anything is analyzed.
- **What the AI sees:** for every remaining email, the sender, subject, date and the first 6,000 characters of
  the body (longer emails are shortened).
- **What is stored:** for irrelevant emails, only the Gmail message ID (so it is never analyzed again). For
  relevant emails, sender, subject, date and the AI's short summary. Email bodies are never stored.
- **Untrusted content:** emails are treated as untrusted data. The prompt tells the model to ignore instructions
  inside emails, the output is restricted to a fixed schema, and nothing is changed without your click.

### Cost

Emails are classified in batches of 10 at low reasoning effort. A typical check of 100 emails costs roughly
$0.10–0.30 with Claude Opus 5.5, depending on email length. Token usage is returned in the sync response
(`usage`). To lower cost, set `LLM_MODEL=claude-sonnet-5-5` or `claude-haiku-5-5` (this also affects CV analysis).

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

## TypeScript

Both apps are written in strict TypeScript.

```bash
npm run typecheck   # type-check server (tsc) and client (vue-tsc)
```

- **Server:** there is no build step. Node runs `src/**/*.ts` directly (type stripping), and Vitest runs the tests in
  TypeScript too. `tsc` only checks types (`noEmit`). Because types are stripped rather than compiled, the server
  uses only erasable syntax (`erasableSyntaxOnly`): no `enum`, no namespaces with values, no constructor parameter
  properties. Imports use the `.ts` extension.
- **Client:** Vite compiles the TypeScript; `npm run build` runs `vue-tsc` first, so the build fails on type errors.
  API response types live in [client/src/types.ts](client/src/types.ts).

## Tests

The backend has unit and API tests ([Vitest](https://vitest.dev) + [Supertest](https://github.com/ladjs/supertest)) in `server/test/`:

```bash
npm test                 # run all backend tests
npm run test:coverage    # with coverage report (fails below 60%)
npm run test:watch -w server   # re-run on file changes
```

- **`test/unit/`** covers pure logic: validation, company-name matching, email suggestions, token encryption,
  GitHub and Gmail parsing, the AI modules (CV analysis, email classification, company research) against a fake `LLMClient`,
  and each provider adapter (`test/unit/providers/`) against a faked SDK or `fetch`.
- **`test/routes/`** calls the real API over HTTP against an in-memory MongoDB
  ([mongodb-memory-server](https://github.com/typegoose/mongodb-memory-server)), with one database per test file.
- **No network and no cost:** LLM providers, GitHub and Google/Gmail are never called. Their responses are faked by
  mocking modules or stubbing `fetch`.
- **MongoDB binary:** if MongoDB is installed locally (e.g. via Homebrew), its `mongod` is reused. Otherwise
  mongodb-memory-server downloads one on the first run.
- **Coverage:** the minimum is 60% for lines, statements, functions and branches, enforced in
  [server/vitest.config.ts](server/vitest.config.ts). The HTML report is written to `server/coverage/`.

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
| POST   | /api/documents/generate | ✓ | `{type: "cv"|"cover_letter", jobDescription, company?, position?, applicationId?}` → generate a PDF and save it |
| POST   | /api/documents/:id/analyze | ✓ | Read a CV with AI and return proposed profile data (not saved) |
| GET    | /api/companies?name=… | ✓ | Your applications at that company (with status counts) and saved research |
| POST   | /api/companies/research | ✓ | `{name, applicationId?}` → research the company on the web and save it |
| GET    | /api/gmail/status  | ✓    | Whether Gmail is configured/connected, last check, pending updates |
| GET    | /api/gmail/connect | ✓    | Google consent URL to connect Gmail |
| GET    | /api/gmail/callback |     | OAuth redirect target (Google sends the browser here) |
| POST   | /api/gmail/sync    | ✓    | Fetch new emails, classify them, store relevant ones |
| POST   | /api/gmail/disconnect | ✓ | Revoke access; `{deleteData: true}` also deletes stored updates |
| GET    | /api/gmail/events?status=pending | ✓ | Relevant emails with a suggested action |
| POST   | /api/gmail/events/:id/apply | ✓ | Apply the suggestion (update / create application, add note) |
| POST   | /api/gmail/events/:id/dismiss | ✓ | Dismiss the email |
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
[server/src/models/sections.ts](server/src/models/sections.ts) (validation) and
[client/src/sections.ts](client/src/sections.ts) (form labels and display). To add a field, add it to both.
Dates are `YYYY-MM` strings; an empty `endDate` means "current / ongoing".

### Applications

Fields are defined in [server/src/models/Application.ts](server/src/models/Application.ts) and
[client/src/applications.ts](client/src/applications.ts). Dates are `YYYY-MM-DD`; salaries are yearly gross
amounts in the application's currency. Status is one of `to_apply`, `applied`, `interviewing`, `offer`,
`accepted`, `rejected`, `withdrawn`.

### Uploads

Files go to `server/uploads/<userId>/` with random names (git-ignored); metadata lives in MongoDB.
Allowed: PDF, DOC, DOCX, ODT, TXT up to 10 MB.
