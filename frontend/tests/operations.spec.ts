import { expect, test } from "playwright/test";
import {
  OPERATIONS_DATASET,
  assertOperationsIntegrity,
} from "../src/lib/operations-data";
import { selectOperationsPulse } from "../src/lib/operations-selectors";
import {
  selectDriverAssignment,
  selectFleetState,
  selectNeedsAttention,
  selectTelemetryHealth,
} from "../src/lib/dashboard-data";
import { createFleetVehicles } from "../src/lib/fleet-data";
import {
  createStoredWorkOrder,
} from "../src/lib/work-order-store";
import { GEOFENCE_ZONES } from "../src/lib/safety-data";
import {
  createGeozone,
  createRouteTemplate,
  loadRouteTemplates,
  resolveRouteTemplate,
  zoneToRouteStop,
} from "../src/lib/geozone-store";

test("canonical operations metrics remain deterministic", () => {
  assertOperationsIntegrity(OPERATIONS_DATASET);
  const pulse = selectOperationsPulse(
    OPERATIONS_DATASET,
    OPERATIONS_DATASET.referenceTimeMs
  );

  expect(OPERATIONS_DATASET.tasks).toHaveLength(15);
  expect(pulse.activeTaskCount).toBe(11);
  expect(pulse.lateTaskCount).toBe(2);
  expect(pulse.runningTripCount).toBe(6);
  expect(pulse.completedTodayCount).toBe(4);
  expect(pulse.onTimeRate).toBe(50);
  expect(pulse.lateTasks.map((task) => task.id)).toEqual([
    "task-002",
    "task-003",
  ]);
});

test("fleet overview selectors remain deterministic", () => {
  const nowMs = Date.parse("2026-06-20T12:00:00.000Z");
  const vehicles = createFleetVehicles(nowMs);
  const fleet = selectFleetState(vehicles);
  const telemetry = selectTelemetryHealth(vehicles, nowMs);
  const drivers = selectDriverAssignment(vehicles);
  const attention = selectNeedsAttention(vehicles, nowMs);

  expect(fleet).toEqual({
    total: 15,
    driving: 7,
    idle: 2,
    stopped: 5,
    offline: 1,
    unknown: 0,
  });
  expect(telemetry).toEqual({
    total: 15,
    fresh: 14,
    delayed: 0,
    notTransmitting: 1,
    unknown: 0,
  });
  expect(drivers).toEqual({ total: 15, assigned: 15, unassigned: 0 });
  expect(attention.map(({ vehicleId, issue, href }) => ({ vehicleId, issue, href }))).toEqual([
    { vehicleId: 20, issue: "not-transmitting", href: "/tracking?focus=20" },
  ]);
});

test("an Add Task action creates a canonical shipment task and planned trip", () => {
  const routeTemplate = loadRouteTemplates()[0];
  const resolved = resolveRouteTemplate(routeTemplate, GEOFENCE_ZONES);
  expect(resolved).toBeTruthy();

  const created = createStoredWorkOrder(
    {
      vehicleId: 1,
      routeTemplate,
      origin: zoneToRouteStop(resolved!.origin),
      destination: zoneToRouteStop(resolved!.destination),
      plannedStartAt: "2026-06-21T01:00:00.000Z",
      plannedEndAt: "2026-06-21T09:00:00.000Z",
      group: "Distribusi Nasional",
      completionMode: "manual",
    },
    Date.parse("2026-06-20T12:00:00.000Z"),
    1
  );

  expect(created.task.reference).toBe("WO-20260620-001");
  expect(created.task.name).toBe("Cikarang - Tanjung Priok");
  expect(created.task.status).toBe("assigned");
  expect(created.trip.status).toBe("planned");
  expect(created.trip.distanceKm).toBeGreaterThan(0);
  assertOperationsIntegrity({
    referenceTimeMs: OPERATIONS_DATASET.referenceTimeMs,
    tasks: [...OPERATIONS_DATASET.tasks, created.task],
    trips: [...OPERATIONS_DATASET.trips, created.trip],
    events: [...OPERATIONS_DATASET.events, created.event],
  });
});

test("a drawn geozone can become a From-To route template", () => {
  const nowMs = Date.parse("2026-06-20T12:00:00.000Z");
  const destination = createGeozone({
    name: "DC Surabaya",
    type: "Depot",
    lat: -7.2575,
    lng: 112.7521,
    radius: 600,
    notes: "Hub distribusi Jawa Timur",
  }, nowMs);
  const zones = [...GEOFENCE_ZONES, destination];
  const route = createRouteTemplate(
    "Cikarang - Surabaya",
    "zone-001",
    destination.id,
    zones,
    nowMs
  );

  expect(resolveRouteTemplate(route, zones)).toEqual({
    origin: GEOFENCE_ZONES[0],
    destination,
  });
  expect(() => createRouteTemplate("Invalid", destination.id, destination.id, zones, nowMs))
    .toThrow("Geozone asal dan tujuan harus berbeda");
});
