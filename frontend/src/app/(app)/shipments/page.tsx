"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "motion/react";
import { ArrowRight, Clock3, Download, History, Map as MapIcon, MapPin, RotateCcw, Search, Settings2, Table2, X } from "lucide-react";
import { useAppContext } from "@/components/context/AppContext";
import { PageCommandBar, PageCommandTitle, PageMetric, PageToolbar } from "@/components/ui/PageChrome";
import { FLEET_VEHICLES } from "@/lib/fleet-data";
import { OPERATIONS_DATASET, type OperationalTask, type OperationalTrip } from "@/lib/operations-data";
import { loadPersistentWorkOrders } from "@/lib/operations-api";
import { loadStoredWorkOrders, WORK_ORDER_DATA_EVENT, type StoredWorkOrder } from "@/lib/work-order-store";
import { applyOperationsRuntime, loadOperationsRuntime, OPERATIONS_RUNTIME_EVENT } from "@/lib/operations-runtime";
import type { TaskRouteData } from "@/components/map/TaskRouteMap";
import { useReducedMotion } from "@/hooks/useReducedMotion";

const TaskRouteMap = dynamic(() => import("@/components/map/TaskRouteMap"), { ssr: false });

type ShipmentStatus = OperationalTrip["status"];
type SortKey = "status" | "unit" | "eta";
type GroupKey = "status" | "none";
type ShipmentColumnId = "reference" | "unit" | "group" | "gpsTime" | "type" | "status" | "origin" | "destination" | "estimate" | "traveled" | "average" | "eta";

interface ShipmentColumnDefinition {
  id: ShipmentColumnId;
  label: string;
  align?: "right";
  minWidth: number;
  required?: boolean;
}

const SHIPMENT_COLUMNS: ShipmentColumnDefinition[] = [
  { id: "reference", label: "Referensi", minWidth: 112, required: true },
  { id: "unit", label: "Unit", minWidth: 152, required: true },
  { id: "group", label: "Grup", minWidth: 132 },
  { id: "gpsTime", label: "Waktu GPS", minWidth: 128 },
  { id: "type", label: "Tipe", minWidth: 96 },
  { id: "status", label: "Status", minWidth: 112, required: true },
  { id: "origin", label: "Origin", minWidth: 136 },
  { id: "destination", label: "Destination", minWidth: 136 },
  { id: "estimate", label: "Estimasi", minWidth: 104, align: "right" },
  { id: "traveled", label: "Tempuh", minWidth: 104, align: "right" },
  { id: "average", label: "Rata-rata", minWidth: 104, align: "right" },
  { id: "eta", label: "Target tiba", minWidth: 128 },
];
const DEFAULT_SHIPMENT_COLUMNS = SHIPMENT_COLUMNS.map((column) => column.id);
const SHIPMENT_COLUMNS_STORAGE_KEY = "vanguard-shipment-columns-v1";

const STATUS_ORDER: ShipmentStatus[] = ["progress", "unloading", "planned", "completed", "cancelled"];
const statusCopy: Record<ShipmentStatus, string> = {
  planned: "Terjadwal",
  progress: "Berlangsung",
  unloading: "Bongkar",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};
const timeFormatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function projectRoute(trip: OperationalTrip, liveVehicle: typeof FLEET_VEHICLES[number] | undefined): TaskRouteData {
  const last = trip.track.at(-1);
  const current = liveVehicle && liveVehicle.latitude !== null && liveVehicle.longitude !== null
    ? { lat: liveVehicle.latitude, lng: liveVehicle.longitude }
    : last
      ? { lat: last.latitude, lng: last.longitude }
      : { lat: trip.origin.latitude, lng: trip.origin.longitude };
  const vehicle = FLEET_VEHICLES.find((item) => item.id === trip.vehicleId);
  return {
    vehicle: vehicle?.plate_number ?? `Unit ${trip.vehicleId}`,
    driver: vehicle?.driver_name?.trim() || "Pengemudi belum ditetapkan",
    task: `${trip.origin.name} - ${trip.destination.name}`,
    status: trip.status,
    speed: liveVehicle?.speed ?? trip.averageSpeedKph ?? 0,
    origin: { label: trip.origin.name, coord: { lng: trip.origin.longitude, lat: trip.origin.latitude } },
    destination: { label: trip.destination.name, coord: { lng: trip.destination.longitude, lat: trip.destination.latitude } },
    current: { label: vehicle?.plate_number ?? "Unit", coord: current },
    plannedRoute: [
      { lng: trip.origin.longitude, lat: trip.origin.latitude },
      { lng: trip.destination.longitude, lat: trip.destination.latitude },
    ],
    traveledRoute: trip.track.map((point) => ({ lng: point.longitude, lat: point.latitude })),
  };
}

