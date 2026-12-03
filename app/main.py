"""Converso — FastAPI entry point. Serves the API and the static frontend."""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import init_db
from app.routers import admin, public

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


# Create tables at import time rather than in a lifespan hook: on serverless
# platforms (Vercel) each cold start imports the module, and create_all is idempotent.
init_db()


@asynccontextmanager
async def lifespan(_: FastAPI):
    logging.getLogger("converso").info(
        "Converso started | LLM: %s | email: %s | db: %s",
        "gemini" if settings.llm_enabled else "fallback (no key)",
        settings.EMAIL_PROVIDER,
        settings.database_kind,
    )
    yield


app = FastAPI(title="Converso", version="1.0.0", lifespan=lifespan)
app.include_router(public.router)
app.include_router(admin.router)
app.mount("/static", StaticFiles(directory=settings.STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(settings.STATIC_DIR / "index.html")


@app.get("/admin", include_in_schema=False)
def admin_page():
    return FileResponse(settings.STATIC_DIR / "admin.html")


@app.get("/health", tags=["meta"])
def health():
    return {"status": "ok"}
