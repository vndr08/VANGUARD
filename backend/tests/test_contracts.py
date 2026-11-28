import unittest

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.config import Settings
from backend.main import app
from backend.routers import telemetry
from backend.security import require_operator_write_token
from backend.schemas import GeofenceCreate, OperationalTaskCreate, OperationalTaskTransitionInput, TelemetryInput
from backend.services.operations import point_is_inside_geofence
from backend.models import Geofence


class TelemetryInputContractTests(unittest.TestCase):
    def test_accepts_valid_payload(self):
        payload = TelemetryInput(
            vehicle_id=1,
            latitude=-6.2,
            longitude=106.8,
            speed=42.5,
            heading=180,
            engine_on=True,
            fuel_level=55,
        )
        self.assertEqual(payload.vehicle_id, 1)

    def test_rejects_invalid_coordinates(self):
        with self.assertRaises(ValidationError):
            TelemetryInput(vehicle_id=1, latitude=-91, longitude=181)

    def test_rejects_invalid_vehicle_metrics(self):
        with self.assertRaises(ValidationError):
            TelemetryInput(
                vehicle_id=0,
                latitude=-6.2,
                longitude=106.8,
                speed=-1,
                heading=360,
                fuel_level=101,
            )


class ApplicationContractTests(unittest.TestCase):
    def test_required_routes_are_registered(self):
        routes = set(app.openapi()["paths"])
        self.assertTrue(
            {
                "/api/health",
                "/api/vehicles/",
                "/api/telemetry/",
                "/api/telemetry/traccar/positions",
                "/api/dashboard/stats",
                "/api/geofences/",
                "/api/operations/",
                "/api/operations/tasks",
                "/api/operations/tasks/{task_id}/transition",
            }.issubset(routes)
        )


class WebSocketContractTests(unittest.TestCase):
    def test_tracking_websocket_connects(self):
        client = TestClient(app)
        try:
            with client.websocket_connect("/ws/tracking"):
                pass
        finally:
            client.close()


class OperationsContractTests(unittest.TestCase):
    def test_geofence_contract_rejects_invalid_radius(self):
        with self.assertRaises(ValidationError):
            GeofenceCreate(
                name="DC Bekasi",
                latitude=-6.23,
                longitude=106.99,
                radius=10,
            )

    def test_task_requires_a_valid_trip_schedule(self):
        task = OperationalTaskCreate.model_validate(
            {
                "reference": "OPS-001",
                "name": "Bekasi ke Surabaya",
                "vehicle_id": 1,
                "planned_start_at": "2026-11-19T01:00:00Z",
                "planned_end_at": "2026-11-20T01:00:00Z",
                "trips": [
                    {
                        "origin": {"name": "Bekasi DC", "latitude": -6.23, "longitude": 106.99},
                        "destination": {"name": "Surabaya Hub", "latitude": -7.25, "longitude": 112.75},
                        "planned_departure_at": "2026-11-19T01:00:00Z",
                        "planned_arrival_at": "2026-11-20T01:00:00Z",
                    }
                ],
            }
        )
        self.assertEqual(task.trips[0].trip_type, "main-trip")

    def test_geofence_distance_is_calculated_without_display_text(self):
        geofence = Geofence(name="Bekasi", latitude=-6.23, longitude=106.99, radius=500)
        self.assertTrue(point_is_inside_geofence(-6.2305, 106.9905, geofence))
        self.assertFalse(point_is_inside_geofence(-6.4, 106.8, geofence))

    def test_task_transition_contract_rejects_unknown_lifecycle_action(self):
        with self.assertRaises(ValidationError):
            OperationalTaskTransitionInput(transition="pause")

    def test_cors_origins_are_configurable(self):
        settings = Settings(CORS_ORIGINS="https://ops.example.com, https://backup.example.com")
        self.assertEqual(
            settings.cors_origins,
            ["https://ops.example.com", "https://backup.example.com"],
        )

    def test_managed_postgres_url_uses_async_driver(self):
        settings = Settings(DATABASE_URL="postgresql://user:password@db.example.com/vanguard")
        self.assertEqual(
            settings.database_url,
            "postgresql+asyncpg://user:password@db.example.com/vanguard",
        )

    def test_production_rejects_sqlite(self):
        settings = Settings(ENVIRONMENT="production", DATABASE_URL="sqlite+aiosqlite:///./vanguard.db")
        with self.assertRaisesRegex(RuntimeError, "persistent PostgreSQL"):
            settings.validate_runtime_requirements()

    def test_staging_rejects_sqlite(self):
        settings = Settings(ENVIRONMENT="staging", DATABASE_URL="sqlite+aiosqlite:///./vanguard.db")
        with self.assertRaisesRegex(RuntimeError, "persistent PostgreSQL"):
            settings.validate_runtime_requirements()


