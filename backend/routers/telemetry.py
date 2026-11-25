import hmac
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..database import get_db
from ..models import TelemetryLog, TelemetryReceipt, Vehicle, VehicleStatus
from ..schemas import TelemetryInput, TraccarPositionInput
from ..services.operations import advance_operations_from_position
from ..traccar import normalize_position

logger = logging.getLogger(__name__)
router = APIRouter()


def status_from_position(speed: float, ignition: bool | None) -> VehicleStatus:
    if speed > 5:
        return VehicleStatus.DRIVING
    if ignition is True:
        return VehicleStatus.IDLE
    return VehicleStatus.STOPPED


def require_telemetry_write_token(token: str | None) -> None:
    """Protect non-Traccar writes without exposing an operator secret to the UI."""
    if not settings.TELEMETRY_WRITE_TOKEN:
        return
    if token is None or not hmac.compare_digest(token, settings.TELEMETRY_WRITE_TOKEN):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid telemetry write token",
        )


@router.post("/")
async def receive_telemetry(
    data: TelemetryInput,
    source: str = Header(default="manual", alias="X-Telemetry-Source"),
    token: str | None = Header(default=None, alias="X-Vanguard-Telemetry-Token"),
    db: AsyncSession = Depends(get_db),
):
    require_telemetry_write_token(token)
    source = source.strip().lower()
    if source not in {"manual", "simulator"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Unknown telemetry source")
    if data.vehicle_id in settings.traccar_device_vehicle_map.values():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Manual telemetry cannot overwrite a vehicle bound to physical GPS",
        )
    result = await db.execute(select(Vehicle).where(Vehicle.id == data.vehicle_id))
    vehicle = result.scalar_one_or_none()
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")

    vehicle.latitude = data.latitude
    vehicle.longitude = data.longitude
    vehicle.speed = data.speed
    vehicle.heading = data.heading
    vehicle.engine_on = data.engine_on
    vehicle.last_update = datetime.now(timezone.utc)

    if data.fuel_level is not None:
        vehicle.fuel_level = data.fuel_level

    if data.speed > 5:
        vehicle.status = VehicleStatus.DRIVING
    elif data.engine_on:
        vehicle.status = VehicleStatus.IDLE
    else:
        vehicle.status = VehicleStatus.STOPPED

    log = TelemetryLog(
        vehicle_id=data.vehicle_id,
        latitude=data.latitude,
        longitude=data.longitude,
        speed=data.speed,
        heading=data.heading,
        engine_on=data.engine_on,
        fuel_level=data.fuel_level,
        timestamp=datetime.now(timezone.utc),
    )
    db.add(log)

    await advance_operations_from_position(
        db,
        vehicle_id=vehicle.id,
        latitude=data.latitude,
        longitude=data.longitude,
        occurred_at=log.timestamp,
    )

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        logger.exception("Failed to commit telemetry for vehicle %d", data.vehicle_id)
        raise HTTPException(status_code=500, detail="Failed to save telemetry")

    from .ws import broadcast_vehicle_update

    await broadcast_vehicle_update(
        {
            "vehicle_id": vehicle.id,
            "plate_number": vehicle.plate_number,
            "latitude": data.latitude,
            "longitude": data.longitude,
            "speed": data.speed,
            "heading": data.heading,
            "status": vehicle.status.value,
            "engine_on": data.engine_on,
            "fuel_level": vehicle.fuel_level,
            "last_update": vehicle.last_update.isoformat(),
        }
    )

    return {"status": "ok"}


