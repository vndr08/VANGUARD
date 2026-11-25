from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Driver, Geofence, OperationalEvent, OperationalTask, OperationalTrip, Vehicle
from ..security import require_operator_write_token
from ..schemas import (
    OperationalTaskCreate,
    OperationalTaskResponse,
    OperationalTaskTransitionInput,
    OperationalTripResponse,
    OperationsSnapshotResponse,
    RouteStopInput,
)
from ..services.operations import add_event_once, transition_operation_task

router = APIRouter()


def to_trip_response(trip: OperationalTrip) -> OperationalTripResponse:
    return OperationalTripResponse(
        id=trip.id,
        task_id=trip.task_id,
        vehicle_id=trip.vehicle_id,
        sequence=trip.sequence,
        trip_type=trip.trip_type,
        status=trip.status,
        origin=RouteStopInput(
            name=trip.origin_name,
            latitude=trip.origin_latitude,
            longitude=trip.origin_longitude,
            geofence_id=trip.origin_geofence_id,
        ),
        destination=RouteStopInput(
            name=trip.destination_name,
            latitude=trip.destination_latitude,
            longitude=trip.destination_longitude,
            geofence_id=trip.destination_geofence_id,
        ),
        planned_departure_at=trip.planned_departure_at,
        planned_arrival_at=trip.planned_arrival_at,
        actual_departure_at=trip.actual_departure_at,
        actual_arrival_at=trip.actual_arrival_at,
        distance_km=trip.distance_km,
        traveled_km=trip.traveled_km,
        average_speed_kph=trip.average_speed_kph,
    )


def to_task_response(task: OperationalTask) -> OperationalTaskResponse:
    return OperationalTaskResponse(
        id=task.id,
        reference=task.reference,
        name=task.name,
        description=task.description,
        group_name=task.group_name,
        vehicle_id=task.vehicle_id,
        driver_id=task.driver_id,
        status=task.status,
        completion_mode=task.completion_mode,
        planned_start_at=task.planned_start_at,
        planned_end_at=task.planned_end_at,
        actual_start_at=task.actual_start_at,
        actual_end_at=task.actual_end_at,
        created_at=task.created_at,
        trips=[to_trip_response(trip) for trip in sorted(task.trips, key=lambda item: item.sequence)],
    )


async def validate_route_stops(db: AsyncSession, task: OperationalTaskCreate) -> None:
    geofence_ids = {
        stop.geofence_id
        for trip in task.trips
        for stop in (trip.origin, trip.destination)
        if stop.geofence_id is not None
    }
    if not geofence_ids:
        return
    found = set(
        (await db.execute(select(Geofence.id).where(Geofence.id.in_(geofence_ids)))).scalars().all()
    )
    if found != geofence_ids:
        raise HTTPException(status_code=422, detail="Satu atau lebih geofence tidak ditemukan")


@router.get("/", response_model=OperationsSnapshotResponse)
async def get_operations(db: AsyncSession = Depends(get_db)):
    task_result = await db.execute(
        select(OperationalTask)
        .options(selectinload(OperationalTask.trips))
        .order_by(OperationalTask.planned_start_at.desc())
    )
    trips_result = await db.execute(select(OperationalTrip).order_by(OperationalTrip.planned_departure_at.desc()))
    events_result = await db.execute(select(OperationalEvent).order_by(OperationalEvent.occurred_at.desc()))
    return OperationsSnapshotResponse(
        tasks=[to_task_response(task) for task in task_result.scalars().unique().all()],
        trips=[to_trip_response(trip) for trip in trips_result.scalars().all()],
        events=events_result.scalars().all(),
    )


@router.post("/tasks", response_model=OperationalTaskResponse, status_code=status.HTTP_201_CREATED)
async def create_task(
    data: OperationalTaskCreate,
    _: None = Depends(require_operator_write_token),
    db: AsyncSession = Depends(get_db),
):
    if data.planned_end_at <= data.planned_start_at:
        raise HTTPException(status_code=422, detail="Target tiba harus setelah waktu mulai")
    if any(trip.planned_arrival_at <= trip.planned_departure_at for trip in data.trips):
        raise HTTPException(status_code=422, detail="Jadwal perjalanan tidak valid")
    if (await db.execute(select(OperationalTask.id).where(OperationalTask.reference == data.reference))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Referensi task sudah digunakan")
    if not await db.get(Vehicle, data.vehicle_id):
        raise HTTPException(status_code=404, detail="Unit tidak ditemukan")
    if data.driver_id and not await db.get(Driver, data.driver_id):
        raise HTTPException(status_code=404, detail="Pengemudi tidak ditemukan")
    await validate_route_stops(db, data)

    now = datetime.now(timezone.utc)
    task = OperationalTask(
        id=f"task-{uuid4().hex}",
        reference=data.reference.strip(),
        name=data.name.strip(),
        description=data.description.strip() if data.description else None,
        group_name=data.group_name.strip(),
        vehicle_id=data.vehicle_id,
        driver_id=data.driver_id,
        completion_mode=data.completion_mode,
        status="assigned",
        planned_start_at=data.planned_start_at,
        planned_end_at=data.planned_end_at,
    )
    db.add(task)
    trips: list[OperationalTrip] = []
    for index, item in enumerate(data.trips, start=1):
        trip = OperationalTrip(
            id=f"trip-{uuid4().hex}",
            task_id=task.id,
            vehicle_id=task.vehicle_id,
            sequence=index,
            trip_type=item.trip_type,
            status="planned",
            origin_geofence_id=item.origin.geofence_id,
            destination_geofence_id=item.destination.geofence_id,
            origin_name=item.origin.name.strip(),
            origin_latitude=item.origin.latitude,
            origin_longitude=item.origin.longitude,
            destination_name=item.destination.name.strip(),
            destination_latitude=item.destination.latitude,
            destination_longitude=item.destination.longitude,
            planned_departure_at=item.planned_departure_at,
            planned_arrival_at=item.planned_arrival_at,
            distance_km=item.distance_km,
        )
        db.add(trip)
        trips.append(trip)
    await add_event_once(
        db,
        dedupe_key=f"{task.id}:assigned",
        task=task,
        trip=trips[0],
        event_type="assigned",
        occurred_at=now,
    )
    await db.commit()
    await db.refresh(task, attribute_names=["trips"])
    return to_task_response(task)


@router.post("/tasks/{task_id}/transition", response_model=OperationalTaskResponse)
async def transition_task(
    task_id: str,
    data: OperationalTaskTransitionInput,
    _: None = Depends(require_operator_write_token),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(OperationalTask)
        .where(OperationalTask.id == task_id)
        .options(selectinload(OperationalTask.trips))
    )
    task = result.scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Tugas tidak ditemukan")
    try:
        await transition_operation_task(db, task=task, transition=data.transition)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    await db.commit()
    await db.refresh(task, attribute_names=["trips"])
    return to_task_response(task)
