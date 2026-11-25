import { GEOFENCE_ZONES, type GeofenceZone, type ZoneType } from "@/lib/safety-data";
import type { RouteStop } from "@/lib/operations-data";

const ZONE_STORAGE_KEY = "vanguard-geozones-v1";
const ROUTE_STORAGE_KEY = "vanguard-route-templates-v1";

export const GEOZONE_DATA_EVENT = "vanguard:geozone-data-change";

export interface RouteTemplate {
  id: string;
  name: string;
  originZoneId: string;
  destinationZoneId: string;
  createdAt: string;
}

export interface GeozoneDraft {
  name: string;
  type: ZoneType;
  lat: number;
  lng: number;
  radius: number;
  notes: string;
}

const DEFAULT_ROUTE_TEMPLATES: RouteTemplate[] = [
  {
    id: "route-template-001",
    name: "Cikarang - Tanjung Priok",
    originZoneId: "zone-001",
    destinationZoneId: "zone-003",
    createdAt: "2026-06-20T05:00:00.000Z",
  },
  {
    id: "route-template-002",
    name: "Tangerang - MM2100",
    originZoneId: "zone-008",
    destinationZoneId: "zone-005",
    createdAt: "2026-06-20T05:05:00.000Z",
  },
];

function readArray<T>(key: string, guard: (value: unknown) => value is T): T[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(guard) : [];
  } catch {
    return [];
  }
}

function isStoredZone(value: unknown): value is GeofenceZone {
  if (!value || typeof value !== "object") return false;
  const zone = value as Partial<GeofenceZone>;
  return Boolean(
    typeof zone.id === "string" && zone.id.startsWith("zone-user-") &&
      typeof zone.name === "string" && zone.name.trim() &&
      Number.isFinite(zone.lat) && Number.isFinite(zone.lng) &&
      Number.isFinite(zone.radius) && (zone.radius ?? 0) > 0
  );
}

function isRouteTemplate(value: unknown): value is RouteTemplate {
  if (!value || typeof value !== "object") return false;
  const route = value as Partial<RouteTemplate>;
  return Boolean(
    typeof route.id === "string" && route.id.startsWith("route-user-") &&
      typeof route.name === "string" && route.name.trim() &&
      typeof route.originZoneId === "string" &&
      typeof route.destinationZoneId === "string" &&
      route.originZoneId !== route.destinationZoneId &&
      typeof route.createdAt === "string"
  );
}

function notifyDataChange(): void {
  window.dispatchEvent(new Event(GEOZONE_DATA_EVENT));
}

export function loadGeozones(): GeofenceZone[] {
  return [...GEOFENCE_ZONES, ...readArray(ZONE_STORAGE_KEY, isStoredZone)];
}

export function loadRouteTemplates(): RouteTemplate[] {
  return [...DEFAULT_ROUTE_TEMPLATES, ...readArray(ROUTE_STORAGE_KEY, isRouteTemplate)];
}

export function createGeozone(draft: GeozoneDraft, nowMs: number): GeofenceZone {
  if (!draft.name.trim()) throw new Error("Nama geozone wajib diisi");
  if (!Number.isFinite(draft.lat) || !Number.isFinite(draft.lng)) {
    throw new Error("Tentukan titik geozone pada peta");
  }
  if (!Number.isFinite(draft.radius) || draft.radius < 50 || draft.radius > 5000) {
    throw new Error("Radius harus antara 50 dan 5.000 meter");
  }
  return {
    id: `zone-user-${nowMs}`,
    name: draft.name.trim(),
    type: draft.type,
    shape: "circle",
    lat: draft.lat,
    lng: draft.lng,
    radius: draft.radius,
    color: "#00AFC1",
    status: "active",
    units: 0,
    notes: draft.notes.trim(),
  };
}

export function persistGeozone(zone: GeofenceZone): void {
  const custom = readArray(ZONE_STORAGE_KEY, isStoredZone);
  window.localStorage.setItem(ZONE_STORAGE_KEY, JSON.stringify([...custom, zone]));
  notifyDataChange();
}

export function createRouteTemplate(
  name: string,
  originZoneId: string,
  destinationZoneId: string,
  zones: GeofenceZone[],
  nowMs: number
): RouteTemplate {
  const origin = zones.find((zone) => zone.id === originZoneId);
  const destination = zones.find((zone) => zone.id === destinationZoneId);
  if (!origin || !destination) throw new Error("Geozone asal atau tujuan tidak ditemukan");
  if (origin.id === destination.id) throw new Error("Geozone asal dan tujuan harus berbeda");
  return {
    id: `route-user-${nowMs}`,
    name: name.trim() || `${origin.name} - ${destination.name}`,
    originZoneId: origin.id,
    destinationZoneId: destination.id,
    createdAt: new Date(nowMs).toISOString(),
  };
}

export function persistRouteTemplate(route: RouteTemplate): void {
  const custom = readArray(ROUTE_STORAGE_KEY, isRouteTemplate);
  window.localStorage.setItem(ROUTE_STORAGE_KEY, JSON.stringify([...custom, route]));
  notifyDataChange();
}

export function zoneToRouteStop(zone: GeofenceZone): RouteStop {
  return {
    name: zone.name,
    latitude: zone.lat,
    longitude: zone.lng,
    ...(zone.operationsGeofenceId ? { geofenceId: zone.operationsGeofenceId } : {}),
  };
}

export function resolveRouteTemplate(
  route: RouteTemplate,
  zones: GeofenceZone[]
): { origin: GeofenceZone; destination: GeofenceZone } | null {
  const origin = zones.find((zone) => zone.id === route.originZoneId);
  const destination = zones.find((zone) => zone.id === route.destinationZoneId);
  return origin && destination ? { origin, destination } : null;
}
