from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

from .models import VehicleStatus


class VehicleBase(BaseModel):
    plate_number: str
    vehicle_type: str
    brand: str
    model: str
    year: int


class VehicleResponse(VehicleBase):
    id: int
    status: VehicleStatus
    speed: float
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    heading: float = 0
    engine_on: bool = False
    fuel_level: float = 100
    odometer: float = 0
    last_update: datetime
    driver_name: Optional[str] = None
    telemetry_source: Optional[str] = None

    model_config = {"from_attributes": True}


class TelemetryInput(BaseModel):
    vehicle_id: int = Field(gt=0)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    speed: float = Field(default=0, ge=0, le=300)
    heading: float = Field(default=0, ge=0, lt=360)
    engine_on: bool = False
    fuel_level: Optional[float] = Field(default=None, ge=0, le=100)


class TraccarPositionInput(BaseModel):
    """Subset of Traccar's documented JSON position forwarding payload."""

    position_id: int = Field(alias="id", gt=0)
    device_id: int = Field(alias="deviceId", gt=0)
    protocol: str = Field(min_length=1, max_length=64)
    valid: bool
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    speed: float = Field(default=0, ge=0, le=500)
    course: float = Field(default=0, ge=0, le=360)
    device_time: Optional[datetime] = Field(default=None, alias="deviceTime")
    fix_time: Optional[datetime] = Field(default=None, alias="fixTime")
    server_time: Optional[datetime] = Field(default=None, alias="serverTime")
    attributes: dict[str, Any] = Field(default_factory=dict)

    model_config = {"populate_by_name": True}


class DashboardStats(BaseModel):
    total_vehicles: int
    driving: int
    idle: int
    stopped: int
    offline: int
    total_drivers: int
    avg_speed: float
    alerts: int


class GeofenceResponse(BaseModel):
    id: int
    name: str
    description: Optional[str] = None
    latitude: float
    longitude: float
    radius: float
    fence_type: str

    model_config = {"from_attributes": True}


class GeofenceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    radius: float = Field(default=500, ge=50, le=5000)
    fence_type: str = Field(default="checkpoint", min_length=1, max_length=20)


TaskStatus = Literal["waiting", "assigned", "progress", "unloading", "completed", "cancelled"]
TripStatus = Literal["planned", "progress", "unloading", "completed", "cancelled"]
TripType = Literal["pre-trip", "main-trip", "return"]
CompletionMode = Literal["manual", "geofence"]
OperationalTransition = Literal["start", "begin-unloading", "complete"]


class RouteStopInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    geofence_id: int | None = Field(default=None, gt=0)


class OperationalTripCreate(BaseModel):
    trip_type: TripType = "main-trip"
    origin: RouteStopInput
    destination: RouteStopInput
    planned_departure_at: datetime
    planned_arrival_at: datetime
    distance_km: float | None = Field(default=None, ge=0)


class OperationalTaskCreate(BaseModel):
    reference: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=500)
    group_name: str = Field(default="Operasional", min_length=1, max_length=100)
    vehicle_id: int = Field(gt=0)
    driver_id: int | None = Field(default=None, gt=0)
    completion_mode: CompletionMode = "manual"
    planned_start_at: datetime
    planned_end_at: datetime
    trips: list[OperationalTripCreate] = Field(min_length=1, max_length=20)


class OperationalTaskTransitionInput(BaseModel):
    transition: OperationalTransition


class OperationalEventResponse(BaseModel):
    id: str
    task_id: str
    trip_id: str
    vehicle_id: int
    event_type: str
    occurred_at: datetime
    latitude: float | None = None
    longitude: float | None = None
    payload: dict[str, Any] | None = None

    model_config = {"from_attributes": True}


class OperationalTripResponse(BaseModel):
    id: str
    task_id: str
    vehicle_id: int
    sequence: int
    trip_type: str
    status: str
    origin: RouteStopInput
    destination: RouteStopInput
    planned_departure_at: datetime
    planned_arrival_at: datetime
    actual_departure_at: datetime | None = None
    actual_arrival_at: datetime | None = None
    distance_km: float | None = None
    traveled_km: float
    average_speed_kph: float | None = None


class OperationalTaskResponse(BaseModel):
    id: str
    reference: str
    name: str
    description: str | None = None
    group_name: str
    vehicle_id: int
    driver_id: int | None = None
    status: str
    completion_mode: str
    planned_start_at: datetime
    planned_end_at: datetime
    actual_start_at: datetime | None = None
    actual_end_at: datetime | None = None
    created_at: datetime
    trips: list[OperationalTripResponse]


class OperationsSnapshotResponse(BaseModel):
    tasks: list[OperationalTaskResponse]
    trips: list[OperationalTripResponse]
    events: list[OperationalEventResponse]
