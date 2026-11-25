import math
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Geofence, OperationalEvent, OperationalTask, OperationalTrip


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def event_id() -> str:
    return f"event-{uuid4().hex}"


def point_is_inside_geofence(latitude: float, longitude: float, geofence: Geofence) -> bool:
    """Return whether a telemetry point is within a circular geofence."""
    radius_km = (geofence.radius or 0) / 1000
    if radius_km <= 0:
        return False
    earth_radius_km = 6371.0088
    lat_a, lon_a, lat_b, lon_b = map(
        math.radians, (latitude, longitude, geofence.latitude, geofence.longitude)
    )
    haversine = (
        math.sin((lat_b - lat_a) / 2) ** 2
        + math.cos(lat_a) * math.cos(lat_b) * math.sin((lon_b - lon_a) / 2) ** 2
    )
    return earth_radius_km * 2 * math.atan2(math.sqrt(haversine), math.sqrt(1 - haversine)) <= radius_km


async def event_exists(db: AsyncSession, dedupe_key: str) -> bool:
    result = await db.execute(
        select(OperationalEvent.id).where(OperationalEvent.dedupe_key == dedupe_key)
    )
    return result.scalar_one_or_none() is not None


async def add_event_once(
    db: AsyncSession,
    *,
    dedupe_key: str,
    task: OperationalTask,
    trip: OperationalTrip,
    event_type: str,
    occurred_at: datetime,
    latitude: float | None = None,
    longitude: float | None = None,
    payload: dict | None = None,
) -> bool:
    if await event_exists(db, dedupe_key):
        return False
    db.add(
        OperationalEvent(
            id=event_id(),
            dedupe_key=dedupe_key,
            task_id=task.id,
            trip_id=trip.id,
            vehicle_id=task.vehicle_id,
            event_type=event_type,
            occurred_at=occurred_at,
            latitude=latitude,
            longitude=longitude,
            payload=payload,
        )
    )
    return True


async def advance_operations_from_position(
    db: AsyncSession,
    *,
    vehicle_id: int,
    latitude: float,
    longitude: float,
    occurred_at: datetime,
) -> list[str]:
    """Advance only active auto-geofence trips. Safe to call for duplicate telemetry."""
    result = await db.execute(
        select(OperationalTrip, OperationalTask)
        .join(OperationalTask, OperationalTrip.task_id == OperationalTask.id)
        .where(
            OperationalTrip.vehicle_id == vehicle_id,
            OperationalTrip.status.in_(("planned", "progress", "unloading")),
            OperationalTask.status.in_(("waiting", "assigned", "progress", "unloading")),
            OperationalTask.completion_mode == "geofence",
        )
        .order_by(OperationalTrip.sequence)
    )
    transitions: list[str] = []
    for trip, task in result.all():
        if trip.status == "planned" and trip.origin_geofence_id:
            origin = await db.get(Geofence, trip.origin_geofence_id)
            if origin and point_is_inside_geofence(latitude, longitude, origin):
                await add_event_once(
                    db,
                    dedupe_key=f"{trip.id}:origin-entered",
                    task=task,
                    trip=trip,
                    event_type="geofence-entered",
                    occurred_at=occurred_at,
                    latitude=latitude,
                    longitude=longitude,
                    payload={"geofence_id": origin.id, "geofence_name": origin.name},
                )
            elif origin and await event_exists(db, f"{trip.id}:origin-entered"):
                key = f"{trip.id}:departed"
                if await add_event_once(
                    db,
                    dedupe_key=key,
                    task=task,
                    trip=trip,
                    event_type="departed",
                    occurred_at=occurred_at,
                    latitude=latitude,
                    longitude=longitude,
                ):
                    trip.status = "progress"
                    trip.actual_departure_at = occurred_at
                    task.status = "progress"
                    task.actual_start_at = task.actual_start_at or occurred_at
                    transitions.append("departed")
                    await add_event_once(
                        db,
                        dedupe_key=f"{trip.id}:geofence-exited",
                        task=task,
                        trip=trip,
                        event_type="geofence-exited",
                        occurred_at=occurred_at,
                        latitude=latitude,
                        longitude=longitude,
                        payload={"geofence_id": origin.id, "geofence_name": origin.name},
                    )

        if trip.status == "progress" and trip.destination_geofence_id:
            destination = await db.get(Geofence, trip.destination_geofence_id)
            if destination and point_is_inside_geofence(latitude, longitude, destination):
                arrival_key = f"{trip.id}:arrived"
                if await add_event_once(
                    db,
                    dedupe_key=arrival_key,
                    task=task,
                    trip=trip,
                    event_type="arrived",
                    occurred_at=occurred_at,
                    latitude=latitude,
                    longitude=longitude,
                ):
                    trip.actual_arrival_at = occurred_at
                    trip.status = "completed"
                    task.status = "completed"
                    task.actual_end_at = occurred_at
                    await add_event_once(
                        db,
                        dedupe_key=f"{trip.id}:completed",
                        task=task,
                        trip=trip,
                        event_type="completed",
                        occurred_at=occurred_at,
                        latitude=latitude,
                        longitude=longitude,
                    )
                    transitions.extend(("arrived", "completed"))
                    await add_event_once(
                        db,
                        dedupe_key=f"{trip.id}:geofence-entered",
                        task=task,
                        trip=trip,
                        event_type="geofence-entered",
                        occurred_at=occurred_at,
                        latitude=latitude,
                        longitude=longitude,
                        payload={"geofence_id": destination.id, "geofence_name": destination.name},
                    )
    return transitions


async def transition_operation_task(
    db: AsyncSession,
    *,
    task: OperationalTask,
    transition: str,
    occurred_at: datetime | None = None,
) -> OperationalTrip:
    """Apply one valid manual lifecycle transition to a task's active trip."""
    now = occurred_at or utc_now()
    trips = sorted(task.trips, key=lambda item: item.sequence)
    trip = next((item for item in trips if item.status != "completed"), None)
    if trip is None:
        raise ValueError("Tugas sudah selesai")

    if transition == "start":
        if task.status not in ("waiting", "assigned") or trip.status != "planned":
            raise ValueError("Tugas tidak dapat dimulai dari status saat ini")
        task.status = "progress"
        task.actual_start_at = task.actual_start_at or now
        trip.status = "progress"
        trip.actual_departure_at = trip.actual_departure_at or now
        await add_event_once(
            db,
            dedupe_key=f"{trip.id}:departed",
            task=task,
            trip=trip,
            event_type="departed",
            occurred_at=now,
        )
    elif transition == "begin-unloading":
        if task.status != "progress" or trip.status != "progress":
            raise ValueError("Bongkar hanya dapat dimulai saat perjalanan berlangsung")
        task.status = "unloading"
        trip.status = "unloading"
        trip.actual_arrival_at = trip.actual_arrival_at or now
        await add_event_once(
            db,
            dedupe_key=f"{trip.id}:unloading-started",
            task=task,
            trip=trip,
            event_type="unloading-started",
            occurred_at=now,
        )
    elif transition == "complete":
        if task.status != "unloading" or trip.status != "unloading":
            raise ValueError("Tugas hanya dapat diselesaikan setelah proses bongkar")
        task.status = "completed"
        task.actual_end_at = now
        trip.status = "completed"
        trip.actual_arrival_at = trip.actual_arrival_at or now
        await add_event_once(
            db,
            dedupe_key=f"{trip.id}:completed",
            task=task,
            trip=trip,
            event_type="completed",
            occurred_at=now,
        )
    else:
        raise ValueError("Transisi operasi tidak dikenal")
    return trip