class PhysicalTelemetryBoundaryTests(unittest.TestCase):
    payload = {
        "id": 501,
        "deviceId": 1,
        "protocol": "gt06",
        "valid": True,
        "latitude": -6.2,
        "longitude": 106.8,
        "speed": 0,
        "course": 0,
        "fixTime": "2026-11-13T07:13:41Z",
        "attributes": {},
    }

    def setUp(self):
        self.old_token = telemetry.settings.TRACCAR_FORWARD_TOKEN
        self.old_mapping = telemetry.settings.TRACCAR_DEVICE_VEHICLE_MAP
        telemetry.settings.TRACCAR_FORWARD_TOKEN = "test-token"
        telemetry.settings.TRACCAR_DEVICE_VEHICLE_MAP = "1:1"
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        telemetry.settings.TRACCAR_FORWARD_TOKEN = self.old_token
        telemetry.settings.TRACCAR_DEVICE_VEHICLE_MAP = self.old_mapping

    def test_traccar_ingestion_requires_token(self):
        response = self.client.post("/api/telemetry/traccar/positions", json=self.payload)
        self.assertEqual(response.status_code, 401)

    def test_simulator_cannot_overwrite_mapped_physical_vehicle(self):
        response = self.client.post(
            "/api/telemetry/",
            headers={"X-Telemetry-Source": "simulator"},
            json={
                "vehicle_id": 1,
                "latitude": -6.2,
                "longitude": 106.8,
                "speed": 0,
                "heading": 0,
                "engine_on": False,
            },
        )
        self.assertEqual(response.status_code, 409)

    def test_manual_telemetry_cannot_overwrite_mapped_physical_vehicle(self):
        response = self.client.post(
            "/api/telemetry/",
            json={
                "vehicle_id": 1,
                "latitude": -6.2,
                "longitude": 106.8,
                "speed": 0,
                "heading": 0,
                "engine_on": False,
            },
        )
        self.assertEqual(response.status_code, 409)

    def test_manual_telemetry_requires_configured_write_token(self):
        previous_token = telemetry.settings.TELEMETRY_WRITE_TOKEN
        telemetry.settings.TELEMETRY_WRITE_TOKEN = "write-token"
        try:
            response = self.client.post(
                "/api/telemetry/",
                json={
                    "vehicle_id": 2,
                    "latitude": -6.2,
                    "longitude": 106.8,
                    "speed": 0,
                    "heading": 0,
                    "engine_on": False,
                },
            )
        finally:
            telemetry.settings.TELEMETRY_WRITE_TOKEN = previous_token
        self.assertEqual(response.status_code, 401)

    def test_operator_writes_require_configured_write_token(self):
        previous_token = telemetry.settings.OPERATOR_WRITE_TOKEN
        telemetry.settings.OPERATOR_WRITE_TOKEN = "operator-token"
        try:
            with self.assertRaisesRegex(Exception, "Invalid operator write token"):
                require_operator_write_token(None)
            require_operator_write_token("operator-token")
        finally:
            telemetry.settings.OPERATOR_WRITE_TOKEN = previous_token


if __name__ == "__main__":
    unittest.main()
