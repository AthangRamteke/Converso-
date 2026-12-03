"""Tiny in-memory rate limiter so a public demo can't burn through the LLM quota."""
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request


class RateLimiter:
    def __init__(self, max_calls: int, per_seconds: int):
        self.max_calls = max_calls
        self.per = per_seconds
        self.calls: dict[str, deque] = defaultdict(deque)

    def __call__(self, request: Request) -> None:
        # Behind a proxy (Render, Railway) the real client IP is in X-Forwarded-For.
        ip = (request.headers.get("x-forwarded-for", "").split(",")[0].strip()
              or (request.client.host if request.client else "unknown"))
        now = time.monotonic()
        q = self.calls[ip]
        while q and now - q[0] > self.per:
            q.popleft()
        if len(q) >= self.max_calls:
            raise HTTPException(429, "Too many requests — please wait a moment and try again.")
        q.append(now)


chat_limit = RateLimiter(max_calls=20, per_seconds=60)
lead_limit = RateLimiter(max_calls=5, per_seconds=60)
