"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppContext } from "@/components/context/AppContext";
import { FLEET_VEHICLES } from "@/lib/fleet-data";
import { SAFETY_INCIDENTS } from "@/lib/safety-data";
import { INCIDENT_WORKFLOW_EVENT, applyIncidentWorkflow, loadIncidentWorkflow } from "@/lib/incident-workflow";
import { OPERATIONS_DATASET, type OperationalEvent } from "@/lib/operations-data";
import { loadPersistentOperationEvents } from "@/lib/operations-api";
import { OPERATIONS_RUNTIME_EVENT, applyOperationsRuntime, loadOperationsRuntime } from "@/lib/operations-runtime";
import { WORK_ORDER_DATA_EVENT, loadStoredWorkOrders } from "@/lib/work-order-store";

export type NotificationType = "speeding" | "geofence_in" | "geofence_out" | "engine_cut" | "incident" | "offline" | "fuel_low" | "task_late";

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  href?: string;
  vehicleId?: number;
  plateNumber?: string;
  speed?: number;
  speedLimit?: number;
  timestamp: Date;
  read: boolean;
  dismissed: boolean;
}

type NotificationState = Record<string, { read: boolean; dismissed: boolean }>;
const STORAGE_KEY = "vanguard:notification-state-v1";

function loadState(): NotificationState {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as NotificationState : {};
  } catch {
    return {};
  }
}

function saveState(state: NotificationState): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function deriveNotifications(persistedEvents: OperationalEvent[]): Omit<Notification, "read" | "dismissed">[] {
  const runtimeDataset = applyOperationsRuntime(OPERATIONS_DATASET, loadOperationsRuntime());
  const stored = loadStoredWorkOrders();
  const tasks = [
    ...runtimeDataset.tasks.map((task) => ({ task, nowMs: runtimeDataset.referenceTimeMs })),
    ...stored.map((item) => ({ task: item.task, nowMs: Date.now() })),
  ];
  const incidents = applyIncidentWorkflow(SAFETY_INCIDENTS, loadIncidentWorkflow());
  const vehicles = new Map(FLEET_VEHICLES.map((vehicle) => [vehicle.id, vehicle]));

  const incidentAlerts = incidents.filter((incident) => incident.status !== "Selesai").map((incident) => {
    const vehicle = vehicles.get(incident.vehicleId);
    return {
      id: `incident-${incident.id}-${incident.status}`,
      type: "incident" as const,
      title: `${incident.severity} · ${vehicle?.plate_number ?? `Unit ${incident.vehicleId}`}`,
      message: `${incident.type} di ${incident.location} · ${incident.status}`,
      href: `/accidents?incident=${incident.id}`,
      vehicleId: incident.vehicleId,
      plateNumber: vehicle?.plate_number,
      timestamp: new Date(incident.dateTime),
    };
  });

  const offlineAlerts = FLEET_VEHICLES.filter((vehicle) => vehicle.status === "offline").map((vehicle) => ({
    id: `offline-${vehicle.id}`,
    type: "offline" as const,
    title: `${vehicle.plate_number} offline`,
    message: "Unit tidak mengirim telemetri terbaru.",
    href: `/tracking?focus=${vehicle.id}`,
    vehicleId: vehicle.id,
    plateNumber: vehicle.plate_number,
    timestamp: new Date(vehicle.last_update),
  }));

  const fuelAlerts = FLEET_VEHICLES.filter((vehicle) => vehicle.fuel_level < 20).map((vehicle) => ({
    id: `fuel-${vehicle.id}`,
    type: "fuel_low" as const,
    title: `BBM rendah · ${vehicle.plate_number}`,
    message: `Sisa bahan bakar ${vehicle.fuel_level.toFixed(1)}%.`,
    href: `/tracking?focus=${vehicle.id}`,
    vehicleId: vehicle.id,
    plateNumber: vehicle.plate_number,
    timestamp: new Date(vehicle.last_update),
  }));

  const lateAlerts = tasks
    .filter(({ task }) => ["waiting", "assigned", "progress", "unloading"].includes(task.status))
    .filter(({ task, nowMs }) => nowMs > Date.parse(task.plannedEndAt))
    .map(({ task }) => {
      const vehicle = vehicles.get(task.vehicleId);
      return {
        id: `task-late-${task.id}`,
        type: "task_late" as const,
        title: `Tugas terlambat · ${vehicle?.plate_number ?? task.reference}`,
        message: `${task.reference} melewati target selesai.`,
        href: `/tasks?task=${task.id}`,
        vehicleId: task.vehicleId,
        plateNumber: vehicle?.plate_number,
        timestamp: new Date(task.plannedEndAt),
      };
    });

  const geofenceEvents = new Map([
    ...runtimeDataset.events,
    ...stored.map((item) => item.event),
    ...persistedEvents,
  ].map((event) => [event.id, event] as const));

  const geofenceAlerts = Array.from(geofenceEvents.values())
    .filter((event) => event.type === "geofence-entered" || event.type === "geofence-exited")
    .map((event) => {
      const vehicle = vehicles.get(event.vehicleId);
      const entered = event.type === "geofence-entered";
      return {
        id: `geofence-${event.id}`,
        type: entered ? "geofence_in" as const : "geofence_out" as const,
        title: `${entered ? "Masuk" : "Keluar"} zona · ${vehicle?.plate_number ?? `Unit ${event.vehicleId}`}`,
        message: event.location?.name ?? "Zona operasi tercatat.",
        href: `/history?trip=${encodeURIComponent(event.tripId)}&event=${encodeURIComponent(event.id)}`,
        vehicleId: event.vehicleId,
        plateNumber: vehicle?.plate_number,
        timestamp: new Date(event.occurredAt),
      };
    });

  return [...incidentAlerts, ...offlineAlerts, ...fuelAlerts, ...lateAlerts, ...geofenceAlerts]
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
}

