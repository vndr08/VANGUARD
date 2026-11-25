"use client";

import type {
  OperationalEvent,
  OperationalTask,
  OperationalTaskStatus,
  OperationalTrip,
  OperationalTripStatus,
  OperationsDataset,
} from "@/lib/operations-data";

const STORAGE_KEY = "vanguard:operations-runtime-v1";
export const OPERATIONS_RUNTIME_EVENT = "vanguard:operations-runtime-change";

export type TaskTransition = "start" | "begin-unloading" | "complete";

interface RuntimeOverride {
  taskId: OperationalTask["id"];
  taskStatus: OperationalTaskStatus;
  tripStatus: OperationalTripStatus;
  actualStartAt: string | null;
  actualEndAt: string | null;
  actualDepartureAt: string | null;
  actualArrivalAt: string | null;
  events: OperationalEvent[];
}

export type OperationsRuntimeState = Record<string, RuntimeOverride>;

function isRuntimeOverride(value: unknown): value is RuntimeOverride {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RuntimeOverride>;
  return Boolean(
    typeof item.taskId === "string" &&
    typeof item.taskStatus === "string" &&
    typeof item.tripStatus === "string" &&
    Array.isArray(item.events) &&
    item.events.every((event) => typeof event?.id === "string" && event.taskId === item.taskId)
  );
}

export function loadOperationsRuntime(): OperationsRuntimeState {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, RuntimeOverride] => isRuntimeOverride(entry[1]))
    );
  } catch {
    return {};
  }
}

function persistOperationsRuntime(state: OperationsRuntimeState): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  window.dispatchEvent(new Event(OPERATIONS_RUNTIME_EVENT));
}

export function applyOperationsRuntime(
  dataset: OperationsDataset,
  runtime: OperationsRuntimeState
): OperationsDataset {
  const tasks = dataset.tasks.map((task) => {
    const override = runtime[task.id];
    return override
      ? { ...task, status: override.taskStatus, actualStartAt: override.actualStartAt, actualEndAt: override.actualEndAt }
      : task;
  });
  const trips = dataset.trips.map((trip) => {
    const override = runtime[trip.taskId];
    return override
      ? {
          ...trip,
          status: override.tripStatus,
          actualDepartureAt: override.actualDepartureAt,
          actualArrivalAt: override.actualArrivalAt,
          traveledKm: override.tripStatus === "completed" ? trip.distanceKm : trip.traveledKm,
        }
      : trip;
  });
  const runtimeEvents = Object.values(runtime).flatMap((override) => override.events);
  const runtimeTaskIds = new Set(runtimeEvents.map((event) => event.taskId));
  const events = [
    ...dataset.events.filter((event) => !runtimeTaskIds.has(event.taskId) || !runtimeEvents.some((runtimeEvent) => runtimeEvent.id === event.id)),
    ...runtimeEvents,
  ];
  return { ...dataset, tasks, trips, events };
}

export function availableTaskTransitions(status: OperationalTaskStatus): TaskTransition[] {
  if (status === "waiting" || status === "assigned") return ["start"];
  if (status === "progress") return ["begin-unloading"];
  if (status === "unloading") return ["complete"];
  return [];
}

export function transitionOperationalTask(
  task: OperationalTask,
  trip: OperationalTrip,
  transition: TaskTransition,
  nowMs: number
): RuntimeOverride {
  if (!availableTaskTransitions(task.status).includes(transition)) {
    throw new Error(`Transisi ${transition} tidak valid untuk status ${task.status}`);
  }
  const timestamp = new Date(nowMs).toISOString();
  const current = loadOperationsRuntime()[task.id];
  const actualStartAt = current?.actualStartAt ?? task.actualStartAt;
  const actualDepartureAt = current?.actualDepartureAt ?? trip.actualDepartureAt;
  const base = {
    taskId: task.id,
    actualStartAt,
    actualEndAt: task.actualEndAt,
    actualDepartureAt,
    actualArrivalAt: trip.actualArrivalAt,
  };
  const sharedEvent = {
    id: `event-runtime-${nowMs}` as OperationalEvent["id"],
    taskId: task.id,
    tripId: trip.id,
    vehicleId: task.vehicleId,
    occurredAt: timestamp,
  };

  if (transition === "start") {
    return {
      ...base,
      taskStatus: "progress",
      tripStatus: "progress",
      actualStartAt: timestamp,
      actualDepartureAt: timestamp,
      events: [...(current?.events ?? []), { ...sharedEvent, type: "departed", location: trip.origin }],
    };
  }
  if (transition === "begin-unloading") {
    return {
      ...base,
      taskStatus: "unloading",
      tripStatus: "unloading",
      actualArrivalAt: timestamp,
      events: [...(current?.events ?? []), { ...sharedEvent, type: "unloading-started", location: trip.destination }],
    };
  }
  return {
    ...base,
    taskStatus: "completed",
    tripStatus: "completed",
    actualEndAt: timestamp,
    actualArrivalAt: base.actualArrivalAt ?? timestamp,
    events: [...(current?.events ?? []), { ...sharedEvent, type: "completed", location: trip.destination }],
  };
}

export function persistTaskTransition(override: RuntimeOverride): void {
  const current = loadOperationsRuntime();
  persistOperationsRuntime({ ...current, [override.taskId]: override });
}
