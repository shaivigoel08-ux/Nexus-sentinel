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

    frontend_url: str = "http://localhost:3000"
    frontend_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    analyst_api_key: str = ""
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""
    llm_timeout_seconds: float = 12.0

    model_artifact_dir: str = "app/ml/artifacts"
    detection_threshold: float = 0.35
    simulation_tick_seconds: float = 2.0
    max_request_bytes: int = 1_048_576
    rate_limit_per_minute: int = 600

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
    def artifact_path(self) -> Path:
        path = Path(self.model_artifact_dir)
        if not path.is_absolute():
            path = BACKEND_DIR / path
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def effective_database_url(self) -> str:
        """Return configured DB URL, optionally falling back to local SQLite."""
        url = self.database_url
        if url.startswith("sqlite:"):
            return url
        if self.allow_sqlite_fallback and self._postgres_unreachable(url):
            return f"sqlite:///{BACKEND_DIR / 'nexus_sentinel.db'}"
        return url

    @staticmethod
    def _postgres_unreachable(url: str) -> bool:
        try:
            import psycopg

            # Short connect timeout so local startup never hangs without Docker.
            conn = psycopg.connect(url, connect_timeout=1)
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
