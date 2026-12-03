"""Admin API. Every route requires the X-Admin-Key header to match ADMIN_PASSWORD."""
import csv
import io
import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import ActivityLog, ChatMessage, Lead
from app.schemas import ActivityOut, CourseInterest, LeadOut, StageUpdate, Stats
from app.services import knowledge


def require_admin(x_admin_key: str = Header(default="")) -> None:
    if not secrets.compare_digest(x_admin_key.encode(), settings.ADMIN_PASSWORD.encode()):
        raise HTTPException(401, "Invalid admin password")


router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.post("/login")
def login():
    return {"ok": True}


@router.get("/stats", response_model=Stats)
def stats(db: Session = Depends(get_db)):
    def count_leads(*where) -> int:
        return db.scalar(select(func.count(Lead.id)).where(*where)) or 0

    return Stats(
        total_leads=count_leads(),
        hot_leads=count_leads(Lead.temperature == "hot"),
        warm_leads=count_leads(Lead.temperature == "warm"),
        cold_leads=count_leads(Lead.temperature == "cold"),
        enrolled_leads=count_leads(Lead.stage == "enrolled"),
        contacted_leads=count_leads(Lead.stage == "contacted"),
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


@router.patch("/leads/{lead_id}", response_model=LeadOut)
def update_stage(lead_id: int, body: StageUpdate, db: Session = Depends(get_db)):
    """Move a lead through the sales pipeline: new → contacted → enrolled / lost."""
    lead = db.get(Lead, lead_id)
    if not lead:
        raise HTTPException(404, "Lead not found")
    if lead.stage != body.stage:
        old = lead.stage
        lead.stage = body.stage
        db.add(ActivityLog(kind="stage_changed", lead_id=lead.id,
                           detail=f"Lead #{lead.id} {lead.name}: {old} → {body.stage}"))
        db.commit()
        db.refresh(lead)
    return lead


@router.delete("/leads/{lead_id}")
def delete_lead(lead_id: int, db: Session = Depends(get_db)):
    """Permanently remove a lead (spam, duplicates, test entries) and its activity entries."""
    lead = db.get(Lead, lead_id)
    if not lead:
        raise HTTPException(404, "Lead not found")
    name = lead.name
    db.execute(delete(ActivityLog).where(ActivityLog.lead_id == lead_id))
    db.delete(lead)
    # Keep an audit trail that a deletion happened (not linked to the removed lead).
    db.add(ActivityLog(kind="lead_deleted", detail=f"Lead #{lead_id} {name} deleted by admin"))
    db.commit()
    return {"ok": True, "deleted": lead_id}


@router.get("/analytics/by-course", response_model=list[CourseInterest])
def leads_by_course(db: Session = Depends(get_db)):
    """Lead counts per course, split by hot / warm / cold — feeds the dashboard chart."""
    rows = db.execute(
        select(Lead.interest, Lead.temperature, func.count(Lead.id))
        .group_by(Lead.interest, Lead.temperature)
    ).all()

    # Start with every course at zero so courses with no leads still show up.
    buckets = {name: {"hot": 0, "warm": 0, "cold": 0} for name in knowledge.course_names()}
    for interest, temp, n in rows:
        key = interest if interest in buckets else "Not sure yet"
        buckets.setdefault(key, {"hot": 0, "warm": 0, "cold": 0})
        if temp in ("hot", "warm", "cold"):
            buckets[key][temp] += n

    return [CourseInterest(course=c, total=sum(v.values()), **v) for c, v in buckets.items()]


def _excel_text(value: str | None) -> str:
    """Write a value so Excel keeps it as text: phone numbers would otherwise show as 8.91E+09."""
    if not value:
        return ""
    return '="' + value.replace('"', '""') + '"'


@router.get("/leads.csv")
def leads_csv(db: Session = Depends(get_db)):
    rows = db.scalars(select(Lead).order_by(Lead.id.desc())).all()
    buf = io.StringIO()
    buf.write("﻿")  # UTF-8 marker so Excel shows ₹, — and non-English names correctly
    w = csv.writer(buf)
    w.writerow(["id", "created_at", "name", "email", "phone", "interest", "source",
                "ai_score", "temperature", "stage", "ai_summary", "message"])
    for r in rows:
        w.writerow([r.id, r.created_at.isoformat(), r.name, r.email, _excel_text(r.phone), r.interest, r.source,
                    r.ai_score, r.temperature, r.stage, r.ai_summary, r.message])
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
