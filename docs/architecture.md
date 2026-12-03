# Converso — Architecture

## Component diagram

```mermaid
flowchart LR
    subgraph Browser["Browser (static HTML/CSS/JS)"]
        LP["Landing page<br/>chat + enquiry form"]
        AD["Admin dashboard"]
    end

    subgraph API["FastAPI app (app/main.py)"]
        PR["Public router<br/>/api/chat · /api/leads · /api/meta"]
        AR["Admin router<br/>/api/admin/* (X-Admin-Key)"]
        RL["Rate limiter"]
        AS["Assistant service<br/>prompt + intent tag"]
        AU["Automation pipeline<br/>save → qualify → alert → reply"]
        KB["Knowledge service<br/>knowledge_base.json"]
        LLM["LLM client<br/>(httpx → Gemini REST)"]
        NT["Notifier<br/>SMTP / Brevo"]
    end

    DB[("Database<br/>SQLite (local) / Postgres (prod)<br/>leads · chat_messages · activity_log")]
    GEM["Google Gemini API"]
    MAIL["Email inbox<br/>(admin + lead)"]

    LP -- "chat message" --> RL --> PR
    LP -- "lead form" --> PR
    AD -- "stats / leads / chats / activity" --> AR
    PR --> AS
    PR --> AU
    AS --> KB
    AU --> KB
    AS --> LLM
    AU --> LLM
    LLM --> GEM
    AU --> NT --> MAIL
    AS --> DB
    AU --> DB
    AR --> DB
```

## Data flow 1 — chat

```mermaid
sequenceDiagram
    participant V as Visitor
    participant API as /api/chat
    participant DB as Database
    participant G as Gemini
    V->>API: { session_id, message }
    API->>DB: load last 10 messages of this session
    API->>G: system prompt (knowledge base + rules) + history + message
    G-->>API: answer (+ [[LEAD_INTENT]] tag if visitor wants to enrol)
    API->>DB: save user + assistant messages, log intent if tagged
    API-->>V: { reply, lead_intent, source }
    Note over V: lead_intent = true → UI shows "Fill quick form" card
```

If Gemini is unreachable or no key is set, the assistant answers from the
knowledge base with keyword matching (`source: "fallback"`) so the site never breaks.

## Data flow 2 — lead automation workflow

```mermaid
sequenceDiagram
    participant V as Visitor
    participant API as /api/leads
    participant DB as Database
    participant G as Gemini
    participant M as Email provider
    V->>API: form data (+ chat session_id if they chatted)
    API->>DB: 1. INSERT lead, log "lead_created"
    API->>G: 2. lead + chat transcript + knowledge → JSON {score, summary, reply}
    G-->>API: score 0-100, summary, personalised email
    API->>DB: save score, hot/warm/cold, summary, reply
    API->>M: 3. alert admin
    API->>M: 4. send AI reply to lead
    API->>DB: 5. mark processed (each step logged in activity_log)
    API-->>V: list of steps with status → animated "live run" panel
```

## Design decisions

| Decision | Why |
|---|---|
| FastAPI + plain HTML/JS | One deployable service, no build step, every line is explainable. |
| Knowledge base in the prompt (no vector DB) | The data is a few KB; putting it all in the prompt is simpler and more accurate than retrieval at this size. RAG is the upgrade path when content grows. |
| `[[LEAD_INTENT]]` tag | Lets one LLM call both answer and classify intent, instead of a second call. |
| JSON-mode call for qualification | Structured output (`responseMimeType: application/json`) makes the score/summary/reply easy to parse and store. |
| Score → temperature derived in code | Keeps hot/warm/cold consistent with the score even if the model disagrees with itself. |
| Fallbacks everywhere | No LLM key → keyword answers + rule-based scoring. No email provider → steps marked "skipped". The demo always works. |
| SQLAlchemy with `DATABASE_URL` | SQLite for local dev, hosted Postgres in production, same code. Free hosts wipe local files, so SQLite alone would lose leads. |
| Brevo HTTP API option | Free hosts often block SMTP ports; an HTTPS email API avoids that. |
| Activity log table | Makes the automation visible and auditable in the admin dashboard. |
| In-memory rate limit | Stops a public demo from burning the free LLM quota. |
