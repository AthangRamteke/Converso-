# Converso — AI Business Automation Assistant

Converso is an AI assistant for a business website. It **answers visitor questions with an LLM**,
**captures leads**, **scores each lead with AI**, **emails the admin and the lead automatically**,
and shows everything on an **admin dashboard**.

The demo is set up for *Verdant Labs Academy*, a fictional training institute. Replace
[`data/knowledge_base.json`](data/knowledge_base.json) to point it at any business.

- **Live demo:** https://converso-ai-mu.vercel.app (admin dashboard at `/admin`)

![Converso landing page](static/og.png)
- **Architecture:** [docs/architecture.md](docs/architecture.md)

---

## Features

| Module | What Converso does |
|---|---|
| **AI assistant** | Chat answers grounded in the business knowledge base (Gemini). Remembers the last 10 messages per visitor. Detects buying intent and offers a counsellor callback. |
| **Lead capture** | Enquiry form (name, email, phone, course, message), validated on the client and the server. Can attach the visitor's chat transcript for context. |
| **Data storage** | SQLAlchemy: SQLite locally, Postgres (Neon/Supabase) in production. Tables: `leads`, `chat_messages`, `activity_log`. |
| **Automation workflow** | On submit: save → AI qualifies (score 0–100, hot/warm/cold, summary, personalised reply) → email the admin → email the lead → mark processed. Every step is logged, and the page shows it running live. |
| **Course catalogue** | Course cards (duration, mode, fee, EMI, next batch, topics) rendered from the same knowledge base the AI answers from. "Ask Converso" starts a chat about the course; "Enquire" pre-fills the form. |
| **Admin dashboard** | Password-protected. Stats with conversion rate, a **leads-by-course chart** (hot/warm/cold stacked bars), leads table with hot/warm/cold and stage filters, a **sales pipeline** (New → Contacted → Enrolled / Lost) per lead, AI summary and AI-written reply, a **delete lead** button (asks for confirmation, then removes the lead and its activity entries and logs the deletion), chat transcripts, live activity feed, and a **CSV export** that opens cleanly in Excel (phone numbers stay as text instead of turning into `8.91E+09`, and ₹, dashes and non-English names display correctly). The password field has a show/hide eye button. The leads table, chat list and activity feed each scroll inside a fixed-height panel (the leads table keeps its header visible), so the page stays the same length as leads come in. |
| **Social preview** | Open Graph tags and a 1200×630 screenshot ([`static/og.png`](static/og.png)), so the live link shows a card with picture, title and description when shared on WhatsApp, LinkedIn or Slack. Chat apps cache previews: if an old plain card shows, share the link as `https://converso-ai-mu.vercel.app/?v=2`, or refresh it in LinkedIn's [Post Inspector](https://www.linkedin.com/post-inspector/). |
| **Deployment** | Dockerfile + Render blueprint (`render.yaml`). Health check at `/health`, API docs at `/docs`. |

The app keeps working without keys: if there's no Gemini key it answers by keyword search over the
knowledge base and scores leads with rules; if there's no email provider, the email steps show as *skipped*.

## Tech stack

- **Backend:** Python 3.11, FastAPI, SQLAlchemy 2, Pydantic
- **AI:** Google Gemini (`gemini-3.5-flash-lite`) via REST (`httpx`)
- **Database:** SQLite (dev) / PostgreSQL (prod)
- **Email:** SMTP (e.g. Gmail App Password) or Brevo HTTP API
- **Frontend:** HTML, CSS (clip-path reveal animations), vanilla JavaScript, no build step. The landing-page footer credits the author and links to this repository.
- **Deploy:** Docker / Render

## Project structure

```
converso/
├── app/
│   ├── main.py            # FastAPI app, page routes, static files
│   ├── config.py          # settings from environment variables
│   ├── database.py        # engine, session, table creation
│   ├── models.py          # Lead, ChatMessage, ActivityLog
│   ├── schemas.py         # request/response validation
│   ├── ratelimit.py       # per-IP rate limiting
│   ├── routers/
│   │   ├── public.py      # /api/chat, /api/leads, /api/meta
│   │   └── admin.py       # /api/admin/* (stats, leads, csv, chats, activity)
│   └── services/
│       ├── llm.py         # Gemini client
│       ├── knowledge.py   # knowledge base → prompt text, offline fallback
│       ├── assistant.py   # chatbot logic + intent detection
│       ├── automation.py  # the lead workflow
│       └── notifier.py    # email (SMTP / Brevo)
├── data/knowledge_base.json
├── static/                # index.html, admin.html, css/, js/, og.png (social preview)
├── docs/architecture.md   # diagrams + design decisions
├── Dockerfile
├── render.yaml
└── requirements.txt
```

