"""Public endpoints used by the landing page: chat, lead capture, page metadata."""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.ratelimit import chat_limit, lead_limit
from app.schemas import ChatRequest, ChatResponse, LeadCreate, LeadSubmitResponse
from app.services import assistant, automation, knowledge

router = APIRouter(prefix="/api", tags=["public"])


@router.get("/meta")
def meta():
    kb = knowledge.load_kb()
    return {
        "business": kb["business"]["name"],
        "tagline": kb["business"]["tagline"],
        "courses": knowledge.course_names(),
        # Full course details for the landing-page cards. Same source the AI answers
        # from, so the page and the chatbot can never disagree.
        "course_details": kb["courses"],
        "policies": {"emi": kb["policies"]["emi"], "demo_class": kb["policies"]["demo_class"]},
        "llm_enabled": settings.llm_enabled,
    }


@router.post("/chat", response_model=ChatResponse, dependencies=[Depends(chat_limit)])
def chat(req: ChatRequest, db: Session = Depends(get_db)):
    text, intent, source = assistant.reply(db, req.session_id, req.message.strip())
    return ChatResponse(reply=text, lead_intent=intent, source=source)


@router.post("/leads", response_model=LeadSubmitResponse, dependencies=[Depends(lead_limit)])
def create_lead(data: LeadCreate, db: Session = Depends(get_db)):
    lead, steps = automation.run_lead_pipeline(db, data)
    return LeadSubmitResponse(lead_id=lead.id, temperature=lead.temperature, steps=steps)