function ShipmentStatusPill({ status }: { status: ShipmentStatus }) {
  const colors: Record<ShipmentStatus, string> = {
    planned: "var(--brand)", progress: "var(--st-driving)", unloading: "var(--st-idle)", completed: "var(--task-completed)", cancelled: "var(--critical)",
  };
  return <span className="inline-flex items-center gap-1.5 text-[11px] font-medium" style={{ color: colors[status] }}><span className="h-1.5 w-1.5 rounded-full" style={{ background: colors[status] }} />{statusCopy[status]}</span>;
}

function mergeWorkOrders(current: StoredWorkOrder[], incoming: StoredWorkOrder[]): StoredWorkOrder[] {
  const byTaskId = new Map(current.map((item) => [item.task.id, item]));
  incoming.forEach((item) => byTaskId.set(item.task.id, item));
  return Array.from(byTaskId.values());
}

function csvCell(value: unknown): string {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function normalizeShipmentColumns(value: unknown): ShipmentColumnId[] | null {
  if (!Array.isArray(value)) return null;
  const allowed = new Set<string>(DEFAULT_SHIPMENT_COLUMNS);
  const selected = new Set(value.filter((item): item is ShipmentColumnId => typeof item === "string" && allowed.has(item)));
  SHIPMENT_COLUMNS.filter((column) => column.required).forEach((column) => selected.add(column.id));
  const normalized = DEFAULT_SHIPMENT_COLUMNS.filter((column) => selected.has(column));
  return normalized.length >= 3 ? normalized : null;
}

export default function ShipmentsPage() {
  const { vehicles } = useAppContext();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ShipmentStatus | "all">("all");
  const [sort, setSort] = useState<SortKey>("status");
  const [group, setGroup] = useState<GroupKey>("status");
  const [selectedTripId, setSelectedTripId] = useState<string | null>(OPERATIONS_DATASET.trips[0]?.id ?? null);
  const [view, setView] = useState<"list" | "map">("list");
  const [storedWorkOrders, setStoredWorkOrders] = useState<StoredWorkOrder[]>([]);
  const [visibleColumns, setVisibleColumns] = useState<ShipmentColumnId[]>(DEFAULT_SHIPMENT_COLUMNS);
  const [columnsReady, setColumnsReady] = useState(false);
  const [columnCustomizerOpen, setColumnCustomizerOpen] = useState(false);

  useEffect(() => {
    const refreshLocal = () => setStoredWorkOrders(loadStoredWorkOrders());
    refreshLocal();
    window.addEventListener(WORK_ORDER_DATA_EVENT, refreshLocal);
    window.addEventListener(OPERATIONS_RUNTIME_EVENT, refreshLocal);
    void loadPersistentWorkOrders().then((remoteItems) => setStoredWorkOrders((current) => mergeWorkOrders(current, remoteItems))).catch(() => undefined);
    return () => {
      window.removeEventListener(WORK_ORDER_DATA_EVENT, refreshLocal);
      window.removeEventListener(OPERATIONS_RUNTIME_EVENT, refreshLocal);
    };
  }, []);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(SHIPMENT_COLUMNS_STORAGE_KEY);
      if (stored) setVisibleColumns(normalizeShipmentColumns(JSON.parse(stored)) ?? DEFAULT_SHIPMENT_COLUMNS);
    } catch {
      setVisibleColumns(DEFAULT_SHIPMENT_COLUMNS);
    } finally {
      setColumnsReady(true);
    }
  }, []);

  useEffect(() => {
    if (!columnsReady) return;
    window.localStorage.setItem(SHIPMENT_COLUMNS_STORAGE_KEY, JSON.stringify(visibleColumns));
  }, [columnsReady, visibleColumns]);

  const { trips, tasks } = useMemo(() => {
    const runtimeDataset = applyOperationsRuntime(OPERATIONS_DATASET, loadOperationsRuntime());
    const byTripId = new Map(runtimeDataset.trips.map((trip) => [trip.id, trip]));
    const byTaskId = new Map(runtimeDataset.tasks.map((task) => [task.id, task]));
    storedWorkOrders.forEach((item) => { byTripId.set(item.trip.id, item.trip); byTaskId.set(item.task.id, item.task); });
    return { trips: Array.from(byTripId.values()), tasks: Array.from(byTaskId.values()) };
  }, [storedWorkOrders]);
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const vehicleById = useMemo(() => new Map([...FLEET_VEHICLES.map((vehicle) => [vehicle.id, vehicle] as const), ...vehicles.map((vehicle) => [vehicle.id, vehicle] as const)]), [vehicles]);

  const rows = useMemo(() => {
    const filtered = trips.filter((trip) => {
      const vehicle = vehicleById.get(trip.vehicleId);
      const task = taskById.get(trip.taskId);
      const haystack = `${vehicle?.plate_number ?? ""} ${vehicle?.driver_name ?? ""} ${task?.reference ?? ""} ${task?.group ?? ""} ${trip.origin.name} ${trip.destination.name}`.toLowerCase();
      return (status === "all" || trip.status === status) && haystack.includes(query.trim().toLowerCase());
    });
    return filtered.sort((a, b) => {
      if (sort === "unit") return (vehicleById.get(a.vehicleId)?.plate_number ?? "").localeCompare(vehicleById.get(b.vehicleId)?.plate_number ?? "");
      if (sort === "eta") return Date.parse(a.plannedArrivalAt) - Date.parse(b.plannedArrivalAt);
      return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || Date.parse(a.plannedArrivalAt) - Date.parse(b.plannedArrivalAt);
    });
  }, [query, sort, status, taskById, trips, vehicleById]);

  const groupedRows = useMemo(() => group === "none"
    ? [{ key: "all", label: "Semua perjalanan", rows }]
    : STATUS_ORDER.map((key) => ({ key, label: statusCopy[key], rows: rows.filter((trip) => trip.status === key) })).filter((section) => section.rows.length > 0), [group, rows]);
  const selected = rows.find((item) => item.id === selectedTripId) ?? trips.find((item) => item.id === selectedTripId) ?? null;
  const route = selected ? projectRoute(selected, vehicleById.get(selected.vehicleId)) : null;
  const running = trips.filter((trip) => trip.status === "progress" || trip.status === "unloading").length;

  function selectTrip(trip: OperationalTrip) { setSelectedTripId(trip.id); setView("map"); }

  useEffect(() => {
    const requestedTripId = searchParams.get("trip");
    if (!requestedTripId) return;
    if (trips.some((trip) => trip.id === requestedTripId)) {
      setSelectedTripId(requestedTripId);
      setView("map");
    }
  }, [searchParams, trips]);
  function exportCsv() {
    const header = ["trip_id", "task_ref", "unit", "driver", "group", "gps_time", "trip_type", "status", "origin", "destination", "distance_km", "traveled_km", "average_speed_kph", "planned_arrival_at"];
    const data = rows.map((trip) => {
      const task = taskById.get(trip.taskId); const vehicle = vehicleById.get(trip.vehicleId);
      return [trip.id, task?.reference, vehicle?.plate_number, vehicle?.driver_name, task?.group, trip.track.at(-1)?.recordedAt, trip.type, statusCopy[trip.status], trip.origin.name, trip.destination.name, trip.distanceKm, trip.traveledKm, trip.averageSpeedKph, trip.plannedArrivalAt];
    });
    const blob = new Blob([[header, ...data].map((line) => line.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "vanguard-perjalanan.csv"; anchor.click(); URL.revokeObjectURL(url);
  }

  return <div className="flex h-[calc(100dvh-3.625rem)] min-h-0 flex-col bg-bg">
    <PageCommandBar className="justify-between"><PageCommandTitle title="Perjalanan" meta="Pantau rute dan status perjalanan" /><div className="flex h-full items-center divide-x divide-border"><PageMetric label="Perjalanan" value={trips.length} /><PageMetric label="Berlangsung" value={running} color="var(--st-driving)" /></div></PageCommandBar>
    <PageToolbar>
      <div className="relative min-w-[200px] flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari unit, referensi, grup, atau rute..." className="h-7 w-full border border-border bg-surface-2 pl-8 pr-3 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand" /></div>
      <select value={status} onChange={(event) => setStatus(event.target.value as ShipmentStatus | "all")} className="h-7 border border-border bg-surface-2 px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-brand"><option value="all">Semua status</option>{Object.entries(statusCopy).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} className="h-7 border border-border bg-surface-2 px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-brand"><option value="status">Urutkan: Status</option><option value="unit">Urutkan: Unit</option><option value="eta">Urutkan: Target tiba</option></select>
      <select value={group} onChange={(event) => setGroup(event.target.value as GroupKey)} className="h-7 border border-border bg-surface-2 px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-brand"><option value="status">Grup: Status</option><option value="none">Tanpa grup</option></select>
      <button type="button" onClick={exportCsv} disabled={rows.length === 0} className="inline-flex h-7 items-center gap-1.5 border border-border bg-surface-2 px-2.5 text-xs font-medium text-foreground hover:bg-surface-3 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand"><Download className="h-3.5 w-3.5" /> Export</button>
      {view === "list" && <button type="button" onClick={() => setColumnCustomizerOpen(true)} className="inline-flex h-7 items-center gap-1.5 border border-border bg-surface-2 px-2.5 text-xs font-medium text-foreground hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-brand"><Settings2 className="h-3.5 w-3.5" /> Kolom</button>}
      <div className="ml-auto flex overflow-hidden border border-border"><button type="button" onClick={() => setView("list")} className={`flex h-7 items-center gap-1 px-2 text-xs font-medium ${view === "list" ? "bg-brand text-signal-ink" : "bg-surface-2 text-muted"}`}><Table2 className="h-3.5 w-3.5" />Daftar</button><button type="button" onClick={() => setView("map")} className={`flex h-7 items-center gap-1 border-l border-border px-2 text-xs font-medium ${view === "map" ? "bg-brand text-signal-ink" : "bg-surface-2 text-muted"}`}><MapIcon className="h-3.5 w-3.5" />Peta</button></div>
    </PageToolbar>
    {view === "list" ? <ShipmentTable groupedRows={groupedRows} taskById={taskById} vehicleById={vehicleById} visibleColumns={visibleColumns} onSelect={selectTrip} /> : route && selected ? <div className="grid min-h-0 flex-1 grid-cols-[280px_minmax(0,1fr)] overflow-hidden xl:grid-cols-[280px_minmax(0,1fr)_288px]"><aside className="min-h-0 overflow-y-auto border-r border-border bg-surface-1"><div className="sticky top-0 z-10 border-b border-border bg-surface-2 px-3 py-2 text-[10px] font-semibold uppercase text-muted">Perjalanan terlihat · {rows.length}</div>{rows.map((trip) => { const vehicle = vehicleById.get(trip.vehicleId); const task = taskById.get(trip.taskId); const isSelected = selected.id === trip.id; return <button key={trip.id} type="button" onClick={() => setSelectedTripId(trip.id)} className={`v2-selectable-row block w-full border-b border-border px-3 py-2.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset ${isSelected ? "bg-brand-soft" : ""}`} data-selected={isSelected}><div className="flex items-center justify-between gap-2"><span className="font-mono text-xs font-semibold text-foreground">{vehicle?.plate_number}</span><ShipmentStatusPill status={trip.status} /></div><p className="mt-1 truncate text-xs text-foreground">{trip.origin.name} → {trip.destination.name}</p><p className="mt-0.5 truncate font-mono text-[10px] text-muted">{task?.reference} · {task?.group}</p></button>; })}</aside><main className="min-w-0"><TaskRouteMap task={route} /></main><ShipmentInspector trip={selected} task={taskById.get(selected.taskId)} vehicle={vehicleById.get(selected.vehicleId)} /></div> : <div className="flex flex-1 items-center justify-center text-sm text-muted">Perjalanan tidak ditemukan.</div>}
    {columnCustomizerOpen && <ShipmentColumnCustomizer visibleColumns={visibleColumns} onChange={setVisibleColumns} onClose={() => setColumnCustomizerOpen(false)} />}
  </div>;
}

function ShipmentInspector({ trip, task, vehicle }: { trip: OperationalTrip; task: OperationalTask | undefined; vehicle: typeof FLEET_VEHICLES[number] | undefined }) {
  const progress = trip.distanceKm > 0 ? Math.min(100, Math.max(0, (trip.traveledKm / trip.distanceKm) * 100)) : 0;
  const gpsTime = trip.track.at(-1)?.recordedAt;
  const tripType = trip.type === "main-trip" ? "Main Task" : trip.type === "pre-trip" ? "Pre Task" : "Return";

  return <aside className="hidden min-h-0 overflow-y-auto border-l border-border bg-surface-1 xl:block">
    <div className="border-b border-border px-4 py-3">
      <div className="flex items-center justify-between gap-2"><span className="font-mono text-sm font-semibold text-foreground">{vehicle?.plate_number ?? `Unit ${trip.vehicleId}`}</span><ShipmentStatusPill status={trip.status} /></div>
      <p className="mt-1 truncate text-xs text-muted">{vehicle?.driver_name?.trim() || "Pengemudi belum ditetapkan"}</p>
    </div>
    <div className="space-y-4 px-4 py-3">
      <section>
        <p className="sign text-[10px] font-semibold uppercase text-muted">Penugasan</p>
        <p className="mt-2 font-mono text-xs font-semibold text-foreground">{task?.reference ?? "—"}</p>
        <p className="mt-1 text-xs text-muted">{task?.group ?? "Grup belum ditetapkan"} · {tripType}</p>
      </section>
      <section className="border-t border-border pt-3">
        <p className="sign text-[10px] font-semibold uppercase text-muted">Rute</p>
        <div className="mt-2 grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 gap-y-2 text-xs"><MapPin className="h-3.5 w-3.5 text-st-driving" /><span className="truncate text-foreground">{trip.origin.name}</span><ArrowRight className="h-3.5 w-3.5 text-muted" /><span className="truncate text-foreground">{trip.destination.name}</span></div>
      </section>
      <section className="border-t border-border pt-3">
        <div className="flex items-center justify-between text-[10px] uppercase text-muted"><span>Progres jarak</span><span className="font-mono">{progress.toFixed(0)}%</span></div>
        <div className="mt-2 h-1.5 overflow-hidden bg-surface-3"><div className="h-full bg-st-driving" style={{ width: `${progress}%` }} /></div>
        <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums"><span>{trip.traveledKm.toFixed(1)} km</span><span className="text-muted">dari {trip.distanceKm.toFixed(1)} km</span></div>
      </section>
      <section className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-border pt-3">
        <InspectorValue label="Kecepatan rata-rata" value={trip.averageSpeedKph === null ? "—" : `${trip.averageSpeedKph} km/j`} />
        <InspectorValue label="Target tiba" value={timeFormatter.format(Date.parse(trip.plannedArrivalAt))} />
        <InspectorValue label="Waktu GPS" value={gpsTime ? timeFormatter.format(Date.parse(gpsTime)) : "Belum tersedia"} />
        <InspectorValue label="ID perjalanan" value={trip.id} />
      </section>
    </div>
    <div className="sticky bottom-0 mt-auto grid grid-cols-2 border-t border-border bg-surface-1">
      <Link href={`/tasks?task=${trip.taskId}`} className="flex h-9 items-center justify-center gap-1.5 border-r border-border text-xs font-medium text-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset"><Clock3 className="h-3.5 w-3.5" />Detail tugas</Link>
      <Link href={`/history?trip=${trip.id}`} className="flex h-9 items-center justify-center gap-1.5 text-xs font-medium text-foreground hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset"><History className="h-3.5 w-3.5" />Riwayat</Link>
    </div>
  </aside>;
}

function InspectorValue({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[10px] uppercase text-muted">{label}</p><p className="mt-1 truncate font-mono text-[11px] font-medium tabular-nums text-foreground" title={value}>{value}</p></div>;
}

function ShipmentTable({ groupedRows, taskById, vehicleById, visibleColumns, onSelect }: { groupedRows: Array<{ key: string; label: string; rows: OperationalTrip[] }>; taskById: Map<OperationalTask["id"], OperationalTask>; vehicleById: Map<number, typeof FLEET_VEHICLES[number]>; visibleColumns: ShipmentColumnId[]; onSelect: (trip: OperationalTrip) => void }) {
  const definitions = visibleColumns.map((id) => SHIPMENT_COLUMNS.find((column) => column.id === id)).filter((column): column is ShipmentColumnDefinition => Boolean(column));
  const tableWidth = definitions.reduce((total, column) => total + column.minWidth, 0);
  return <div className="min-h-0 flex-1 overflow-auto"><table className="w-full border-collapse text-xs" style={{ minWidth: Math.max(720, tableWidth) }}><thead className="sticky top-0 z-10 bg-surface-2 text-left text-[10px] font-semibold uppercase text-muted"><tr className="border-b border-border">{definitions.map((column) => <th key={column.id} className={`px-3 py-2 ${column.align === "right" ? "text-right" : ""}`}>{column.label}</th>)}</tr></thead><tbody>{groupedRows.map((section) => <GroupedShipmentRows key={section.key} label={section.label} rows={section.rows} taskById={taskById} vehicleById={vehicleById} visibleColumns={visibleColumns} onSelect={onSelect} />)}</tbody></table></div>;
}

function GroupedShipmentRows({ label, rows, taskById, vehicleById, visibleColumns, onSelect }: { label: string; rows: OperationalTrip[]; taskById: Map<OperationalTask["id"], OperationalTask>; vehicleById: Map<number, typeof FLEET_VEHICLES[number]>; visibleColumns: ShipmentColumnId[]; onSelect: (trip: OperationalTrip) => void }) {
  return <><tr className="h-8 border-b border-border bg-surface-3"><td colSpan={visibleColumns.length} className="px-3 text-[10px] font-semibold uppercase text-muted">{label} ({rows.length})</td></tr>{rows.map((trip) => { const vehicle = vehicleById.get(trip.vehicleId); const task = taskById.get(trip.taskId); return <tr key={trip.id} tabIndex={0} onClick={() => onSelect(trip)} onKeyDown={(event) => { if (event.key === "Enter") onSelect(trip); }} className="h-10 cursor-pointer border-b border-border text-foreground hover:bg-surface-2 focus-visible:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset">{visibleColumns.map((column) => <ShipmentCell key={column} column={column} trip={trip} task={task} vehicle={vehicle} />)}</tr>; })}</>;
}

function ShipmentCell({ column, trip, task, vehicle }: { column: ShipmentColumnId; trip: OperationalTrip; task: OperationalTask | undefined; vehicle: typeof FLEET_VEHICLES[number] | undefined }) {
  const gpsTime = trip.track.at(-1)?.recordedAt;
  switch (column) {
    case "reference": return <td className="px-3 font-mono text-[11px] text-brand">{task?.reference ?? "—"}</td>;
    case "unit": return <td className="px-3"><p className="font-mono text-xs font-semibold">{vehicle?.plate_number ?? `Unit ${trip.vehicleId}`}</p><p className="max-w-40 truncate text-[10px] text-muted">{vehicle?.driver_name?.trim() || "Tanpa pengemudi"}</p></td>;
    case "group": return <td className="max-w-44 truncate px-3 text-[11px] text-muted">{task?.group ?? "—"}</td>;
    case "gpsTime": return <td className="px-3 font-mono text-[11px] tabular-nums text-muted">{gpsTime ? timeFormatter.format(Date.parse(gpsTime)) : "—"}</td>;
    case "type": return <td className="px-3 text-[11px] text-muted">{trip.type === "main-trip" ? "Main Task" : trip.type === "pre-trip" ? "Pre Task" : "Return"}</td>;
    case "status": return <td className="px-3"><ShipmentStatusPill status={trip.status} /></td>;
    case "origin": return <td className="max-w-44 truncate px-3">{trip.origin.name}</td>;
    case "destination": return <td className="max-w-44 truncate px-3">{trip.destination.name}</td>;
    case "estimate": return <td className="px-3 text-right font-mono tabular-nums">{trip.distanceKm.toFixed(1)} km</td>;
    case "traveled": return <td className="px-3 text-right font-mono tabular-nums">{trip.traveledKm.toFixed(1)} km</td>;
    case "average": return <td className="px-3 text-right font-mono tabular-nums">{trip.averageSpeedKph === null ? "—" : `${trip.averageSpeedKph} km/j`}</td>;
    case "eta": return <td className="px-3 font-mono tabular-nums text-muted">{timeFormatter.format(Date.parse(trip.plannedArrivalAt))}</td>;
  }
}

function ShipmentColumnCustomizer({ visibleColumns, onChange, onClose }: { visibleColumns: ShipmentColumnId[]; onChange: (columns: ShipmentColumnId[]) => void; onClose: () => void }) {
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  function toggleColumn(column: ShipmentColumnDefinition) {
    if (column.required) return;
    const selected = new Set(visibleColumns);
    if (selected.has(column.id)) selected.delete(column.id); else selected.add(column.id);
    onChange(DEFAULT_SHIPMENT_COLUMNS.filter((id) => selected.has(id)));
  }

  return <motion.div
    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4"
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    transition={reducedMotion ? { duration: 0 } : { duration: 0.14 }}
    onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
  >
    <motion.section
      role="dialog"
      aria-modal="true"
      aria-labelledby="shipment-columns-title"
      className="w-full max-w-md border border-border bg-surface-1 shadow-elev-3"
      initial={reducedMotion ? false : { opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
    >
      <header className="flex h-12 items-center justify-between border-b border-border px-4"><div><h2 id="shipment-columns-title" className="text-sm font-semibold text-foreground">Atur kolom perjalanan</h2><p className="text-[10px] text-muted">Pilihan tersimpan otomatis di perangkat ini.</p></div><button type="button" onClick={onClose} aria-label="Tutup pengaturan kolom" className="grid h-8 w-8 place-items-center text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"><X className="h-4 w-4" /></button></header>
      <div className="grid grid-cols-2 gap-px bg-border p-px">{SHIPMENT_COLUMNS.map((column) => { const checked = visibleColumns.includes(column.id); return <label key={column.id} className={`flex min-h-10 items-center gap-2 bg-surface-1 px-3 text-xs ${column.required ? "cursor-not-allowed text-muted" : "cursor-pointer text-foreground hover:bg-surface-2"}`}><input type="checkbox" checked={checked} disabled={column.required} onChange={() => toggleColumn(column)} className="h-3.5 w-3.5 accent-[var(--brand)]" /><span>{column.label}</span>{column.required && <span className="ml-auto text-[9px] uppercase text-faint">Wajib</span>}</label>; })}</div>
      <footer className="flex h-12 items-center justify-between border-t border-border px-4"><button type="button" onClick={() => onChange(DEFAULT_SHIPMENT_COLUMNS)} className="inline-flex h-7 items-center gap-1.5 px-2 text-xs text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"><RotateCcw className="h-3.5 w-3.5" /> Reset</button><button type="button" onClick={onClose} className="h-7 bg-brand px-3 text-xs font-semibold text-signal-ink hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2">Selesai</button></footer>
    </motion.section>
  </motion.div>;
}
