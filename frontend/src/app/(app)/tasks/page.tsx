"use client";

import dynamic from "next/dynamic";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  Search, Navigation, MapPin, Truck, Clock, Route, ClipboardPlus,
  Settings2, GripVertical, Plus, RotateCcw, X, Table2, Map as MapIcon,
  History, RefreshCw,
} from "lucide-react";
import { EmptyState } from "@/components/ui/Card";
import { PageCommandBar, PageMetric } from "@/components/ui/PageChrome";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useAnimatedNumber } from "@/lib/motion";
import type { TaskRouteData } from "@/components/map/TaskRouteMap";
import { FLEET_VEHICLES } from "@/lib/fleet-data";
import {
  OPERATIONS_DATASET,
  type OperationalTask,
  type OperationalTaskStatus,
  type OperationalTrip,
} from "@/lib/operations-data";
import {
  createStoredWorkOrder,
  loadStoredWorkOrders,
  persistStoredWorkOrders,
  type StoredWorkOrder,
  type WorkOrderDraft,
} from "@/lib/work-order-store";
import { createPersistentTask, loadPersistentWorkOrders, transitionPersistentTask } from "@/lib/operations-api";
import { useAccessControl } from "@/lib/access-control";
import {
  OPERATIONS_RUNTIME_EVENT,
  applyOperationsRuntime,
  availableTaskTransitions,
  loadOperationsRuntime,
  persistTaskTransition,
  transitionOperationalTask,
  type OperationsRuntimeState,
  type TaskTransition,
} from "@/lib/operations-runtime";
import {
  loadGeozones,
  loadRouteTemplates,
  resolveRouteTemplate,
  zoneToRouteStop,
} from "@/lib/geozone-store";

const TaskRouteMap = dynamic(() => import("@/components/map/TaskRouteMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-surface-2">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 rounded-full border-2 border-border border-t-brand animate-spin" />
        <p className="text-sm text-muted">Memuat peta...</p>
      </div>
    </div>
  ),
});

type TaskStatus = Exclude<OperationalTaskStatus, "cancelled">;

interface Task {
  id: string; vehicle: string; driver: string; group: string; time: string;
  tripType: "Pre-Task" | "Main Task" | "Return"; status: TaskStatus;
  task: string; taskRef: string; trip: string; origin: string;
  destination: string; currentPosition: string; originCoords: [number, number];
  destCoords: [number, number]; currentCoords: [number, number];
  distance: number; traveled: number; avgSpeed: number;
  eta: string; schedule: string; startAt: string;
}

const vehicleById = new Map(FLEET_VEHICLES.map((vehicle) => [vehicle.id, vehicle]));
const dateTime = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
});
const clockTime = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit",
});

function projectTaskRows(tasks: OperationalTask[], trips: OperationalTrip[]): Task[] {
  const projectedTripById = new Map(trips.map((trip) => [trip.id, trip]));
  return tasks
  .filter((task): task is typeof task & { status: TaskStatus } => task.status !== "cancelled")
  .map((task) => {
    const trip = projectedTripById.get(task.primaryTripId);
    const vehicle = vehicleById.get(task.vehicleId);
    if (!trip || !vehicle) throw new Error(`${task.id} projection is incomplete`);
    const lastPoint = trip.track.at(-1);
    const hasVehiclePosition = vehicle.latitude !== null && vehicle.longitude !== null;
    const currentCoords: [number, number] = hasVehiclePosition
      ? [vehicle.latitude!, vehicle.longitude!]
      : lastPoint
        ? [lastPoint.latitude, lastPoint.longitude]
        : [trip.origin.latitude, trip.origin.longitude];
    const currentPosition = hasVehiclePosition
      ? `${vehicle.latitude!.toFixed(5)}, ${vehicle.longitude!.toFixed(5)}`
      : lastPoint
        ? `${lastPoint.latitude.toFixed(5)}, ${lastPoint.longitude.toFixed(5)}`
        : "Belum tersedia";
    const tripType = trip.type === "pre-trip" ? "Pre-Task" : trip.type === "return" ? "Return" : "Main Task";
    return {
      id: task.id,
      vehicle: vehicle.plate_number,
      driver: vehicle.driver_name?.trim() ? `${vehicle.driver_name} (saat ini)` : "Driver saat ini belum ditetapkan",
      group: task.group,
      time: dateTime.format(Date.parse(task.createdAt)),
      tripType,
      status: task.status,
      task: task.name,
      taskRef: task.reference,
      trip: trip.id,
      origin: trip.origin.name,
      destination: trip.destination.name,
      currentPosition,
      originCoords: [trip.origin.latitude, trip.origin.longitude],
      destCoords: [trip.destination.latitude, trip.destination.longitude],
      currentCoords,
      distance: trip.distanceKm,
      traveled: trip.traveledKm,
      avgSpeed: trip.averageSpeedKph ?? 0,
      eta: clockTime.format(Date.parse(trip.plannedArrivalAt)),
      schedule: `${clockTime.format(Date.parse(task.plannedStartAt))} - ${clockTime.format(Date.parse(task.plannedEndAt))}`,
      startAt: task.actualStartAt ? clockTime.format(Date.parse(task.actualStartAt)) : "Belum dimulai",
    };
  });
}

