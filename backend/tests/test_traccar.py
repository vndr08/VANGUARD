import unittest
from datetime import datetime, timedelta, timezone

from pydantic import ValidationError

from backend.config import Settings
from backend.schemas import TraccarPositionInput
from backend.traccar import normalize_position


NOW = datetime(2026, 11, 13, 7, 13, 43, tzinfo=timezone.utc)


def position_payload(**overrides):
    payload = {
        "id": 101,
        "deviceId": 1,
        "protocol": "gt06",
        "valid": True,
        "latitude": -6.2,
        "longitude": 106.8,
        "speed": 10,
        "course": 90,
        "fixTime": "2026-11-13T07:13:41Z",
        "attributes": {"sat": 5},
    }
    payload.update(overrides)
    return TraccarPositionInput.model_validate(payload)


class TraccarNormalizationTests(unittest.TestCase):
    def test_normalizes_valid_position_and_converts_knots(self):
        normalized, reason = normalize_position(
            position_payload(attributes={"sat": 5, "ignition": True, "fuelLevel": 55}),
            now=NOW,
            max_age_seconds=900,
            max_future_seconds=300,
        )
        self.assertIsNone(reason)
        self.assertIsNotNone(normalized)
        assert normalized is not None
        self.assertEqual(normalized.speed_kph, 18.52)
        self.assertEqual(normalized.timestamp, datetime(2026, 11, 13, 7, 13, 41, tzinfo=timezone.utc))
        self.assertEqual(normalized.satellites, 5)
        self.assertTrue(normalized.ignition)
        self.assertEqual(normalized.fuel_level, 55.0)

    def test_rejects_invalid_and_heartbeat_coordinates(self):
        for payload, expected_reason in (
            (position_payload(valid=False), "invalid_position"),
            (position_payload(latitude=0, longitude=0), "zero_coordinates"),
        ):
            normalized, reason = normalize_position(
                payload,
                now=NOW,
                max_age_seconds=900,
                max_future_seconds=300,
            )
            self.assertIsNone(normalized)
            self.assertEqual(reason, expected_reason)

    def test_rejects_gt06_status_heartbeat_even_when_coordinates_are_present(self):
        normalized, reason = normalize_position(
            position_payload(
                attributes={"type": 19},
                fixTime="2026-11-13T14:13:01Z",
                deviceTime="2026-11-13T07:33:48Z",
                serverTime="2026-11-13T07:33:48Z",
            ),
            now=NOW,
            max_age_seconds=900,
            max_future_seconds=300,
        )
        self.assertIsNone(normalized)
        self.assertEqual(reason, "heartbeat")

    def test_rejects_stale_and_future_positions(self):
        stale = position_payload(fixTime=(NOW - timedelta(minutes=16)).isoformat())
        future = position_payload(fixTime=(NOW + timedelta(minutes=6)).isoformat())
        for payload, expected_reason in ((stale, "stale_position"), (future, "future_position")):
            normalized, reason = normalize_position(
                payload,
                now=NOW,
                max_age_seconds=900,
                max_future_seconds=300,
            )
            self.assertIsNone(normalized)
            self.assertEqual(reason, expected_reason)

    def test_optional_values_are_not_invented(self):
        normalized, reason = normalize_position(
            position_payload(attributes={"sat": "unknown", "ignition": "true", "fuelLevel": 101}),
            now=NOW,
            max_age_seconds=900,
            max_future_seconds=300,
        )
        self.assertIsNone(reason)
        assert normalized is not None
        self.assertIsNone(normalized.satellites)
        self.assertIsNone(normalized.ignition)
        self.assertIsNone(normalized.fuel_level)

    def test_position_schema_rejects_bad_device_id(self):
        with self.assertRaises(ValidationError):
            position_payload(deviceId=0)


class TraccarConfigurationTests(unittest.TestCase):
    def test_parses_device_mapping(self):
        settings = Settings(TRACCAR_DEVICE_VEHICLE_MAP="1:1, 2:15")
        self.assertEqual(settings.traccar_device_vehicle_map, {1: 1, 2: 15})

    def test_rejects_bad_device_mapping(self):
        settings = Settings(TRACCAR_DEVICE_VEHICLE_MAP="not-a-mapping")
        with self.assertRaises(ValueError):
            _ = settings.traccar_device_vehicle_map
