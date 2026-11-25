import {
  type OperationalEvent,
  type OperationalTask,
  type OperationalTrip,
  type RouteStop,
} from "@/lib/operations-data";
import type { RouteTemplate } from "@/lib/geozone-store";

const STORAGE_KEY = "vanguard-work-orders-v1";
export const WORK_ORDER_DATA_EVENT = "vanguard:work-order-data-change";

export interface WorkOrderDraft {
  vehicleId: number;
  routeTemplate: RouteTemplate;
  origin: RouteStop;
  destination: RouteStop;
  plannedStartAt: string;
  plannedEndAt: string;
  group: string;
  completionMode: "manual" | "geofence";
}

export interface StoredWorkOrder {
  routeTemplateId?: string;
  task: OperationalTask;
  trip: OperationalTrip;
  event: OperationalEvent;
}

function distanceKm(origin: RouteStop, destination: RouteStop): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const latDistance = toRad(destination.latitude - origin.latitude);
  const lngDistance = toRad(destination.longitude - origin.longitude);
  const a =
    Math.sin(latDistance / 2) ** 2 +
    Math.cos(toRad(origin.latitude)) *
      Math.cos(toRad(destination.latitude)) *
      Math.sin(lngDistance / 2) ** 2;
  return Math.round(earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function jakartaDateKey(nowMs: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(nowMs);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}${value("month")}${value("day")}`;
}

export function createStoredWorkOrder(
  draft: WorkOrderDraft,
  nowMs: number,
  sequence: number
): StoredWorkOrder {
  const startMs = Date.parse(draft.plannedStartAt);
  const endMs = Date.parse(draft.plannedEndAt);
  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error("Jadwal task tidak valid");
  }
  if (endMs <= startMs) throw new Error("Target tiba harus setelah waktu mulai");
  if (draft.origin.name === draft.destination.name) throw new Error("Asal dan tujuan harus berbeda");

  const suffix = `${nowMs}-${sequence}`;
  const taskId = `task-wo-${suffix}` as OperationalTask["id"];
  const tripId = `trip-wo-${suffix}` as OperationalTrip["id"];
  const reference = `WO-${jakartaDateKey(nowMs)}-${String(sequence).padStart(3, "0")}`;
  const createdAt = new Date(nowMs).toISOString();

  return {
    routeTemplateId: draft.routeTemplate.id,
    task: {
      id: taskId,
      reference,
      vehicleId: draft.vehicleId,
      primaryTripId: tripId,
      name: draft.routeTemplate.name,
      group: draft.group.trim() || "Operasional",
      status: "assigned",
      plannedStartAt: new Date(startMs).toISOString(),
      plannedEndAt: new Date(endMs).toISOString(),
      actualStartAt: null,
      actualEndAt: null,
      createdAt,
    },
    trip: {
      id: tripId,
      taskId,
      vehicleId: draft.vehicleId,
      type: "main-trip",
      status: "planned",
      origin: draft.origin,
      destination: draft.destination,
      plannedDepartureAt: new Date(startMs).toISOString(),
      plannedArrivalAt: new Date(endMs).toISOString(),
      actualDepartureAt: null,
      actualArrivalAt: null,
      distanceKm: distanceKm(draft.origin, draft.destination),
      traveledKm: 0,
      averageSpeedKph: null,
      track: [],
    },
    event: {
      id: `event-wo-${suffix}`,
      taskId,
      tripId,
      vehicleId: draft.vehicleId,
      type: "assigned",
      occurredAt: createdAt,
    },
  };
}

function isStoredWorkOrder(value: unknown): value is StoredWorkOrder {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<StoredWorkOrder>;
  return Boolean(
    typeof item.task?.id === "string" &&
      typeof item.trip?.id === "string" &&
      typeof item.event?.id === "string" &&
      item.task.primaryTripId === item.trip.id &&
      item.trip.taskId === item.task.id &&
      item.task.vehicleId === item.trip.vehicleId &&
      (item.routeTemplateId === undefined || typeof item.routeTemplateId === "string")
  );
}

export function loadStoredWorkOrders(): StoredWorkOrder[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isStoredWorkOrder) : [];
  } catch {
    return [];
  }
}

export function persistStoredWorkOrders(items: StoredWorkOrder[]): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(WORK_ORDER_DATA_EVENT));
}
