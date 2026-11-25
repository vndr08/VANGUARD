"""Normalization and validation for Traccar position forwarding."""

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from .schemas import TraccarPositionInput

KNOTS_TO_KPH = 1.852


@dataclass(frozen=True)
class NormalizedTraccarPosition:
    position_id: int
    device_id: int
    latitude: float
    longitude: float
    speed_kph: float
    heading: float
    timestamp: datetime
    ignition: bool | None
    fuel_level: float | None
    satellites: int | None


def normalize_position(
    position: TraccarPositionInput,
    *,
    now: datetime,
    max_age_seconds: int,
    max_future_seconds: int,
) -> tuple[NormalizedTraccarPosition | None, str | None]:
    """Accept only fresh, valid GPS positions and never promote heartbeats."""
    if not position.valid:
        return None, "invalid_position"
    if position.latitude == 0 and position.longitude == 0:
        return None, "zero_coordinates"

    attributes: dict[str, Any] = position.attributes
    # GT06 type 19 is a status/heartbeat message. It may carry the last GPS
    # fix, but it is not a new location and must never advance fleet position.
    if attributes.get("type") in {19, "19"}:
        return None, "heartbeat"

    timestamp = position.fix_time or position.device_time or position.server_time
    if timestamp is None:
        return None, "missing_timestamp"
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    else:
        timestamp = timestamp.astimezone(timezone.utc)

    now_utc = now.astimezone(timezone.utc)
    age_seconds = (now_utc - timestamp).total_seconds()
    if age_seconds > max_age_seconds:
        return None, "stale_position"
    if age_seconds < -max_future_seconds:
        return None, "future_position"

    ignition = attributes.get("ignition")
    if not isinstance(ignition, bool):
        ignition = None

    fuel_level = attributes.get("fuelLevel")
    if not isinstance(fuel_level, (int, float)) or not 0 <= fuel_level <= 100:
        fuel_level = None

    satellites = attributes.get("sat")
    if not isinstance(satellites, int) or satellites < 0:
        satellites = None

    return (
        NormalizedTraccarPosition(
            position_id=position.position_id,
            device_id=position.device_id,
            latitude=position.latitude,
            longitude=position.longitude,
            speed_kph=round(position.speed * KNOTS_TO_KPH, 2),
            heading=position.course % 360,
            timestamp=timestamp,
            ignition=ignition,
            fuel_level=float(fuel_level) if fuel_level is not None else None,
            satellites=satellites,
        ),
        None,
    )
