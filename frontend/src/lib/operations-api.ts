import type {
  OperationalEvent,
  OperationalTask,
  OperationalTrip,
} from "@/lib/operations-data";
import type { StoredWorkOrder, WorkOrderDraft } from "@/lib/work-order-store";
import type { GeofenceZone } from "@/lib/safety-data";
import type { TaskTransition } from "@/lib/operations-runtime";

// Empty uses the deployment's same-origin /api rewrite. Local development can
// explicitly set NEXT_PUBLIC_API_URL=http://localhost:8000.
const API_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "";

interface ApiTrip {
  id: string;
  task_id: string;
  vehicle_id: number;
  sequence: number;
  trip_type: OperationalTrip["type"];
  status: OperationalTrip["status"];
  origin: { name: string; latitude: number; longitude: number };
  destination: { name: string; latitude: number; longitude: number };
  planned_departure_at: string;
  planned_arrival_at: string;
  actual_departure_at: string | null;
  actual_arrival_at: string | null;
  distance_km: number | null;
  traveled_km: number;
  average_speed_kph: number | null;
}

interface ApiTask {
  id: string;
  reference: string;
  name: string;
  group_name: string;
  vehicle_id: number;
  completion_mode: "manual" | "geofence";
  status: OperationalTask["status"];
  planned_start_at: string;
  planned_end_at: string;
  actual_start_at: string | null;
  actual_end_at: string | null;
  created_at: string;
  trips: ApiTrip[];
}

interface ApiEvent {
  id: string;
  task_id: string;
  trip_id: string;
  vehicle_id: number;
  event_type: OperationalEvent["type"];
  occurred_at: string;
  latitude: number | null;
  longitude: number | null;
  payload: Record<string, unknown> | null;
}

interface OperationsSnapshot {
  tasks: ApiTask[];
  events: ApiEvent[];
}

interface ApiGeofence {
  id: number;
}

export interface PersistentOperationsData {
  workOrders: StoredWorkOrder[];
  events: OperationalEvent[];
}