@router.post("/traccar/positions", status_code=status.HTTP_202_ACCEPTED)
async def receive_traccar_position(
    data: TraccarPositionInput,
    token: str | None = Header(default=None, alias="X-Vanguard-Token"),
    db: AsyncSession = Depends(get_db),
):
    if not settings.TRACCAR_FORWARD_TOKEN:
        logger.error("Traccar forwarding is not configured")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Traccar forwarding unavailable")
    if token is None or not hmac.compare_digest(token, settings.TRACCAR_FORWARD_TOKEN):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid telemetry token")

    vehicle_id = settings.traccar_device_vehicle_map.get(data.device_id)
    if vehicle_id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown Traccar device")

    normalized, ignored_reason = normalize_position(
        data,
        now=datetime.now(timezone.utc),
        max_age_seconds=settings.TRACCAR_MAX_POSITION_AGE_SECONDS,
        max_future_seconds=settings.TRACCAR_MAX_FUTURE_SECONDS,
    )
    if normalized is None:
        return {"status": "ignored", "reason": ignored_reason}

    receipt_result = await db.execute(
        select(TelemetryReceipt).where(
            TelemetryReceipt.source == "traccar",
            TelemetryReceipt.source_position_id == str(normalized.position_id),
        )
    )
    if receipt_result.scalar_one_or_none() is not None:
        return {"status": "duplicate"}

    vehicle_result = await db.execute(select(Vehicle).where(Vehicle.id == vehicle_id))
    vehicle = vehicle_result.scalar_one_or_none()
    if vehicle is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mapped vehicle not found")

    vehicle.latitude = normalized.latitude
    vehicle.longitude = normalized.longitude
    vehicle.speed = normalized.speed_kph
    vehicle.heading = normalized.heading
    vehicle.status = status_from_position(normalized.speed_kph, normalized.ignition)
    vehicle.last_update = normalized.timestamp
    if normalized.ignition is not None:
        vehicle.engine_on = normalized.ignition
    if normalized.fuel_level is not None:
        vehicle.fuel_level = normalized.fuel_level

    log = TelemetryLog(
            vehicle_id=vehicle.id,
            latitude=normalized.latitude,
            longitude=normalized.longitude,
            speed=normalized.speed_kph,
            heading=normalized.heading,
            engine_on=vehicle.engine_on,
            fuel_level=normalized.fuel_level,
            event_type="traccar_position",
            timestamp=normalized.timestamp,
        )
    db.add(log)
    db.add(
        TelemetryReceipt(
            source="traccar",
            source_position_id=str(normalized.position_id),
            vehicle_id=vehicle.id,
        )
    )
    await advance_operations_from_position(
        db,
        vehicle_id=vehicle.id,
        latitude=normalized.latitude,
        longitude=normalized.longitude,
        occurred_at=normalized.timestamp,
    )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return {"status": "duplicate"}
    except Exception:
        await db.rollback()
        logger.exception("Failed to persist Traccar position %s", normalized.position_id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to save telemetry")

    from .ws import broadcast_vehicle_update

    await broadcast_vehicle_update(
        {
            "vehicle_id": vehicle.id,
            "plate_number": vehicle.plate_number,
            "latitude": normalized.latitude,
            "longitude": normalized.longitude,
            "speed": normalized.speed_kph,
            "heading": normalized.heading,
            "status": vehicle.status.value,
            "engine_on": vehicle.engine_on,
            "fuel_level": vehicle.fuel_level,
            "last_update": normalized.timestamp.isoformat(),
            "telemetry_source": "physical",
            "satellites": normalized.satellites,
        }
    )
    return {"status": "accepted", "vehicle_id": vehicle.id}


@router.get("/history/{vehicle_id}")
async def get_telemetry_history(
    vehicle_id: int,
    limit: int = Query(default=100, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(TelemetryLog)
        .where(TelemetryLog.vehicle_id == vehicle_id)
        .order_by(TelemetryLog.timestamp.desc())
        .limit(limit)
    )
    logs = result.scalars().all()
    return [
        {
            "id": log.id,
            "latitude": log.latitude,
            "longitude": log.longitude,
            "speed": log.speed,
            "heading": log.heading,
            "engine_on": log.engine_on,
            "fuel_level": log.fuel_level,
            "timestamp": log.timestamp.isoformat(),
        }
        for log in logs
    ]
