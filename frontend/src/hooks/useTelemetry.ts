import type { Vehicle } from "@/types";

const API_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "";

function appendTrackingPath(baseUrl: string): string {
  return baseUrl.endsWith("/ws/tracking")
    ? baseUrl
    : `${baseUrl.replace(/\/$/, "")}/ws/tracking`;
}

export function getTelemetryWebSocketUrl(): string {
  const configuredUrl = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (configuredUrl) return appendTrackingPath(configuredUrl);

  if (typeof window === "undefined") return "/ws/tracking";

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/tracking`;
}

async function fetchApi<T>(endpoint: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_URL}${endpoint}`, { cache: "no-store" });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function getVehicles(): Promise<Vehicle[] | null> {
  return fetchApi<Vehicle[]>("/api/vehicles/");
}