## Run locally

```bash
git clone <repo-url> && cd converso
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env               # then fill in the values below
uvicorn app.main:app --reload
```

Then open:
- http://localhost:8000 (website: chat and enquiry form)
- http://localhost:8000/admin (dashboard; password is `ADMIN_PASSWORD`)
- http://localhost:8000/docs (interactive API docs)

## Configuration (`.env`)

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | recommended | Free key from https://aistudio.google.com/apikey. Empty means offline fallback mode. |
| `GEMINI_MODEL` | no | Default `gemini-3.5-flash-lite`. |
| `DATABASE_URL` | no | Default `sqlite:///./converso.db`. Use a Postgres URL in production. |
| `ADMIN_PASSWORD` | **yes** | Password for `/admin`. |
| `EMAIL_PROVIDER` | no | `none` (default), `smtp` or `brevo`. |
| `ADMIN_EMAIL` | for email | Where lead alerts go. |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | for email | Sender address (must be verified with Brevo). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | for smtp | For Gmail, use an App Password. |
| `BREVO_API_KEY` | for brevo | From Brevo → SMTP & API → API keys. |

## Deploy on Vercel (live setup)

Vercel detects the FastAPI app in `app/main.py` and runs it as a serverless function. `/static` is served from the CDN.

1. Import the GitHub repo into Vercel. No build settings are needed, and every push to `main` redeploys.
2. **Storage → Create Database → Neon (Postgres)**, connected to the project. This sets `DATABASE_URL` automatically.
3. **Settings → Environment Variables:** add `GEMINI_API_KEY` and `ADMIN_PASSWORD` (plus the email variables if you want real emails).
4. Redeploy. The admin dashboard's `db:` chip should show `postgres`.

Without a database, Converso falls back to SQLite in `/tmp`. The site still works, but data resets whenever Vercel recycles the function, and the dashboard shows `db: sqlite (temporary)`.

## Deploy on Render (alternative)

1. Push this repo to GitHub.
2. Create a free Postgres database on [Neon](https://neon.tech) and copy its connection string.
3. On [Render](https://render.com): **New → Blueprint**, then select the repo. `render.yaml` sets up the service.
4. Fill in the secret env vars: `GEMINI_API_KEY`, `DATABASE_URL`, `ADMIN_PASSWORD`, `BREVO_API_KEY`, `ADMIN_EMAIL`, `EMAIL_FROM`.
5. Deploy, then open `https://<your-service>.onrender.com`.

Free Render services sleep when idle, so the first request after a while takes about 30–50 seconds.

Docker alternative:
```bash
docker build -t converso .
docker run -p 8000:8000 --env-file .env converso
```

## API overview

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/chat` | `{session_id, message}` → `{reply, lead_intent, source}` |
| POST | `/api/leads` | Lead form → runs the workflow, returns the step results |
| GET | `/api/meta` | Business name, course list, LLM status |
| POST | `/api/admin/login` | Checks the `X-Admin-Key` header |
| GET | `/api/admin/stats` | Counts for the dashboard |
| GET | `/api/admin/leads` · `/leads.csv` | Leads as JSON or CSV (UTF-8 with BOM, phone written as `="…"` so Excel keeps it as text) |
| PATCH | `/api/admin/leads/{id}` | `{stage}`: move a lead through the pipeline |
| DELETE | `/api/admin/leads/{id}` | Permanently delete a lead and its activity entries |
| GET | `/api/admin/analytics/by-course` | Lead counts per course by temperature (chart data) |
| GET | `/api/admin/chats` · `/chats/{id}` | Chat sessions and transcripts |
| GET | `/api/admin/activity` | Automation activity feed |

## How the AI is used

1. **Grounded answers:** the knowledge base goes into the system prompt along with strict rules (answer only from the knowledge, never invent prices or dates).
2. **Intent detection in the same call:** the model adds `[[LEAD_INTENT]]` when the visitor wants to enrol. The server removes the tag and the UI shows a callback card.
3. **Lead qualification:** a JSON-mode call returns a score, a summary and a personalised reply email. It uses the form data plus the chat transcript, if the visitor shared it.

## Possible next steps

- RAG over a vector database once the knowledge base grows beyond what fits in one prompt
- WhatsApp / Telegram channel for the same assistant
- Calendar booking for counsellor calls
- Role-based admin accounts instead of a single shared password
