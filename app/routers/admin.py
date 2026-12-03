"""Admin API. Every route requires the X-Admin-Key header to match ADMIN_PASSWORD."""
import csv
import io
import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import ActivityLog, ChatMessage, Lead
from app.schemas import ActivityOut, LeadOut, Stats


def require_admin(x_admin_key: str = Header(default="")) -> None:
    if not secrets.compare_digest(x_admin_key.encode(), settings.ADMIN_PASSWORD.encode()):
        raise HTTPException(401, "Invalid admin password")


router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.post("/login")
def login():
    return {"ok": True}


@router.get("/stats", response_model=Stats)
def stats(db: Session = Depends(get_db)):
    def count_leads(temp: str | None = None) -> int:
        q = select(func.count(Lead.id))
        if temp:
            q = q.where(Lead.temperature == temp)
        return db.scalar(q) or 0

    return Stats(
        total_leads=count_leads(),
        hot_leads=count_leads("hot"),
        warm_leads=count_leads("warm"),
        cold_leads=count_leads("cold"),
        chat_sessions=db.scalar(select(func.count(func.distinct(ChatMessage.session_id)))) or 0,
        chat_messages=db.scalar(select(func.count(ChatMessage.id))) or 0,
        emails_sent=db.scalar(select(func.count(ActivityLog.id)).where(
            ActivityLog.kind.in_(["email_admin", "email_lead"]), ActivityLog.status == "ok")) or 0,
        llm_enabled=settings.llm_enabled,
        email_provider=settings.EMAIL_PROVIDER,
        database=settings.database_kind,
    )


@router.get("/leads", response_model=list[LeadOut])
def leads(db: Session = Depends(get_db)):
    return db.scalars(select(Lead).order_by(Lead.id.desc()).limit(500)).all()


@router.get("/leads.csv")
def leads_csv(db: Session = Depends(get_db)):
    rows = db.scalars(select(Lead).order_by(Lead.id.desc())).all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "created_at", "name", "email", "phone", "interest", "source",
                "ai_score", "temperature", "ai_summary", "message"])
    for r in rows:
        w.writerow([r.id, r.created_at.isoformat(), r.name, r.email, r.phone, r.interest, r.source,
                    r.ai_score, r.temperature, r.ai_summary, r.message])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=converso_leads.csv"})


@router.get("/activity", response_model=list[ActivityOut])
def activity(db: Session = Depends(get_db)):
    return db.scalars(select(ActivityLog).order_by(ActivityLog.id.desc()).limit(100)).all()


@router.get("/chats")
def chats(db: Session = Depends(get_db)):
    """One row per chat session: message count, last activity, first question."""
    rows = db.execute(
        select(ChatMessage.session_id, func.count(ChatMessage.id), func.max(ChatMessage.created_at),
               func.min(ChatMessage.id))
        .group_by(ChatMessage.session_id)
        .order_by(func.max(ChatMessage.created_at).desc())
        .limit(50)
    ).all()
    out = []
    for session_id, n, last, first_id in rows:
        first = db.get(ChatMessage, first_id)
        out.append({"session_id": session_id, "messages": n, "last_at": last,
                    "first_question": first.content[:140] if first else ""})
    return out


@router.get("/chats/{session_id}")
def chat_detail(session_id: str, db: Session = Depends(get_db)):
    rows = db.scalars(select(ChatMessage).where(ChatMessage.session_id == session_id)
                      .order_by(ChatMessage.id)).all()
    return [{"role": r.role, "content": r.content, "created_at": r.created_at} for r in rows]
