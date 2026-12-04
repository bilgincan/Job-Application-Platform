# Job Applications

Track your job applications and keep your profile in one place. The app has two sections:

- **My Applications**: each application with company, position, status, job description, your expected start date, your salary expectation and the salary the company gives
- **About me**: work experience, education, projects, and your CVs / cover letters

Stack: **Vue 3 + Vite** frontend, **Node.js + Express** backend, **MongoDB** (Mongoose), JWT login/register.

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
