import os
from pathlib import Path

from pydantic_settings import BaseSettings


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATABASE_URL = f"sqlite+aiosqlite:///{PROJECT_ROOT / 'vanguard.db'}"


class Settings(BaseSettings):
    DATABASE_URL: str = DEFAULT_DATABASE_URL
    ENVIRONMENT: str = "development"
    REDIS_URL: str = "redis://localhost:6379"
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"
    APP_NAME: str = "VANGUARD Fleet Intelligence"
    VERSION: str = "1.0.0"
    TRACCAR_FORWARD_TOKEN: str = ""
    TRACCAR_DEVICE_VEHICLE_MAP: str = ""
    TRACCAR_MAX_POSITION_AGE_SECONDS: int = 900
    TRACCAR_MAX_FUTURE_SECONDS: int = 300
    TELEMETRY_WRITE_TOKEN: str = ""
    OPERATOR_WRITE_TOKEN: str = ""

    model_config = {"env_file": ".env"}

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() == "production"

    @property
    def is_hosted(self) -> bool:
        """Whether this process is serving a persistent public environment."""
        return self.ENVIRONMENT.lower() in {"staging", "production"} or os.getenv("RENDER") == "true"

    @property
    def database_url(self) -> str:
        """Normalize managed PostgreSQL URLs for SQLAlchemy's async driver."""
        if self.DATABASE_URL.startswith("postgres://"):
            return "postgresql+asyncpg://" + self.DATABASE_URL.removeprefix("postgres://")
        if self.DATABASE_URL.startswith("postgresql://"):
            return "postgresql+asyncpg://" + self.DATABASE_URL.removeprefix("postgresql://")
        return self.DATABASE_URL

    def validate_runtime_requirements(self) -> None:
        if not self.is_hosted:
            return
        if not self.database_url.startswith("postgresql+asyncpg://"):
            raise RuntimeError("Hosted environments require DATABASE_URL for a persistent PostgreSQL database")
        if not self.TRACCAR_FORWARD_TOKEN:
            raise RuntimeError("Hosted environments require TRACCAR_FORWARD_TOKEN")
        if not self.TELEMETRY_WRITE_TOKEN:
            raise RuntimeError("Hosted environments require TELEMETRY_WRITE_TOKEN")
        if not self.OPERATOR_WRITE_TOKEN:
            raise RuntimeError("Hosted environments require OPERATOR_WRITE_TOKEN")

    @property
    def traccar_device_vehicle_map(self) -> dict[int, int]:
        mappings: dict[int, int] = {}
        for entry in self.TRACCAR_DEVICE_VEHICLE_MAP.split(","):
            value = entry.strip()
            if not value:
                continue
            try:
                device_id, vehicle_id = (int(part.strip()) for part in value.split(":", 1))
            except ValueError as exc:
                raise ValueError(
                    "TRACCAR_DEVICE_VEHICLE_MAP must use device_id:vehicle_id pairs"
                ) from exc
            if device_id <= 0 or vehicle_id <= 0:
                raise ValueError("Traccar device and VANGUARD vehicle IDs must be positive")
            mappings[device_id] = vehicle_id
        return mappings


settings = Settings()