function toRouteData(task: Task): TaskRouteData {
  // Task data uses [lat, lng] format — convert to {lng, lat} for TaskRouteData
  const [origLat, origLng] = task.originCoords;
  const [destLat, destLng] = task.destCoords;
  const [curLat, curLng] = task.currentCoords;

  const traveledRoute: { lng: number; lat: number }[] = [];
  if (task.traveled > 0) {
    const ratio = Math.min(task.traveled / task.distance, 1);
    traveledRoute.push({ lng: origLng, lat: origLat });
    traveledRoute.push({ lng: origLng + (destLng - origLng) * ratio, lat: origLat + (destLat - origLat) * ratio });
    traveledRoute.push({ lng: curLng, lat: curLat });
  }

  return {
    vehicle: task.vehicle, driver: task.driver, task: task.task,
    status: task.status, speed: task.avgSpeed,
    origin: { label: task.origin, coord: { lng: origLng, lat: origLat } },
    destination: { label: task.destination, coord: { lng: destLng, lat: destLat } },
    current: { label: task.task, coord: { lng: curLng, lat: curLat } },
    plannedRoute: [{ lng: origLng, lat: origLat }, { lng: destLng, lat: destLat }],
    traveledRoute,
  };
}

const STATUS_ORDER: TaskStatus[] = ["progress", "unloading", "assigned", "waiting", "completed"];

const STATUS_META: Record<TaskStatus, { label: string; colorVar: string; dotColor: string }> = {
  progress:   { label: "Berlangsung", colorVar: "var(--st-driving)", dotColor: "var(--st-driving)" },
  unloading:  { label: "Bongkar",     colorVar: "var(--st-idle)",   dotColor: "var(--st-idle)" },
  assigned:   { label: "Ditugaskan",  colorVar: "var(--brand)",     dotColor: "var(--brand)" },
  waiting:    { label: "Menunggu",   colorVar: "var(--st-stop)",   dotColor: "var(--st-stop)" },
  completed:  { label: "Selesai",    colorVar: "var(--task-completed)", dotColor: "var(--task-completed)" },
};

type SortKey = "time" | "vehicle" | "status" | "distance";

type TaskColumnId =
  | "vehicle"
  | "driver"
  | "group"
  | "time"
  | "tripType"
  | "status"
  | "task"
  | "taskRef"
  | "trip"
  | "origin"
  | "currentPosition"
  | "destination"
  | "eta"
  | "distance"
  | "progress"
  | "schedule";

interface TaskColumnDefinition {
  id: TaskColumnId;
  label: string;
  minWidth: number;
  sortKey?: SortKey;
}

const TASK_COLUMNS: TaskColumnDefinition[] = [
  { id: "vehicle", label: "Unit", minWidth: 160, sortKey: "vehicle" },
  { id: "driver", label: "Pengemudi", minWidth: 180 },
  { id: "group", label: "Grup", minWidth: 150 },
  { id: "time", label: "Waktu", minWidth: 120, sortKey: "time" },
  { id: "tripType", label: "Tipe trip", minWidth: 120 },
  { id: "status", label: "Status", minWidth: 132, sortKey: "status" },
  { id: "task", label: "Tugas", minWidth: 208 },
  { id: "taskRef", label: "Referensi", minWidth: 132 },
  { id: "trip", label: "Trip", minWidth: 120 },
  { id: "origin", label: "Origin", minWidth: 160 },
  { id: "currentPosition", label: "Posisi saat ini", minWidth: 168 },
  { id: "destination", label: "Tujuan", minWidth: 160 },
  { id: "eta", label: "Target tiba", minWidth: 108 },
  { id: "distance", label: "Jarak", minWidth: 124, sortKey: "distance" },
  { id: "progress", label: "Progres", minWidth: 144 },
  { id: "schedule", label: "Jadwal", minWidth: 136 },
];

const DEFAULT_VISIBLE_TASK_COLUMNS: TaskColumnId[] = [
  "vehicle", "task", "origin", "currentPosition", "destination", "status", "eta", "distance", "progress",
];
const TASK_COLUMNS_STORAGE_KEY = "vanguard-task-monitor-columns-v1";

function normalizeTaskColumns(value: unknown): TaskColumnId[] | null {
  if (!Array.isArray(value)) return null;
  const allowed = new Set<string>(TASK_COLUMNS.map((column) => column.id));
  const normalized = value.filter((column): column is TaskColumnId => typeof column === "string" && allowed.has(column));
  return normalized.length ? Array.from(new Set(normalized)) : null;
}

function TasksPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const reducedMotion = useReducedMotion();
  const { can } = useAccessControl();
  const [storedWorkOrders, setStoredWorkOrders] = useState<StoredWorkOrder[]>([]);
  const [operationsRuntime, setOperationsRuntime] = useState<OperationsRuntimeState>({});
  const [workOrderOpen, setWorkOrderOpen] = useState(false);
  const operationsDataset = useMemo(() => applyOperationsRuntime({
    referenceTimeMs: OPERATIONS_DATASET.referenceTimeMs,
    tasks: [...OPERATIONS_DATASET.tasks, ...storedWorkOrders.map((item) => item.task)],
    trips: [...OPERATIONS_DATASET.trips, ...storedWorkOrders.map((item) => item.trip)],
    events: [...OPERATIONS_DATASET.events, ...storedWorkOrders.map((item) => item.event)],
  }, operationsRuntime), [storedWorkOrders, operationsRuntime]);
  const tasks = useMemo(
    () => projectTaskRows(operationsDataset.tasks, operationsDataset.trips),
    [operationsDataset]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<TaskStatus | "all">("all");
  const [sortKey, setSortKey] = useState<SortKey>("time");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [visibleColumns, setVisibleColumns] = useState<TaskColumnId[]>(DEFAULT_VISIBLE_TASK_COLUMNS);
  const [columnCustomizerOpen, setColumnCustomizerOpen] = useState(false);

  // Mutual exclusion: inspector open when task selected
  const inspectorOpen = selectedId !== null;

  useEffect(() => {
    const syncRuntime = () => setOperationsRuntime(loadOperationsRuntime());
    syncRuntime();
    window.addEventListener(OPERATIONS_RUNTIME_EVENT, syncRuntime);
    return () => window.removeEventListener(OPERATIONS_RUNTIME_EVENT, syncRuntime);
  }, []);

  useEffect(() => {
    const localItems = loadStoredWorkOrders();
    setStoredWorkOrders(localItems);
    void loadPersistentWorkOrders().then((remoteItems) => {
      setStoredWorkOrders((current) => {
        const byTaskId = new Map(current.map((item) => [item.task.id, item]));
        remoteItems.forEach((item) => byTaskId.set(item.task.id, item));
        return Array.from(byTaskId.values());
      });
    }).catch(() => {
      // Local tasks stay usable while the operations API is unavailable.
    });
  }, []);

  useEffect(() => {
    try {
      const saved = normalizeTaskColumns(JSON.parse(window.localStorage.getItem(TASK_COLUMNS_STORAGE_KEY) ?? "null"));
      if (saved) setVisibleColumns(saved);
    } catch {
      // Keep the stable operational default when browser storage is unavailable or corrupt.
    }
  }, []);

  useEffect(() => {
    const requestedTaskId = new URLSearchParams(searchParamsString).get("task");
    if (requestedTaskId && tasks.some((task) => task.id === requestedTaskId)) {
      setSelectedId(requestedTaskId);
      setFilter("all");
      setSearch("");
    } else {
      setSelectedId(null);
    }
  }, [searchParamsString, tasks]);

  const setTaskSelection = useCallback((taskId: string | null) => {
    setSelectedId(taskId);
    const params = new URLSearchParams(searchParamsString);
    if (taskId) {
      params.set("task", taskId);
    } else {
      params.delete("task");
    }
    const query = params.toString();
    if (query === searchParamsString) return;
    router.replace(query ? `/tasks?${query}` : "/tasks", { scroll: false });
  }, [router, searchParamsString]);

  // Keyboard shortcuts for mutual exclusion
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && inspectorOpen) {
        setTaskSelection(null);
      }
      if (e.key === "l" || e.key === "L") {
        if (inspectorOpen) {
          setTaskSelection(null);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [inspectorOpen, setTaskSelection]);

  /* ── KPI count-up (Geist Mono tabular-nums) ─────────────────────────────── */
  const total = useAnimatedNumber(tasks.length, 900);
  const sedang = useAnimatedNumber(tasks.filter(t => t.status === "progress" || t.status === "unloading").length, 900);
  const selesai = useAnimatedNumber(tasks.filter(t => t.status === "completed").length, 900);
  const menunggu = useAnimatedNumber(tasks.filter(t => t.status === "waiting" || t.status === "assigned").length, 900);

  /* ── Filtered + sorted ──────────────────────────────────────────────────── */
  const filtered = useMemo(() => {
    let r = tasks.filter(t => {
      const q = search.trim().toLowerCase();
      const matchSearch = !q || t.vehicle.toLowerCase().includes(q) || t.driver.toLowerCase().includes(q)
        || t.task.toLowerCase().includes(q) || t.taskRef.includes(q)
        || t.trip.toLowerCase().includes(q) || t.group.toLowerCase().includes(q)
        || t.tripType.toLowerCase().includes(q) || t.status.toLowerCase().includes(q)
        || t.origin.toLowerCase().includes(q) || t.currentPosition.toLowerCase().includes(q)
        || t.destination.toLowerCase().includes(q) || t.schedule.toLowerCase().includes(q);
      const matchFilter = filter === "all" || t.status === filter;
      return matchSearch && matchFilter;
    });
    r.sort((a, b) => {
      let av = "", bv = "";
      if (sortKey === "time")     { av = a.time; bv = b.time; }
      else if (sortKey === "vehicle")  { av = a.vehicle; bv = b.vehicle; }
      else if (sortKey === "status")  { av = a.status; bv = b.status; }
      else                           { av = String(a.distance); bv = String(b.distance); }
      const cmp = av.localeCompare(bv, "id");
      return sortDir === "asc" ? cmp : -cmp;
    });
    return r;
  }, [tasks, search, filter, sortKey, sortDir]);

  const counts = useMemo(() => {
    const c: Record<TaskStatus | "all", number> = { all: tasks.length, waiting: 0, assigned: 0, progress: 0, unloading: 0, completed: 0 };
    tasks.forEach(t => { c[t.status]++; });
    return c;
  }, [tasks]);

  const selectedTask = selectedId ? tasks.find(t => t.id === selectedId) ?? null : null;
  const routeData = selectedTask ? toRouteData(selectedTask) : null;

  /* ── Handlers ───────────────────────────────────────────────────────────── */
  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("asc"); }
  }

  function handleSelect(id: string) {
    setTaskSelection(id);
  }

  function handleDoubleClick(id: string) {
    setTaskSelection(id);
  }

  async function handleCreateWorkOrder(draft: WorkOrderDraft) {
    const local = createStoredWorkOrder(draft, Date.now(), storedWorkOrders.length + 1);
    const persisted = await createPersistentTask(draft, local.task.reference).catch(() => null);
    if (draft.completionMode === "geofence" && !persisted) {
      throw new Error("Tugas otomatis memerlukan koneksi ke backend operasi");
    }
    const created = persisted ?? local;
    const next = [...storedWorkOrders, created];
    persistStoredWorkOrders(next);
    setStoredWorkOrders(next);
    setSearch("");
    setFilter("all");
    setWorkOrderOpen(false);
    setTaskSelection(created.task.id);
  }

  function handleRefresh() {
    const localItems = loadStoredWorkOrders();
    setStoredWorkOrders(localItems);
    void loadPersistentWorkOrders().then((remoteItems) => {
      setStoredWorkOrders((current) => {
        const byTaskId = new Map(current.map((item) => [item.task.id, item]));
        remoteItems.forEach((item) => byTaskId.set(item.task.id, item));
        return Array.from(byTaskId.values());
      });
    }).catch(() => undefined);
    window.dispatchEvent(new CustomEvent("vanguard:telemetri-refresh"));
  }

  function updateVisibleColumns(next: TaskColumnId[]) {
    const normalized = normalizeTaskColumns(next) ?? DEFAULT_VISIBLE_TASK_COLUMNS;
    setVisibleColumns(normalized);
    window.localStorage.setItem(TASK_COLUMNS_STORAGE_KEY, JSON.stringify(normalized));
  }

  async function handleTaskTransition(transition: TaskTransition) {
    if (!selectedTask || !can("task:transition")) return;
    const task = operationsDataset.tasks.find((item) => item.id === selectedTask.id);
    const trip = task ? operationsDataset.trips.find((item) => item.id === task.primaryTripId) : null;
    if (!task || !trip) return;
    const persisted = await transitionPersistentTask(task.id, transition).catch(() => null);
    if (persisted) {
      setStoredWorkOrders((current) => {
        const next = current.some((item) => item.task.id === persisted.task.id)
          ? current.map((item) => item.task.id === persisted.task.id ? persisted : item)
          : [...current, persisted];
        persistStoredWorkOrders(next);
        return next;
      });
      return;
    }
    // Canonical local scenarios retain a deterministic browser runtime until a server-side task exists.
    persistTaskTransition(transitionOperationalTask(task, trip, transition, Date.now()));
  }

  const progress = selectedTask ? Math.round((selectedTask.traveled / selectedTask.distance) * 100) : 0;

  /* ───────────────────────────────────────────────────────────────────────── */
  return (
    <div className="flex h-[calc(100dvh-3.625rem)] max-h-[calc(100dvh-3.625rem)] min-h-0 flex-col overflow-hidden">

      {/* ── COMPACT OPERATION SUMMARY ─────────────────────────────────────── */}
      <PageCommandBar>
        <div className="flex h-7 shrink-0 items-center border border-border bg-surface-2 p-0.5" role="group" aria-label="Mode Task Monitor">
          <button type="button" onClick={() => setTaskSelection(null)} className={`flex h-6 items-center gap-1.5 px-2 text-[11px] font-semibold focus-visible:outline-2 focus-visible:outline-brand ${!inspectorOpen ? "bg-brand text-slate-950" : "text-muted hover:bg-surface-3 hover:text-foreground"}`} aria-pressed={!inspectorOpen}>
            <Table2 className="h-3.5 w-3.5" /> Daftar
          </button>
          <button type="button" onClick={() => setTaskSelection(selectedId ?? filtered[0]?.id ?? null)} disabled={filtered.length === 0} className={`flex h-6 items-center gap-1.5 px-2 text-[11px] font-semibold focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40 ${inspectorOpen ? "bg-brand text-slate-950" : "text-muted hover:bg-surface-3 hover:text-foreground"}`} aria-pressed={inspectorOpen}>
            <MapIcon className="h-3.5 w-3.5" /> Peta
          </button>
        </div>
        <div className="flex shrink-0 items-center divide-x divide-border text-xs">
          <PageMetric label="Total" value={total} />
          <PageMetric label="Berlangsung" value={sedang} color="var(--st-driving)" />
          <PageMetric label="Selesai" value={selesai} color="var(--task-completed)" />
          <PageMetric label="Belum mulai" value={menunggu} color="var(--st-stop)" />
        </div>
        <label className="flex h-7 shrink-0 items-center gap-1.5 border-l border-border pl-3 text-[11px] text-muted">
          <span>Status</span>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as TaskStatus | "all")}
            className="h-7 min-w-[142px] border border-border bg-surface-1 px-2 text-[11px] font-medium text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            aria-label="Filter status tugas"
          >
            <option value="all">Semua ({counts.all})</option>
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {STATUS_META[status].label} ({counts[status]})
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-7 shrink-0 items-center gap-1.5 text-[11px] text-muted">
          <span>Urutkan</span>
          <select
            value={sortKey}
            onChange={(event) => setSortKey(event.target.value as SortKey)}
            className="h-7 min-w-[92px] border border-border bg-surface-1 px-2 text-[11px] font-medium text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            aria-label="Urutkan tugas"
          >
            <option value="time">Waktu</option>
            <option value="vehicle">Unit</option>
            <option value="status">Status</option>
            <option value="distance">Jarak</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => setWorkOrderOpen(true)}
          disabled={!can("task:create")}
          title={!can("task:create") ? "Peran Dispatcher atau Administrator diperlukan" : "Tambah tugas"}
          className="ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 bg-brand px-2.5 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ClipboardPlus className="h-3.5 w-3.5" />
          Add Task
        </button>
        <button type="button" onClick={handleRefresh} className="flex h-7 w-7 shrink-0 items-center justify-center border border-border text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand" aria-label="Muat ulang data tugas" title="Muat ulang">
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => router.push(selectedTask ? `/history?trip=${selectedTask.trip}` : "/history")} className="inline-flex h-7 shrink-0 items-center gap-1.5 border border-border px-2.5 text-[11px] font-semibold text-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand">
          <History className="h-3.5 w-3.5" /> Riwayat
        </button>
        <button
          type="button"
          onClick={() => setColumnCustomizerOpen(true)}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 border border-border px-2.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Kolom
        </button>
      </PageCommandBar>

      {/* ── CONTENT: Mutual exclusion: list XOR inspector ───────────────────────── */}
      <div className={`grid flex-1 overflow-hidden ${inspectorOpen ? "grid-cols-[minmax(440px,32vw)_minmax(0,1fr)]" : "grid-cols-1"}`}>

        {/* ── DEFAULT: Wide task worklist ───────────────────────────────────── */}
        {!inspectorOpen ? (
        <section className="flex min-h-0 flex-col overflow-hidden bg-surface-1" aria-label="Daftar tugas">
          <div className="flex h-10 shrink-0 items-center gap-3 border-b border-border px-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Daftar tugas</p>
              <p className="mt-0.5 text-xs text-muted">Pilih baris untuk membuka rute dan detail tugas</p>
            </div>
            <div className="relative w-64 shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari unit, tugas, rute, atau referensi..."
                className="h-7 w-full border border-border bg-surface-1 pl-8 pr-3 text-[11px] text-foreground placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                aria-label="Cari tugas"
              />
            </div>
            {(search || filter !== "all") && (
              <button
                type="button"
                onClick={() => { setSearch(""); setFilter("all"); }}
                className="h-8 shrink-0 px-2 text-xs font-medium text-brand hover:bg-brand/10 focus-visible:outline-2 focus-visible:outline-brand"
              >
                Reset
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {filtered.length > 0 ? (
              <table
                className="w-full border-collapse text-left"
                style={{ minWidth: `${96 + visibleColumns.reduce((totalWidth, id) => totalWidth + (TASK_COLUMNS.find((column) => column.id === id)?.minWidth ?? 120), 0)}px` }}
              >
                <thead className="sticky top-0 z-10 bg-surface-2 text-[10px] font-semibold uppercase tracking-widest text-muted">
                  <tr className="border-b border-border">
                    <th className="h-8 w-10 px-3 font-semibold">No.</th>
                    {visibleColumns.map((id) => {
                      const column = TASK_COLUMNS.find((item) => item.id === id)!;
                      return (
                        <th key={column.id} className="h-8 px-2.5 font-semibold" style={{ minWidth: column.minWidth }}>
                          {column.sortKey ? (
                            <SortHeader label={column.label} active={sortKey === column.sortKey} direction={sortDir} onClick={() => handleSort(column.sortKey!)} />
                          ) : column.label}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((task, index) => {
                    const pct = Math.round((task.traveled / task.distance) * 100);
                    return (
                      <tr
                        key={task.id}
                        tabIndex={0}
                        onClick={() => handleSelect(task.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            handleSelect(task.id);
                          }
                        }}
                        className="group h-10 cursor-pointer border-b border-border text-xs text-foreground outline-none transition-colors hover:bg-surface-2 focus-visible:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset"
                        aria-label={`Buka ${task.vehicle}, ${task.task}, ${STATUS_META[task.status].label}`}
                      >
                        <td className="px-3 font-mono text-[10px] tabular-nums text-faint">{index + 1}</td>
                        {visibleColumns.map((column) => (
                          <TaskTableCell key={column} task={task} column={column} pct={pct} reducedMotion={reducedMotion} />
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-6"><EmptyState title="Tidak ada tugas" description="Coba ubah filter atau kata kunci pencarian." /></div>
            )}
          </div>
        </section>
        ) : (
        /* ── INSPECTOR: Task Inspector (mutual exclusion) ─────────────────────── */
        <aside className="flex flex-col border-r border-border overflow-hidden bg-surface-1">
          <div className="shrink-0 border-b border-border bg-surface-2 px-4 py-3">
            <p className="text-xs font-semibold text-foreground">Detail Tugas</p>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            {selectedTask && (
              <div className="space-y-4">
                {/* Identity */}
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="font-mono text-sm font-semibold text-foreground">{selectedTask.vehicle}</span>
                    <TaskStateBadge status={selectedTask.status} />
                  </div>
                  <p className="text-xs text-muted">{selectedTask.task}</p>
                  <p className="text-[11px] text-faint mt-1">{selectedTask.taskRef}</p>
                </div>

                <div className="border-t border-border" />

                {/* State */}
                <div>
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-muted">Rute & posisi</p>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between gap-3">
                      <span className="text-muted">Origin</span>
                      <span className="text-right text-foreground">{selectedTask.origin}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted">Posisi saat ini</span>
                      <span className="text-right font-mono tabular-nums text-foreground">{selectedTask.currentPosition}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted">Tujuan</span>
                      <span className="text-right text-foreground">{selectedTask.destination}</span>
                    </div>
                  </div>
                </div>

                <div className="border-t border-border" />

                {/* Timing */}
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted">Target tiba</span>
                    <span className="font-mono text-foreground">{selectedTask.eta ?? "—"}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted">Jarak</span>
                    <span className="font-mono text-foreground">{selectedTask.distance} km</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted">Tempuh</span>
                    <span className="font-mono text-foreground">{selectedTask.traveled} km</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted">Kecep. Rata</span>
                    <span className="font-mono text-foreground">{selectedTask.avgSpeed} km/j</span>
                  </div>
                </div>

                <div className="border-t border-border" />

                {/* Driver */}
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted mb-2">Pengemudi</p>
                  <p className="text-sm text-foreground">{selectedTask.driver || "Belum ditugaskan"}</p>
                </div>

                <div className="border-t border-border" />

                {/* Actions */}
                <div className="space-y-2">
                  {selectedTask && availableTaskTransitions(selectedTask.status).map((transition) => (
                    <button
                      key={transition}
                      type="button"
                      onClick={() => handleTaskTransition(transition)}
                      disabled={!can("task:transition")}
                      title={!can("task:transition") ? "Peran Dispatcher atau Administrator diperlukan" : undefined}
                      className="h-8 w-full bg-brand px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {transition === "start" ? "Mulai perjalanan" : transition === "begin-unloading" ? "Mulai bongkar" : "Selesaikan tugas"}
                    </button>
                  ))}
                  <button
                    onClick={() => router.push(`/tasks/${selectedTask.id}`)}
                    className="w-full h-9 px-4 rounded-lg bg-foreground text-background text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    Buka tugas lengkap
                  </button>
                  <button
                    onClick={() => setTaskSelection(null)}
                    className="w-full h-9 px-4 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-surface-2 transition-colors"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
        )}

        {/* ── FOCUS MODE: Map and full task detail ───────────────────────────── */}
        {inspectorOpen && (
        <main className="relative flex flex-col overflow-hidden">
          {routeData ? (
            <>
              <div className="flex-1 relative">
                <TaskRouteMap task={routeData} />
              </div>

              {/* Trip Detail Overlay */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 30 }}
                className="shrink-0 border-t border-border bg-surface-1 px-4 py-3"
              >
                {/* Trip header */}
                <div className="flex items-start justify-between gap-4 mb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">{selectedTask?.vehicle}</span>
                      <TaskStateBadge status={selectedTask!.status} />
                    </div>
                    <p className="text-xs text-muted mt-0.5 truncate">{selectedTask?.task} · {selectedTask?.tripType}</p>
                  </div>
                  <button
                    onClick={() => setTaskSelection(null)}
                    className="shrink-0 p-1.5 rounded-lg text-muted hover:bg-surface-2 hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-brand"
                    aria-label="Tutup detail"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Stats row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                  <MetricCell icon={<Navigation className="h-3.5 w-3.5" />} label="Jarak" value={`${selectedTask?.distance} km`} mono />
                  <MetricCell icon={<Route className="h-3.5 w-3.5" />} label="Tempuh" value={`${selectedTask?.traveled} km`} mono />
                  <MetricCell icon={<Clock className="h-3.5 w-3.5" />} label="Target tiba" value={selectedTask?.eta ?? "—"} mono />
                  <MetricCell icon={<Truck className="h-3.5 w-3.5" />} label="Kecep. Rata" value={`${selectedTask?.avgSpeed} km/j`} mono />
                </div>

                <div className="flex items-center justify-between border-t border-border pt-2 text-xs">
                  <span className="text-muted">Jenis perjalanan</span>
                  <span className="font-medium text-foreground">{selectedTask?.tripType}</span>
                </div>
              </motion.div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center bg-surface-2">
              <EmptyState
                icon={<MapPin className="w-10 h-10" />}
                title="Pilih tugas untuk lihat rute"
                description="Pilih tugas dari daftar untuk melihat rute perjalanan dan detail trip."
              />
            </div>
          )}
        </main>
        )}
      </div>

      <AnimatePresence>
        {workOrderOpen && (
          <WorkOrderPanel
            onClose={() => setWorkOrderOpen(false)}
            onSubmit={handleCreateWorkOrder}
          />
        )}
        {columnCustomizerOpen && (
          <TaskColumnCustomizer
            visibleColumns={visibleColumns}
            onChange={updateVisibleColumns}
            onClose={() => setColumnCustomizerOpen(false)}
          />
        )}
      </AnimatePresence>

    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <TasksPageContent />
    </Suspense>
  );
}

function jakartaDateTimeInput(timestampMs: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(timestampMs);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}

function jakartaInputToIso(value: string): string {
  return new Date(`${value}:00+07:00`).toISOString();
}

function WorkOrderPanel({ onClose, onSubmit }: {
  onClose: () => void;
  onSubmit: (draft: WorkOrderDraft) => Promise<void>;
}) {
  const nowMs = Date.now();
  const [vehicleId, setVehicleId] = useState(FLEET_VEHICLES[0]?.id ?? 1);
  const [zones] = useState(() => loadGeozones());
  const [routeTemplates] = useState(() => loadRouteTemplates());
  const [routeTemplateId, setRouteTemplateId] = useState(routeTemplates[0]?.id ?? "");
  const [plannedStartAt, setPlannedStartAt] = useState(jakartaDateTimeInput(nowMs + 60 * 60 * 1000));
  const [plannedEndAt, setPlannedEndAt] = useState(jakartaDateTimeInput(nowMs + 8 * 60 * 60 * 1000));
  const [group, setGroup] = useState("Distribusi Jabodetabek");
  const [completionMode, setCompletionMode] = useState<"manual" | "geofence">("manual");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const vehicle = FLEET_VEHICLES.find((item) => item.id === vehicleId);
  const routeTemplate = routeTemplates.find((route) => route.id === routeTemplateId);
  const resolvedRoute = routeTemplate ? resolveRouteTemplate(routeTemplate, zones) : null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!routeTemplate || !resolvedRoute || isSubmitting) return;
    try {
      setIsSubmitting(true);
      await onSubmit({
        vehicleId,
        routeTemplate,
        origin: zoneToRouteStop(resolvedRoute.origin),
        destination: zoneToRouteStop(resolvedRoute.destination),
        plannedStartAt: jakartaInputToIso(plannedStartAt),
        plannedEndAt: jakartaInputToIso(plannedEndAt),
        group,
        completionMode,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Task tidak dapat dibuat");
    } finally {
      setIsSubmitting(false);
    }
  }

  const invalid =
    !routeTemplate ||
    !resolvedRoute ||
    !plannedStartAt ||
    !plannedEndAt ||
    Date.parse(`${plannedEndAt}:00+07:00`) <= Date.parse(`${plannedStartAt}:00+07:00`);
  const canAutoComplete = Boolean(
    resolvedRoute?.origin.operationsGeofenceId && resolvedRoute.destination.operationsGeofenceId
  );

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[100] bg-black/45"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-order-title"
        initial={{ x: 32, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 32, opacity: 0 }}
        transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
        className="ml-auto flex h-full w-full max-w-md flex-col border-l border-border bg-surface-1 shadow-elev-3"
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-5">
          <div>
            <h2 id="work-order-title" className="text-base font-semibold text-foreground">Add Task</h2>
            <p className="text-xs text-muted">Buat tugas pengiriman baru</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand" aria-label="Tutup Add Task">
            <X className="h-4 w-4" />
          </button>
        </header>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            <FormField label="Unit">
              <select value={vehicleId} onChange={(event) => setVehicleId(Number(event.target.value))} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground focus:border-brand focus:outline-none">
                {FLEET_VEHICLES.map((item) => <option key={item.id} value={item.id}>{item.plate_number} · {item.driver_name ?? "Tanpa driver"}</option>)}
              </select>
              {vehicle && <p className="mt-1 text-xs text-muted">{vehicle.brand} {vehicle.model}</p>}
            </FormField>

            <FormField label="Rute From - To">
              <select value={routeTemplateId} onChange={(event) => setRouteTemplateId(event.target.value)} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground focus:border-brand focus:outline-none">
                {routeTemplates.map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}
              </select>
              {resolvedRoute ? (
                <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-y border-border py-2 text-xs">
                  <div><span className="block text-[10px] uppercase tracking-wide text-muted">Asal</span><span className="font-medium text-foreground">{resolvedRoute.origin.name}</span></div>
                  <Route className="h-4 w-4 text-brand" />
                  <div className="text-right"><span className="block text-[10px] uppercase tracking-wide text-muted">Tujuan</span><span className="font-medium text-foreground">{resolvedRoute.destination.name}</span></div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-critical">Rute belum tersedia. Buat geozone dan rute di menu Geofence.</p>
              )}
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label="Mulai">
                <input type="datetime-local" value={plannedStartAt} onChange={(event) => setPlannedStartAt(event.target.value)} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground focus:border-brand focus:outline-none" />
              </FormField>
              <FormField label="Target tiba">
                <input type="datetime-local" value={plannedEndAt} onChange={(event) => setPlannedEndAt(event.target.value)} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground focus:border-brand focus:outline-none" />
              </FormField>
            </div>

            <FormField label="Grup operasi">
              <input value={group} onChange={(event) => setGroup(event.target.value)} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground placeholder:text-faint focus:border-brand focus:outline-none" placeholder="Contoh: Distribusi Jawa Barat" />
            </FormField>

            <FormField label="Penyelesaian tugas">
              <select value={completionMode} onChange={(event) => setCompletionMode(event.target.value as "manual" | "geofence")} className="h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground focus:border-brand focus:outline-none">
                <option value="manual">Manual oleh dispatcher</option>
                <option value="geofence" disabled={!canAutoComplete}>Otomatis saat tiba di geofence{canAutoComplete ? "" : " (sinkronkan rute terlebih dahulu)"}</option>
              </select>
              <p className="mt-1 text-xs text-muted">{canAutoComplete ? "Perjalanan akan diperbarui dari telemetry saat melewati geofence asal dan tujuan." : "Pilih rute dengan geozone yang sudah tersinkron ke backend operasi."}</p>
            </FormField>

            <div className="border-y border-border py-3 text-xs">
              <div className="flex justify-between gap-4"><span className="text-muted">Tugas</span><span className="text-right font-medium text-foreground">{routeTemplate?.name ?? "—"}</span></div>
              <div className="mt-2 flex justify-between gap-4"><span className="text-muted">Status awal</span><span className="font-medium text-foreground">Ditugaskan</span></div>
            </div>

            {error && <p role="alert" className="text-sm text-critical">{error}</p>}
          </div>

          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-4">
            <button type="button" onClick={onClose} className="h-9 border border-border px-4 text-sm font-semibold text-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand">Batal</button>
            <button type="submit" disabled={invalid || isSubmitting} className="h-9 bg-brand px-4 text-sm font-semibold text-slate-950 hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40">{isSubmitting ? "Menyimpan..." : "Buat tugas"}</button>
          </footer>
        </form>
      </motion.aside>
    </motion.div>,
    document.body
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-medium text-muted"><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function TaskTableCell({
  task,
  column,
  pct,
  reducedMotion,
}: {
  task: Task;
  column: TaskColumnId;
  pct: number;
  reducedMotion: boolean;
}) {
  const simpleCell = (value: string, className = "truncate text-muted") => (
    <td className="px-2.5"><p className={className}>{value}</p></td>
  );

  switch (column) {
    case "vehicle":
      return <td className="px-2.5"><p className="font-mono text-xs font-semibold tabular-nums">{task.vehicle}</p><p className="truncate text-[10px] text-muted">{task.driver}</p></td>;
    case "driver":
      return simpleCell(task.driver);
    case "group":
      return simpleCell(task.group);
    case "time":
      return simpleCell(task.time, "font-mono text-[11px] tabular-nums text-muted");
    case "tripType":
      return simpleCell(task.tripType);
    case "status":
      return <td className="px-2.5"><TaskStateBadge status={task.status} /></td>;
    case "task":
      return <td className="px-2.5"><p className="truncate font-medium">{task.task}</p><p className="font-mono text-[10px] text-faint">{task.taskRef}</p></td>;
    case "taskRef":
      return simpleCell(task.taskRef, "font-mono text-[11px] tabular-nums text-muted");
    case "trip":
      return simpleCell(task.trip, "font-mono text-[11px] tabular-nums text-muted");
    case "origin":
      return simpleCell(task.origin);
    case "currentPosition":
      return simpleCell(task.currentPosition, "font-mono text-[11px] tabular-nums text-muted");
    case "destination":
      return simpleCell(task.destination);
    case "eta":
      return simpleCell(task.eta, "font-mono text-[11px] tabular-nums text-muted");
    case "distance":
      return simpleCell(`${task.traveled} / ${task.distance} km`, "font-mono text-[11px] tabular-nums text-muted");
    case "schedule":
      return simpleCell(task.schedule, "font-mono text-[11px] tabular-nums text-muted");
    case "progress":
      return (
        <td className="px-2.5">
          <div className="flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3"><motion.div className="h-full rounded-full" style={{ background: STATUS_META[task.status].colorVar }} initial={false} animate={{ width: `${pct}%` }} transition={reducedMotion ? { duration: 0 } : { duration: 0.6, ease: [0.22, 1, 0.36, 1] }} /></div>
            <span className="w-8 font-mono text-[10px] tabular-nums text-faint">{pct}%</span>
          </div>
        </td>
      );
  }
}

function TaskColumnCustomizer({
  visibleColumns,
  onChange,
  onClose,
}: {
  visibleColumns: TaskColumnId[];
  onChange: (next: TaskColumnId[]) => void;
  onClose: () => void;
}) {
  const [draggedColumn, setDraggedColumn] = useState<TaskColumnId | null>(null);
  const hiddenColumns = TASK_COLUMNS.filter((column) => !visibleColumns.includes(column.id));
  const visibleDefinitions = visibleColumns
    .map((id) => TASK_COLUMNS.find((column) => column.id === id))
    .filter((column): column is TaskColumnDefinition => Boolean(column));

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  function addColumn(id: TaskColumnId) {
    onChange([...visibleColumns, id]);
  }

  function removeColumn(id: TaskColumnId) {
    if (visibleColumns.length === 1) return;
    onChange(visibleColumns.filter((column) => column !== id));
  }

  function moveColumn(target: TaskColumnId) {
    if (!draggedColumn || draggedColumn === target) return;
    const next = [...visibleColumns];
    const fromIndex = next.indexOf(draggedColumn);
    const targetIndex = next.indexOf(target);
    next.splice(fromIndex, 1);
    next.splice(targetIndex, 0, draggedColumn);
    onChange(next);
    setDraggedColumn(null);
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.section
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-columns-title"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
        className="flex max-h-[min(720px,calc(100dvh-2rem))] w-full max-w-4xl flex-col overflow-hidden border border-border bg-surface-1 shadow-elev-3"
      >
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-5">
          <div>
            <h2 id="task-columns-title" className="text-base font-semibold text-foreground">Atur kolom Task Monitor</h2>
            <p className="text-xs text-muted">Pilih field yang ditampilkan dan susun urutannya.</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand" aria-label="Tutup pengaturan kolom">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border overflow-y-auto lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <section className="p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h3 className="text-sm font-semibold text-foreground">Kolom tersedia</h3>
              <span className="font-mono text-xs tabular-nums text-muted">{hiddenColumns.length}</span>
            </div>
            <ul className="space-y-1.5">
              {hiddenColumns.length ? hiddenColumns.map((column) => (
                <li key={column.id}>
                  <button type="button" onClick={() => addColumn(column.id)} className="flex h-9 w-full items-center justify-between border border-border px-3 text-left text-sm text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand">
                    <span>{column.label}</span>
                    <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
                    <span className="sr-only">Tambah {column.label}</span>
                  </button>
                </li>
              )) : <li className="border border-dashed border-border p-3 text-sm text-muted">Semua field sudah ditampilkan.</li>}
            </ul>
          </section>

          <section className="p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h3 className="text-sm font-semibold text-foreground">Kolom terlihat</h3>
              <span className="font-mono text-xs tabular-nums text-muted">{visibleDefinitions.length}</span>
            </div>
            <ul className="space-y-1.5" aria-label="Urutan kolom terlihat">
              {visibleDefinitions.map((column) => (
                <li
                  key={column.id}
                  draggable
                  onDragStart={() => setDraggedColumn(column.id)}
                  onDragEnd={() => setDraggedColumn(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => moveColumn(column.id)}
                  className={`flex h-9 items-center gap-2 border px-2.5 text-sm transition-colors ${draggedColumn === column.id ? "border-brand bg-brand-soft" : "border-border bg-surface-2"}`}
                >
                  <GripVertical className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-foreground">{column.label}</span>
                  <button type="button" onClick={() => removeColumn(column.id)} disabled={visibleColumns.length === 1} className="flex h-6 w-6 shrink-0 items-center justify-center text-muted hover:bg-surface-3 hover:text-critical focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-35" aria-label={`Sembunyikan ${column.label}`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-border px-5 py-4">
          <button type="button" onClick={() => onChange(DEFAULT_VISIBLE_TASK_COLUMNS)} className="inline-flex h-9 items-center gap-2 border border-border px-3 text-sm font-semibold text-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand">
            <RotateCcw className="h-4 w-4" />
            Reset default
          </button>
          <button type="button" onClick={onClose} className="h-9 bg-brand px-4 text-sm font-semibold text-slate-950 hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Selesai</button>
        </footer>
      </motion.section>
    </motion.div>,
    document.body
  );
}

function TaskStateBadge({ status }: { status: TaskStatus }) {
  const meta = STATUS_META[status];

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 border border-border px-1.5 py-0.5 text-[10px] font-semibold"
      style={{ color: meta.colorVar }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.dotColor }} />
      {meta.label}
    </span>
  );
}

function SortHeader({ label, active, direction, onClick }: {
  label: string; active: boolean; direction: "asc" | "desc"; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 text-left font-semibold uppercase tracking-widest text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
    >
      {label}<span className={active ? "text-brand" : "text-faint"}>{active ? (direction === "asc" ? "↑" : "↓") : "↕"}</span>
    </button>
  );
}

/* ─── Metric Cell ──────────────────────────────────────────────────────────── */
function MetricCell({ icon, label, value, mono = false }: {
  icon: React.ReactNode; label: string; value: string; mono?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 border border-border">
      <span className="text-muted shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="text-[9px] font-semibold uppercase tracking-widest text-muted leading-none">{label}</p>
        <p className={`font-mono text-xs font-semibold tabular-nums text-foreground mt-0.5 ${mono ? "" : ""}`}>{value}</p>
      </div>
    </div>
  );
}