export function useNotifications() {
  const { vehicles } = useAppContext();
  const [state, setState] = useState<NotificationState>({});
  const [derived, setDerived] = useState<Omit<Notification, "read" | "dismissed">[]>([]);
  const [custom, setCustom] = useState<Notification[]>([]);
  const [persistedEvents, setPersistedEvents] = useState<OperationalEvent[]>([]);

  useEffect(() => {
    const sync = () => { setState(loadState()); setDerived(deriveNotifications(persistedEvents)); };
    sync();
    window.addEventListener(OPERATIONS_RUNTIME_EVENT, sync);
    window.addEventListener(WORK_ORDER_DATA_EVENT, sync);
    window.addEventListener(INCIDENT_WORKFLOW_EVENT, sync);
    window.addEventListener("vanguard:telemetri-refresh", sync);
    return () => {
      window.removeEventListener(OPERATIONS_RUNTIME_EVENT, sync);
      window.removeEventListener(WORK_ORDER_DATA_EVENT, sync);
      window.removeEventListener(INCIDENT_WORKFLOW_EVENT, sync);
      window.removeEventListener("vanguard:telemetri-refresh", sync);
    };
  }, [vehicles, persistedEvents]);

  useEffect(() => {
    let active = true;
    const syncPersistedEvents = async () => {
      const events = await loadPersistentOperationEvents().catch(() => []);
      if (active) setPersistedEvents(events);
    };
    void syncPersistedEvents();
    window.addEventListener(WORK_ORDER_DATA_EVENT, syncPersistedEvents);
    window.addEventListener("vanguard:telemetri-refresh", syncPersistedEvents);
    return () => {
      active = false;
      window.removeEventListener(WORK_ORDER_DATA_EVENT, syncPersistedEvents);
      window.removeEventListener("vanguard:telemetri-refresh", syncPersistedEvents);
    };
  }, []);

  const notifications = useMemo(() => [
    ...custom,
    ...derived.map((notification) => ({ ...notification, read: state[notification.id]?.read ?? false, dismissed: state[notification.id]?.dismissed ?? false })),
  ], [custom, derived, state]);

  const updateState = useCallback((id: string, patch: Partial<NotificationState[string]>) => {
    setState((current) => {
      const previous = current[id] ?? { read: false, dismissed: false };
      const next = { ...current, [id]: { ...previous, ...patch } };
      saveState(next);
      return next;
    });
    setCustom((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }, []);

  const markRead = useCallback((id: string) => updateState(id, { read: true }), [updateState]);
  const markAllRead = useCallback(() => {
    setState((current) => {
      const next = { ...current };
      notifications.forEach((notification) => { next[notification.id] = { read: true, dismissed: notification.dismissed }; });
      saveState(next);
      return next;
    });
    setCustom((current) => current.map((item) => ({ ...item, read: true })));
  }, [notifications]);
  const dismiss = useCallback((id: string) => updateState(id, { dismissed: true }), [updateState]);
  const addNotification = useCallback((input: Omit<Notification, "id" | "timestamp" | "read" | "dismissed">) => {
    const notification: Notification = { ...input, id: `custom-${Date.now()}`, timestamp: new Date(), read: false, dismissed: false };
    setCustom((current) => [notification, ...current]);
    return notification.id;
  }, []);

  const active = notifications.filter((notification) => !notification.dismissed);
  return { notifications: active, unreadCount: active.filter((notification) => !notification.read).length, markRead, markAllRead, dismiss, addNotification };
}
