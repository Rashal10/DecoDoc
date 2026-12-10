# DecoDoc

DecoDoc helps you read research papers faster. Paste an arXiv ID, DOI, abstract, or PDF and get a structured breakdown: summary, methods, limitations, scores, flashcards, citation context, and study notes.

**Live demo:** [deco-doc.vercel.app](https://deco-doc.vercel.app/)

## Demo

<video src="https://github.com/user-attachments/assets/8b9c670a-9e44-44db-9cf1-f177542a86a1" controls width="100%"></video>

## Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS
- **Backend:** Node.js, Express, TypeScript, PostgreSQL (Drizzle ORM)
- **Analysis:** Groq (primary), OpenRouter (fallback), Gemini (embeddings)
- **Sources:** arXiv, Crossref, Semantic Scholar
- **Client storage:** IndexedDB and localStorage for recents and bookmarks

## Local setup

Requires **Node.js 22+**.

```bash
npm install
cp .env.example .env
npm run dev
```

Add keys to `.env`:

```bash
GROQ_API_KEY=your_groq_key_here
GEMINI_API_KEY=your_gemini_key_here   # embeddings
LLM_PROVIDER=groq
LLM_MODEL=llama-3.3-70b-versatile
DATABASE_URL=postgresql://decodoc:decodoc@localhost:5432/decodoc
AUTH_JWT_SECRET=change-this-to-a-long-random-string-in-production
# Optional: password reset emails via Resend. Without these, dev servers print
# the reset link to the server log.
RESEND_API_KEY=
MAIL_FROM=DecoDoc <no-reply@your-domain.com>
```

Start Postgres locally (Docker):

```bash
docker compose up postgres -d
```

- Frontend: http://localhost:5173  
- API health: http://localhost:8787/api/health

Never commit `.env` or real API keys.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start API + frontend (Vite proxies `/api` to port 8787) |
| `npm test` | Lint + unit tests (builds `shared` first) |
| `npm run lint` | ESLint across client, server, and shared |
| `npm run build` | Production build for all workspaces |
| `npm run db:migrate -w server` | Apply Drizzle migrations manually |

## API overview

| Endpoint | Auth | Description |
|----------|------|-------------|
| `POST /api/analyze` | Session (quota) | Analyze arXiv, DOI, or abstract |
| `POST /api/upload-pdf` | Session (quota) | Analyze uploaded PDF (text extracted client-side) |
| `GET /api/paper/:id` | — | Paper + cached analysis |
| `GET /api/me/usage` | Session | Quota status (anonymous or signed-in) |
| `GET /api/library/bookmarks` | Required | Saved papers |
| `POST /api/auth/register` | — | Email/password sign-up |
| `POST /api/auth/login` | — | Email/password sign-in |
| `POST /api/auth/logout` | — | Clear auth cookie |
| `GET /api/auth/me` | Cookie | Current user |
| `GET /api/auth/google?returnTo=/path` | — | Start Google OAuth; returns to a same-site path afterwards |
| `POST /api/auth/forgot-password` | — | Email a password reset link (same reply whether or not the account exists) |
| `POST /api/auth/reset-password` | — | Set a new password with a reset token and sign in |
| `GET /api/search?q=` | — | Semantic search over public analyzed papers |
| `GET /api/similar/:id` | — | Related public papers for a paper |
| `POST /api/paper/:id/ask` | Reader of the paper | Ask a question about a paper (rate-limited) |
| `POST /api/papers/compare` | Reader of each paper | Compare 2–4 papers side by side (rate-limited) |
| `GET /api/review/cards` | Required | Spaced-repetition deck |
| `POST /api/review/cards/sync` | Required | Merge a device's deck (newest review wins) |
| `PUT /api/review/cards/:cardId` | Required | Save one card's review state |
| `DELETE /api/review/paper/:paperId` | Required | Remove a paper's cards |
| `GET /api/library/notes` | Required | Study notes for every paper |
| `PUT /api/library/notes/:paperId` | Required | Save a study note (empty deletes it) |

Anonymous users get 3 free analyses; signed-in users get 10 per day. Pasted abstracts and uploaded PDFs stay private to that account or browser session. arXiv and DOI papers are shared. A repeated analysis of the same public paper reuses the saved result.

`POST /api/analyze` with `"async": true` returns a job id when generation is still running. Poll `GET /api/jobs/:id`.

Anonymous sessions are only created by endpoints that need one (`/api/analyze`, `/api/upload-pdf`, `/api/me/usage`), so health checks and crawlers never write to the database. Signing in moves the session's private papers onto the account. At most `MAX_CONCURRENT_JOBS` (default 3) analyses generate at once per API instance; extra jobs wait as `queued`. Each response carries an `X-Request-Id` that appears on every structured JSON log line it produced.

## Deployment

Split stack: **Vercel** (frontend) + **Render** or **Railway** (API + Postgres). Do **not** expose `docker compose` directly to the public internet.

### Frontend (Vercel)

Production: [https://deco-doc.vercel.app](https://deco-doc.vercel.app/)

1. Import the repo (root directory, not `client/`).
2. Build settings come from `vercel.json`.
3. Set environment variable:

```bash
VITE_API_BASE_URL=https://your-api.onrender.com
```

4. Redeploy after changing `VITE_API_BASE_URL` (baked into the client bundle).
5. **Update the CSP in `vercel.json` too.** The `Content-Security-Policy` header lists the API origin in
   `connect-src` (currently `https://decodoc.onrender.com`). If `VITE_API_BASE_URL` points anywhere else,
   add that origin to `connect-src`, or the browser blocks every API call. Preview deployments that use a
   different backend need the same change.

### Backend (Render)

1. Create a **PostgreSQL** database on Render.
2. Create a **Web Service** from `Dockerfile.server`.
3. Set environment variables:

```bash
LLM_PROVIDER=groq
GROQ_API_KEY=...
LLM_MODEL=llama-3.3-70b-versatile
OPENROUTER_API_KEY=...              # optional fallback
GEMINI_API_KEY=...                  # required for embeddings
CLIENT_ORIGIN=https://deco-doc.vercel.app
CLIENT_ORIGINS=http://localhost:5173
ALLOW_VERCEL_PREVIEWS=false
DATABASE_URL=<Render Postgres Internal URL>
AUTH_JWT_SECRET=<long random string, 32+ chars>
API_PUBLIC_URL=https://your-api.onrender.com
PORT=8787
NODE_ENV=production
```

Migrations run automatically on server startup.

### Verify

- Frontend: [https://deco-doc.vercel.app](https://deco-doc.vercel.app/)
- Backend: `GET https://your-api.onrender.com/api/health`

## Docker (API + Postgres only)

Runs the API and database for local testing. The React app is **not** included — use `npm run dev` for the full UI.

```bash
docker compose up --build
```

## Tests

```bash
npm test
```

CI runs lint, test, and build on every push to `main`.

## License

MIT — see [LICENSE](LICENSE).

## Notes

- PDF text is extracted in the browser with PDF.js before upload.
- Max upload size: 30 MB.
- Analyses are cached in Postgres by paper ID.
- Source of truth for the database schema: the numbered migrations in `server/drizzle/` (registered in `server/drizzle/meta/_journal.json`), mirrored by `server/src/schema.ts`. There is no hand-written `schema.sql`; add a new migration instead of editing an applied one.
