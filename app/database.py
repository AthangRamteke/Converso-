"""SQLAlchemy engine + session. SQLite locally, Postgres in production — same code."""
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings

connect_args = {"check_same_thread": False} if settings.DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(settings.DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    """FastAPI dependency: one session per request, always closed."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    from app import models  # noqa: F401  (registers tables on Base.metadata)

    Base.metadata.create_all(bind=engine)
    _add_missing_columns()


def _add_missing_columns() -> None:
    """create_all() creates missing tables but never alters existing ones.

    Columns added after the first deploy are added here, so the live Postgres
    database is upgraded in place (a tiny hand-rolled migration).
    """
    existing = {c["name"] for c in inspect(engine).get_columns("leads")}
    if "stage" not in existing:
        try:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE leads ADD COLUMN stage VARCHAR(20) NOT NULL DEFAULT 'new'"))
        except Exception:  # noqa: BLE001 — another cold-starting instance may have added it first
            pass
