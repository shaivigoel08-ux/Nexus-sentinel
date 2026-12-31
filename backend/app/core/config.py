"""Environment-driven application settings. No secrets are hardcoded here."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "NEXUS SENTINEL"
    app_version: str = "1.0.0"
    debug: bool = False
    environment: str = "development"

    database_url: str = "postgresql://postgres:postgres@localhost:5432/nexus_sentinel"
    allow_sqlite_fallback: bool = False
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_pool_recycle_seconds: int = 280
    db_pool_timeout_seconds: int = 15
    db_connect_timeout_seconds: int = 10
    db_startup_max_retries: int = 3
    db_startup_retry_delay_seconds: float = 2.0

    frontend_url: str = "http://localhost:3000"
    frontend_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    trusted_proxy_headers: bool = False

    analyst_api_key: str = ""
    operator_id: str = ""
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""
    llm_timeout_seconds: float = 12.0

    model_artifact_dir: str = "app/ml/artifacts"
    detection_threshold: float = 0.35
    simulation_tick_seconds: float = 2.0
    max_request_bytes: int = 1_048_576
    rate_limit_per_minute: int = 600
    rate_limit_max_keys: int = 5000
    max_telemetry_events: int = 25000
    max_detections: int = 10000
    max_audit_logs: int = 50000
    retention_batch_size: int = 500
    retention_tick_interval: int = 50
    max_websocket_connections: int = 100
    ws_send_timeout_seconds: float = 5.0
    ws_max_message_bytes: int = 4096

    @field_validator("frontend_origins")
    @classmethod
    def normalize_origins(cls, value: str) -> str:
        return ",".join(origin.strip().rstrip("/") for origin in value.split(",") if origin.strip())

    @property
    def allowed_origins(self) -> List[str]:
        origins = [o.strip().rstrip("/") for o in self.frontend_origins.split(",") if o.strip()]
        if self.frontend_url and self.frontend_url.rstrip("/") not in origins:
            origins.append(self.frontend_url.rstrip("/"))
        return origins

    @property
    def normalized_allowed_origins(self) -> set[str]:
        return {o.strip().rstrip("/").lower() for o in self.allowed_origins if o.strip()}

    @property
    def artifact_path(self) -> Path:
        path = Path(self.model_artifact_dir)
        if not path.is_absolute():
            path = BACKEND_DIR / path
        path.mkdir(parents=True, exist_ok=True)
        return path

    @staticmethod
    def normalize_database_url(url: str) -> str:
        """Ensure PostgreSQL URLs use the installed psycopg v3 SQLAlchemy dialect."""
        cleaned = url.strip()
        if cleaned.startswith("postgres://"):
            return "postgresql+psycopg://" + cleaned[len("postgres://") :]
        if cleaned.startswith("postgresql://"):
            return "postgresql+psycopg://" + cleaned[len("postgresql://") :]
        return cleaned

    @staticmethod
    def psycopg_connect_url(url: str) -> str:
        """Convert SQLAlchemy psycopg URL back to standard postgresql:// for raw psycopg.connect."""
        cleaned = url.strip()
        if cleaned.startswith("postgresql+psycopg://"):
            return "postgresql://" + cleaned[len("postgresql+psycopg://") :]
        if cleaned.startswith("postgres://"):
            return "postgresql://" + cleaned[len("postgres://") :]
        return cleaned

    @property
    def effective_database_url(self) -> str:
        """Return normalized DB URL, optionally falling back to local SQLite."""
        url = self.normalize_database_url(self.database_url)
        if url.startswith("sqlite:"):
            return url
        if self.allow_sqlite_fallback and self._postgres_unreachable(url):
            return f"sqlite:///{BACKEND_DIR / 'nexus_sentinel.db'}"
        return url

    @classmethod
    def _postgres_unreachable(cls, url: str) -> bool:
        try:
            import psycopg

            # Short connect timeout so local startup never hangs without Docker.
            conn = psycopg.connect(cls.psycopg_connect_url(url), connect_timeout=2)
            conn.close()
            return False
        except Exception:
            return True

    @property
    def llm_enabled(self) -> bool:
        return bool(self.llm_api_key and self.llm_base_url and self.llm_model)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
os.environ.setdefault("PYTHONHASHSEED", "42")
