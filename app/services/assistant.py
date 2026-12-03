"""The chatbot: answers questions from the knowledge base and flags buying intent."""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ActivityLog, ChatMessage
from app.services import knowledge, llm

log = logging.getLogger("converso.assistant")

INTENT_TAG = "[[LEAD_INTENT]]"
HISTORY_TURNS = 10

# Words that suggest the visitor is ready to talk to a counsellor (used by the fallback path).
_INTENT_WORDS = ("enrol", "enroll", "join", "register", "sign up", "admission", "apply",
                 "call me", "contact me", "counsellor", "counselor", "book", "demo class")


def system_prompt() -> str:
    return f"""You are Converso, the AI assistant for {knowledge.business_name()}.

Answer visitor questions using ONLY the knowledge below. Rules:
- Be warm, concise and specific: 2-5 short sentences or a short list. Use ₹ for fees.
- If the answer is not in the knowledge, say you are not sure and suggest the enquiry form or contact email. Never invent prices, dates or promises.
- Politely decline questions unrelated to the business and steer back to courses.
- If the visitor shows clear interest in enrolling, pricing for themselves, a demo class, a callback or talking to a person,
  end your reply with the exact tag {INTENT_TAG} on its own line. Otherwise do not include it.

KNOWLEDGE:
{knowledge.kb_as_text()}
"""


def _history(db: Session, session_id: str) -> list[dict]:
    rows = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.id.desc())
        .limit(HISTORY_TURNS)
    ).all()
    return [{"role": r.role, "content": r.content} for r in reversed(rows)]


def reply(db: Session, session_id: str, user_message: str) -> tuple[str, bool, str]:
    """Returns (reply_text, lead_intent, source)."""
    history = _history(db, session_id)
    db.add(ChatMessage(session_id=session_id, role="user", content=user_message))
    if not history:
        db.add(ActivityLog(kind="chat_started", detail=f"New chat session {session_id[:8]}…"))

    source = "llm"
    try:
        text = llm.generate(system_prompt(), history + [{"role": "user", "content": user_message}])
        lead_intent = INTENT_TAG in text
        text = text.replace(INTENT_TAG, "").strip()
    except llm.LLMError as e:
        log.warning("LLM unavailable, using fallback: %s", e)
        source = "fallback"
        text = knowledge.fallback_answer(user_message)
        lead_intent = any(w in user_message.lower() for w in _INTENT_WORDS)

    if lead_intent:
        db.add(ActivityLog(kind="lead_intent",
                           detail=f"Buying intent detected in chat {session_id[:8]}…: “{user_message[:120]}”"))

    db.add(ChatMessage(session_id=session_id, role="assistant", content=text))
    db.commit()
    return text, lead_intent, source


def transcript(db: Session, session_id: str, limit: int = 20) -> str:
    rows = db.scalars(
        select(ChatMessage).where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.id.desc()).limit(limit)
    ).all()
    return "\n".join(f"{r.role}: {r.content}" for r in reversed(rows))
