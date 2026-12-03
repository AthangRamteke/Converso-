"""Loads the business knowledge base and turns it into LLM context.

The whole knowledge base is small, so it goes straight into the system prompt
("context stuffing"). That is simpler and more reliable than a vector database
at this size; RAG becomes worth it once the content is too large for one prompt.
"""
import json
import re
from functools import lru_cache

from app.config import settings


@lru_cache
def load_kb() -> dict:
    with open(settings.KNOWLEDGE_BASE_PATH, encoding="utf-8") as f:
        return json.load(f)


def business_name() -> str:
    return load_kb()["business"]["name"]


def kb_as_text() -> str:
    """A compact, human-readable version of the knowledge base for prompts."""
    kb = load_kb()
    b = kb["business"]
    lines = [
        f"Business: {b['name']} — {b['tagline']}",
        f"Location: {b['location']} | Hours: {b['hours']}",
        f"Contact: {b['contact_email']} | {b['phone']}",
        "",
        "COURSES:",
    ]
    for c in kb["courses"]:
        lines.append(
            f"- {c['name']}: {c['duration']}, {c['mode']}, fee ₹{c['fee_inr']:,}, "
            f"level {c['level']}, next batch {c['next_batch']}. Covers: {', '.join(c['covers'])}."
        )
    lines += ["", "POLICIES:"]
    lines += [f"- {k.replace('_', ' ').title()}: {v}" for k, v in kb["policies"].items()]
    lines += ["", "FAQ:"]
    lines += [f"- Q: {f['q']} A: {f['a']}" for f in kb["faqs"]]
    return "\n".join(lines)


def course_names() -> list[str]:
    return [c["name"] for c in load_kb()["courses"]]


# ---------- Offline fallback (no API key) ----------

_WORD = re.compile(r"[a-z0-9]+")
_STOP = {"the", "a", "an", "is", "are", "do", "i", "you", "what", "how", "of", "to", "for",
         "in", "and", "on", "can", "your", "my", "me", "there", "any", "it", "about", "tell"}


def _tokens(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if w not in _STOP and len(w) > 1}


def fallback_answer(question: str) -> str:
    """Keyword-overlap search over the knowledge base, used when no LLM key is set."""
    kb = load_kb()
    q = _tokens(question)
    candidates: list[tuple[int, str]] = []

    for c in kb["courses"]:
        text = (f"{c['name']} runs for {c['duration']} ({c['mode']}). Fee: ₹{c['fee_inr']:,}. "
                f"Level: {c['level']}. Next batch starts {c['next_batch']}.")
        score = len(q & _tokens(c["name"] + " " + " ".join(c["covers"]) + " course fee batch"))
        candidates.append((score, text))
    for key, val in kb["policies"].items():
        candidates.append((len(q & _tokens(key.replace("_", " ") + " " + val)), val))
    for f in kb["faqs"]:
        candidates.append((len(q & _tokens(f["q"])) * 2, f["a"]))

    candidates.sort(key=lambda x: x[0], reverse=True)
    if not candidates or candidates[0][0] == 0:
        names = ", ".join(course_names())
        return (f"I can help with courses, fees, batches and policies at {kb['business']['name']}. "
                f"We offer: {names}. What would you like to know?")
    return candidates[0][1]
