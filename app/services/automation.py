"""The lead automation workflow.

    form submit
        -> 1. save lead to the database
        -> 2. AI qualifies the lead (score, hot/warm/cold, summary, personalised reply)
        -> 3. email the admin a lead alert
        -> 4. email the lead the AI-written reply
        -> 5. mark the lead processed

Every step writes to ActivityLog and is returned to the browser, so the
visitor (and the reviewer) can watch the workflow run for real.
"""
import logging

from sqlalchemy.orm import Session

from app.config import settings
from app.models import ActivityLog, Lead
from app.schemas import LeadCreate, PipelineStep
from app.services import assistant, knowledge, llm, notifier

log = logging.getLogger("converso.automation")


def run_lead_pipeline(db: Session, data: LeadCreate) -> tuple[Lead, list[PipelineStep]]:
    steps: list[PipelineStep] = []

    def record(step: str, status: str, detail: str, kind: str, lead_id: int | None) -> None:
        steps.append(PipelineStep(step=step, status=status, detail=detail))
        db.add(ActivityLog(kind=kind, detail=detail, status=status, lead_id=lead_id))
        db.commit()

    # 1. Save
    lead = Lead(
        name=data.name.strip(), email=str(data.email).lower(), phone=data.phone.strip(),
        interest=data.interest.strip(), message=data.message.strip(),
        source="chat" if data.session_id else "form",
    )
    db.add(lead)
    db.commit()
    db.refresh(lead)
    record("Saved to database", "ok", f"Lead #{lead.id} — {lead.name} ({lead.email})", "lead_created", lead.id)

    # 2. Qualify with AI (falls back to rules if the LLM is unavailable)
    chat = assistant.transcript(db, data.session_id) if data.session_id else ""
    try:
        q = _qualify_with_llm(lead, chat)
        how = "AI"
    except llm.LLMError as e:
        log.warning("Qualification fell back to rules: %s", e)
        q = _qualify_with_rules(lead)
        how = "rules (LLM unavailable)"

    lead.ai_score = q["score"]
    lead.temperature = q["temperature"]
    lead.ai_summary = q["summary"]
    lead.ai_reply = q["reply"]
    db.commit()
    record("Qualified lead", "ok",
           f"Scored {lead.ai_score}/100 → {lead.temperature.upper()} by {how}", "lead_scored", lead.id)

    # 3. Admin alert
    res = notifier.send_email(
        settings.ADMIN_EMAIL,
        f"[{lead.temperature.upper()}] New lead: {lead.name} — {lead.interest or 'General enquiry'}",
        _admin_email_body(lead),
    )
    record("Alerted admin", res.status, res.detail, "email_admin", lead.id)

    # 4. Personalised reply to the lead
    res = notifier.send_email(
        lead.email, f"Thanks for reaching out to {knowledge.business_name()}", lead.ai_reply,
    )
    record("Replied to lead", res.status, res.detail, "email_lead", lead.id)

    # 5. Done
    lead.status = "processed"
    db.commit()
    record("Workflow complete", "ok", f"Lead #{lead.id} processed", "lead_processed", lead.id)
    return lead, steps


# ---------- Qualification ----------

QUALIFY_PROMPT = """You qualify sales leads for {business}.
Return ONLY a JSON object with these keys:
  "score": integer 0-100 (how likely they are to enrol soon),
  "temperature": "hot" (score >= 70), "warm" (40-69) or "cold" (< 40),
  "summary": one sentence for the sales team: who they are, what they want, how urgent,
  "reply": a friendly plain-text email (90-150 words) to the lead, addressed by first name,
           answering their message using ONLY the knowledge below, suggesting one next step
           (demo class or counsellor call), signed "Team {business}". No placeholders.

Signals of a hot lead: specific course, asks about fees/batches/EMI, wants to start soon, gave a phone number.

KNOWLEDGE:
{kb}"""


def _qualify_with_llm(lead: Lead, chat: str) -> dict:
    user = (
        f"Name: {lead.name}\nEmail: {lead.email}\nPhone: {lead.phone or '-'}\n"
        f"Interested in: {lead.interest or '-'}\nMessage: {lead.message or '-'}\n"
    )
    if chat:
        user += f"\nEarlier chat with the assistant:\n{chat}\n"
    out = llm.generate_json(
        QUALIFY_PROMPT.format(business=knowledge.business_name(), kb=knowledge.kb_as_text()), user
    )
    score = max(0, min(100, int(out.get("score", 50))))
    return {
        "score": score,
        "temperature": _temperature(score),  # derive from score so the two never disagree
        "summary": str(out.get("summary", "")).strip()[:500],
        "reply": str(out.get("reply", "")).strip() or _template_reply(lead),
    }


_HOT_WORDS = ("fee", "price", "cost", "emi", "batch", "start", "enrol", "enroll", "join",
              "admission", "asap", "soon", "this month", "demo")


def _qualify_with_rules(lead: Lead) -> dict:
    score = 30
    if lead.phone:
        score += 15
    if lead.interest and lead.interest in knowledge.course_names():
        score += 20
    msg = lead.message.lower()
    score += min(25, 8 * sum(w in msg for w in _HOT_WORDS))
    if len(msg) > 80:
        score += 10
    score = min(score, 100)
    return {
        "score": score,
        "temperature": _temperature(score),
        "summary": f"{lead.name} enquired about {lead.interest or 'courses'}"
                   f"{' and left a phone number' if lead.phone else ''}.",
        "reply": _template_reply(lead),
    }


def _temperature(score: int) -> str:
    return "hot" if score >= 70 else "warm" if score >= 40 else "cold"


def _template_reply(lead: Lead) -> str:
    first = lead.name.split()[0]
    biz = knowledge.business_name()
    topic = lead.interest or "our courses"
    return (
        f"Hi {first},\n\nThanks for your interest in {topic} at {biz}. "
        "A counsellor will reach out within one working day to answer your questions and help "
        "you pick the right batch.\n\nIn the meantime, you're welcome to join our free demo class "
        f"every Saturday at 11:00 AM IST.\n\nTeam {biz}"
    )


def _admin_email_body(lead: Lead) -> str:
    return (
        f"New lead captured by Converso\n\n"
        f"Name: {lead.name}\nEmail: {lead.email}\nPhone: {lead.phone or '-'}\n"
        f"Interest: {lead.interest or '-'}\nSource: {lead.source}\n\n"
        f"Message:\n{lead.message or '-'}\n\n"
        f"AI score: {lead.ai_score}/100 ({lead.temperature.upper()})\n"
        f"AI summary: {lead.ai_summary}\n"
    )
