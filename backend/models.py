import enum
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base


class VehicleStatus(str, enum.Enum):
    DRIVING = "driving"
    IDLE = "idle"
    STOPPED = "stopped"
    OFFLINE = "offline"


class Vehicle(Base):
    __tablename__ = "vehicles"

    id = Column(Integer, primary_key=True, index=True)
    plate_number = Column(String(20), unique=True, nullable=False, index=True)
    vehicle_type = Column(String(50))
    brand = Column(String(50))
    model = Column(String(100))
    year = Column(Integer)
    color = Column(String(30), default="White")
    status = Column(String(20), default=VehicleStatus.OFFLINE)
    driver_id = Column(Integer, ForeignKey("drivers.id"), nullable=True)
    speed = Column(Float, default=0)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    heading = Column(Float, default=0)
    engine_on = Column(Boolean, default=False)
    fuel_level = Column(Float, default=100)
    odometer = Column(Float, default=0)
    last_update = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    driver = relationship("Driver", back_populates="vehicle")
    telemetry_logs = relationship("TelemetryLog", back_populates="vehicle")
    operational_tasks = relationship("OperationalTask", back_populates="vehicle")
    operational_trips = relationship("OperationalTrip", back_populates="vehicle")


class Driver(Base):
    __tablename__ = "drivers"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    phone = Column(String(20))
    license_number = Column(String(50))
    license_type = Column(String(10), default="B2")
    rfid_tag = Column(String(50), unique=True, nullable=True)
    status = Column(String(20), default="active")
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    vehicle = relationship("Vehicle", back_populates="driver", uselist=False)
    operational_tasks = relationship("OperationalTask", back_populates="driver")


class TelemetryLog(Base):
    __tablename__ = "telemetry_logs"

    id = Column(Integer, primary_key=True, index=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.id"), nullable=False, index=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    speed = Column(Float, default=0)
    heading = Column(Float, default=0)
    engine_on = Column(Boolean, default=False)
    fuel_level = Column(Float, nullable=True)
    odometer = Column(Float, nullable=True)
    event_type = Column(String(30), nullable=True)
    timestamp = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)

    vehicle = relationship("Vehicle", back_populates="telemetry_logs")


class TelemetryReceipt(Base):
    """Idempotency record for telemetry received from an external gateway."""

    __tablename__ = "telemetry_receipts"
    __table_args__ = (
        UniqueConstraint("source", "source_position_id", name="uq_telemetry_receipt_source_position"),
    )

    id = Column(Integer, primary_key=True, index=True)
    source = Column(String(30), nullable=False)
    source_position_id = Column(String(64), nullable=False)
    vehicle_id = Column(Integer, ForeignKey("vehicles.id"), nullable=False, index=True)
    received_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


class Geofence(Base):
    __tablename__ = "geofences"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(255), nullable=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    radius = Column(Float, nullable=False, default=500)
    fence_type = Column(String(20), default="checkpoint")
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class OperationalTask(Base):
    """A persisted dispatch task. IDs are stable external references, not display text."""

    __tablename__ = "operational_tasks"

    id = Column(String(64), primary_key=True)
    reference = Column(String(64), unique=True, nullable=False, index=True)
    name = Column(String(160), nullable=False)
    description = Column(String(500), nullable=True)
    group_name = Column(String(100), nullable=False, default="Operasional")
    vehicle_id = Column(Integer, ForeignKey("vehicles.id"), nullable=False, index=True)
    driver_id = Column(Integer, ForeignKey("drivers.id"), nullable=True, index=True)
    status = Column(String(24), nullable=False, default="assigned", index=True)
    completion_mode = Column(String(16), nullable=False, default="manual")
    planned_start_at = Column(DateTime(timezone=True), nullable=False)
    planned_end_at = Column(DateTime(timezone=True), nullable=False)
    actual_start_at = Column(DateTime(timezone=True), nullable=True)
    actual_end_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    vehicle = relationship("Vehicle", back_populates="operational_tasks")
    driver = relationship("Driver", back_populates="operational_tasks")
    trips = relationship("OperationalTrip", back_populates="task", cascade="all, delete-orphan")
    events = relationship("OperationalEvent", back_populates="task", cascade="all, delete-orphan")


class OperationalTrip(Base):
    __tablename__ = "operational_trips"

    id = Column(String(64), primary_key=True)
    task_id = Column(String(64), ForeignKey("operational_tasks.id"), nullable=False, index=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.id"), nullable=False, index=True)
    sequence = Column(Integer, nullable=False, default=1)
    trip_type = Column(String(24), nullable=False, default="main-trip")
    status = Column(String(24), nullable=False, default="planned", index=True)
    origin_geofence_id = Column(Integer, ForeignKey("geofences.id"), nullable=True)
    destination_geofence_id = Column(Integer, ForeignKey("geofences.id"), nullable=True)
    origin_name = Column(String(160), nullable=False)
    origin_latitude = Column(Float, nullable=False)
    origin_longitude = Column(Float, nullable=False)
    destination_name = Column(String(160), nullable=False)
    destination_latitude = Column(Float, nullable=False)
    destination_longitude = Column(Float, nullable=False)
    planned_departure_at = Column(DateTime(timezone=True), nullable=False)
    planned_arrival_at = Column(DateTime(timezone=True), nullable=False)
    actual_departure_at = Column(DateTime(timezone=True), nullable=True)
    actual_arrival_at = Column(DateTime(timezone=True), nullable=True)
    distance_km = Column(Float, nullable=True)
    traveled_km = Column(Float, nullable=False, default=0)
    average_speed_kph = Column(Float, nullable=True)

    task = relationship("OperationalTask", back_populates="trips")
    vehicle = relationship("Vehicle", back_populates="operational_trips")
    origin_geofence = relationship("Geofence", foreign_keys=[origin_geofence_id])
    destination_geofence = relationship("Geofence", foreign_keys=[destination_geofence_id])
    events = relationship("OperationalEvent", back_populates="trip", cascade="all, delete-orphan")


class OperationalEvent(Base):
    __tablename__ = "operational_events"
    __table_args__ = (UniqueConstraint("dedupe_key", name="uq_operational_event_dedupe_key"),)

    id = Column(String(64), primary_key=True)
    dedupe_key = Column(String(160), nullable=False)
    task_id = Column(String(64), ForeignKey("operational_tasks.id"), nullable=False, index=True)
    trip_id = Column(String(64), ForeignKey("operational_trips.id"), nullable=False, index=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.id"), nullable=False, index=True)
    event_type = Column(String(32), nullable=False, index=True)
    occurred_at = Column(DateTime(timezone=True), nullable=False, index=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    payload = Column(JSON, nullable=True)

    task = relationship("OperationalTask", back_populates="events")
    trip = relationship("OperationalTrip", back_populates="events")
