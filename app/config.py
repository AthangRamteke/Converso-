"""Central configuration, read once from environment variables (.env in local dev)."""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _database_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./converso.db")
    # Hosted Postgres providers hand out "postgres://" or "postgresql://" URLs;
    # SQLAlchemy needs the driver name to use psycopg 3.
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url


class Settings:
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "").strip()
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()

    DATABASE_URL: str = _database_url()

    ADMIN_PASSWORD: str = os.getenv("ADMIN_PASSWORD", "change-me")

    EMAIL_PROVIDER: str = os.getenv("EMAIL_PROVIDER", "none").strip().lower()
    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "").strip()
    EMAIL_FROM: str = os.getenv("EMAIL_FROM", "").strip()
    EMAIL_FROM_NAME: str = os.getenv("EMAIL_FROM_NAME", "Converso").strip()

    SMTP_HOST: str = os.getenv("SMTP_HOST", "smtp.gmail.com")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")

    BREVO_API_KEY: str = os.getenv("BREVO_API_KEY", "")

    KNOWLEDGE_BASE_PATH: Path = BASE_DIR / "data" / "knowledge_base.json"
    STATIC_DIR: Path = BASE_DIR / "static"

    @property
    def llm_enabled(self) -> bool:
        return bool(self.GEMINI_API_KEY)


settings = Settings()