export async function createPersistentGeofence(zone: GeofenceZone): Promise<number | null> {
  try {
    const response = await fetch(`${API_URL}/api/geofences/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: zone.name,
        description: zone.notes || null,
        latitude: zone.lat,
        longitude: zone.lng,
        radius: zone.radius,
        fence_type: zone.type.toLowerCase(),
      }),
    });
    if (!response.ok) return null;
    return (await response.json() as ApiGeofence).id;
  } catch {
    return null;
  }
}

function asStoredWorkOrder(task: ApiTask, apiEvent?: ApiEvent): StoredWorkOrder | null {
  const primary = task.trips.slice().sort((a, b) => a.sequence - b.sequence)[0];
  if (!primary) return null;
  const trip: OperationalTrip = {
    id: primary.id as OperationalTrip["id"], taskId: primary.task_id as OperationalTask["id"], vehicleId: primary.vehicle_id,
    type: primary.trip_type, status: primary.status,
    origin: primary.origin, destination: primary.destination,
    plannedDepartureAt: primary.planned_departure_at, plannedArrivalAt: primary.planned_arrival_at,
    actualDepartureAt: primary.actual_departure_at, actualArrivalAt: primary.actual_arrival_at,
    distanceKm: primary.distance_km ?? 0, traveledKm: primary.traveled_km,
    averageSpeedKph: primary.average_speed_kph, track: [],
  };
  const operationTask: OperationalTask = {
    id: task.id as OperationalTask["id"], reference: task.reference, vehicleId: task.vehicle_id,
    primaryTripId: trip.id, name: task.name, group: task.group_name, status: task.status,
    plannedStartAt: task.planned_start_at, plannedEndAt: task.planned_end_at,
    actualStartAt: task.actual_start_at, actualEndAt: task.actual_end_at, createdAt: task.created_at,
  };
  const event: OperationalEvent | null = apiEvent ? asOperationalEvent(apiEvent, trip) : {
    id: `event-local-${task.id}` as OperationalEvent["id"],
    taskId: task.id as OperationalTask["id"],
    tripId: trip.id,
    vehicleId: task.vehicle_id,
    type: "assigned" as const,
    occurredAt: task.created_at,
  };
  if (!event) return null;
  return { task: operationTask, trip, event };
}

function asOperationalEvent(apiEvent: ApiEvent, trip?: OperationalTrip): OperationalEvent | null {
  const eventType = apiEvent.event_type;
  const isCoordinate = Number.isFinite(apiEvent.latitude) && Number.isFinite(apiEvent.longitude);
  const geofenceName = typeof apiEvent.payload?.geofence_name === "string"
    ? apiEvent.payload.geofence_name
    : undefined;
  const eventLocation = isCoordinate
    ? {
        name: geofenceName ?? (eventType === "departed" ? trip?.origin.name : eventType === "arrived" ? trip?.destination.name : undefined) ?? "Lokasi tercatat",
        latitude: apiEvent.latitude as number,
        longitude: apiEvent.longitude as number,
      }
    : undefined;
  const base = {
    id: apiEvent.id as OperationalEvent["id"],
    taskId: apiEvent.task_id as OperationalTask["id"],
    tripId: apiEvent.trip_id as OperationalTrip["id"],
    vehicleId: apiEvent.vehicle_id,
    occurredAt: apiEvent.occurred_at,
    ...(eventLocation ? { location: eventLocation } : {}),
  };

  if (eventType === "delayed") {
    const delayMinutes = apiEvent.payload?.delayMinutes;
    return typeof delayMinutes === "number"
      ? { ...base, type: "delayed", payload: { kind: "delay", delayMinutes } }
      : null;
  }

  if (["assigned", "departed", "geofence-entered", "geofence-exited", "arrived", "unloading-started", "completed"].includes(eventType)) {
    return { ...base, type: eventType as Exclude<OperationalEvent["type"], "delayed"> };
  }
  return null;
}

function newestTaskEvent(events: ApiEvent[], taskId: string): ApiEvent | undefined {
  return events
    .filter((event) => event.task_id === taskId)
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0];
}

async function loadOperationsSnapshot(): Promise<OperationsSnapshot | null> {
  const response = await fetch(`${API_URL}/api/operations/`, { cache: "no-store" });
  return response.ok ? response.json() as Promise<OperationsSnapshot> : null;
}

export async function loadPersistentWorkOrders(): Promise<StoredWorkOrder[]> {
  return (await loadPersistentOperations()).workOrders;
}

export async function loadPersistentOperationEvents(): Promise<OperationalEvent[]> {
  return (await loadPersistentOperations()).events;
}

export async function loadPersistentOperations(): Promise<PersistentOperationsData> {
  const snapshot = await loadOperationsSnapshot();
  if (!snapshot) return { workOrders: [], events: [] };
  const workOrders = snapshot.tasks.flatMap((task) => {
    const item = asStoredWorkOrder(task, newestTaskEvent(snapshot.events, task.id));
    return item ? [item] : [];
  });
  const primaryTrips = new Map(snapshot.tasks.flatMap((task) => {
    const primary = task.trips.slice().sort((a, b) => a.sequence - b.sequence)[0];
    if (!primary) return [];
    return [[primary.id, asStoredWorkOrder(task)?.trip] as const];
  }));
  const events = snapshot.events.flatMap((event) => {
    const mapped = asOperationalEvent(event, primaryTrips.get(event.trip_id));
    return mapped ? [mapped] : [];
  });
  return { workOrders, events };
}

export async function createPersistentTask(
  draft: WorkOrderDraft,
  reference: string
): Promise<StoredWorkOrder | null> {
  const response = await fetch(`${API_URL}/api/operations/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference,
      name: draft.routeTemplate.name,
      group_name: draft.group.trim() || "Operasional",
      vehicle_id: draft.vehicleId,
      completion_mode: draft.completionMode,
      planned_start_at: draft.plannedStartAt,
      planned_end_at: draft.plannedEndAt,
      trips: [{
        trip_type: "main-trip",
        origin: {
          name: draft.origin.name,
          latitude: draft.origin.latitude,
          longitude: draft.origin.longitude,
          geofence_id: draft.origin.geofenceId,
        },
        destination: {
          name: draft.destination.name,
          latitude: draft.destination.latitude,
          longitude: draft.destination.longitude,
          geofence_id: draft.destination.geofenceId,
        },
        planned_departure_at: draft.plannedStartAt,
        planned_arrival_at: draft.plannedEndAt,
      }],
    }),
  });
  if (!response.ok) return null;
  const task = await response.json() as ApiTask;
  const items = await loadPersistentWorkOrders().catch(() => []);
  return items.find((item) => item.task.id === task.id) ?? asStoredWorkOrder(task);
}

export async function transitionPersistentTask(
  taskId: string,
  transition: TaskTransition
): Promise<StoredWorkOrder | null> {
  const response = await fetch(`${API_URL}/api/operations/tasks/${encodeURIComponent(taskId)}/transition`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transition }),
  });
  if (!response.ok) return null;
  const task = await response.json() as ApiTask;
  const items = await loadPersistentWorkOrders().catch(() => []);
  return items.find((item) => item.task.id === task.id) ?? asStoredWorkOrder(task);
}
