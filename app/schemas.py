"""Request / response shapes (validated by Pydantic)."""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

Stage = Literal["new", "contacted", "enrolled", "lost"]


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=8, max_length=64)
    message: str = Field(min_length=1, max_length=1500)


class ChatResponse(BaseModel):
    reply: str
    lead_intent: bool = False
    source: str  # "llm" or "fallback"


class LeadCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str = Field(default="", max_length=40)
    interest: str = Field(default="", max_length=120)
    message: str = Field(default="", max_length=2000)
    session_id: str | None = Field(default=None, max_length=64)


class PipelineStep(BaseModel):
    step: str
    status: str  # ok | skipped | error
    detail: str


class LeadOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    phone: str
    interest: str
    message: str
    source: str
    ai_score: int | None
    temperature: str
    ai_summary: str
    ai_reply: str
    status: str
    stage: str
    created_at: datetime


class StageUpdate(BaseModel):
    stage: Stage


class CourseInterest(BaseModel):
    course: str
    hot: int
    warm: int
    cold: int
    total: int


class LeadSubmitResponse(BaseModel):
    lead_id: int
    temperature: str
    steps: list[PipelineStep]


class ActivityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: str
    detail: str
    status: str
    lead_id: int | None
    created_at: datetime


class Stats(BaseModel):
    total_leads: int
    hot_leads: int
    warm_leads: int
    cold_leads: int
    enrolled_leads: int
    contacted_leads: int
    chat_sessions: int
    chat_messages: int
    emails_sent: int
    llm_enabled: bool
    email_provider: str
    database: str
