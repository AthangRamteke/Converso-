"""Thin client for the Google Gemini REST API.

Calling the REST endpoint directly with httpx (instead of an SDK) keeps the
request/response visible and easy to explain.
"""
import json
import logging
import time

import httpx

from app.config import settings

log = logging.getLogger("converso.llm")

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class LLMError(Exception):
    pass


def generate(
    system_prompt: str,
    messages: list[dict],
    *,
    json_mode: bool = False,
    temperature: float = 0.4,
    max_tokens: int = 800,
) -> str:
    """Send a conversation to Gemini and return the text reply.

    messages: [{"role": "user" | "assistant", "content": "..."}]
    """
    if not settings.llm_enabled:
        raise LLMError("GEMINI_API_KEY is not set")

    contents = [
        {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
        for m in messages
    ]
    body: dict = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens},
    }
    if json_mode:
        body["generationConfig"]["responseMimeType"] = "application/json"

    # One retry for temporary "busy" errors (429 rate limit / 503 high demand).
    for attempt in range(2):
        try:
            resp = httpx.post(
                GEMINI_URL.format(model=settings.GEMINI_MODEL),
                headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                json=body,
                timeout=30,
            )
        except httpx.HTTPError as e:
            raise LLMError(f"Network error calling Gemini: {e}") from e
        if resp.status_code in (429, 503) and attempt == 0:
            log.warning("Gemini busy (%s), retrying once", resp.status_code)
            time.sleep(1.5)
            continue
        break

    if resp.status_code != 200:
        raise LLMError(f"Gemini returned {resp.status_code}: {resp.text[:300]}")

    data = resp.json()
    try:
        parts = data["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts).strip()
    except (KeyError, IndexError) as e:
        raise LLMError(f"Unexpected Gemini response: {json.dumps(data)[:300]}") from e


def generate_json(system_prompt: str, user_prompt: str) -> dict:
    """Ask for a JSON object and parse it."""
    text = generate(system_prompt, [{"role": "user", "content": user_prompt}],
                    json_mode=True, temperature=0.2)
    text = text.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise LLMError(f"Model did not return valid JSON: {text[:200]}") from e
