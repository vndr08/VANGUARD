"use client";

import dynamic from "next/dynamic";
import { Suspense, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  Map,
  Table as TableIcon,
  Search,
  Maximize2,
  CircleDot,
  Hexagon,
  AlertTriangle,
  Navigation,
  Fuel,
  X,
  SortAsc,
  SortDesc,
  ChevronRight,
} from "lucide-react";
import { FLEET_VEHICLES, toMapVehicle } from "@/lib/fleet-data";
import type { Vehicle } from "@/types";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useToast } from "@/components/ui/Toast";
import { useAppContext } from "@/components/context/AppContext";
import { StatusPill } from "@/components/ui/Badge";
import { Skeleton, EmptyState } from "@/components/ui/Card";
import {
  TableContainer,
  TableHead,
  TableHeadCell,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/Table";
import { Button } from "@/components/ui/Button";
import { useLayerVisibility } from "@/hooks/useMapHooks";
import { DEFAULT_LAYER_VISIBILITY } from "@/components/map/types";
import type { LayerVisibility } from "@/components/map/types";
import { W_LIST } from "@/lib/layout-constants";

/* ─── Map (lazy — browser only) ─────────────────────────────────────────── */
const TrackingMap = dynamic(() => import("@/components/map/TrackingMap"), {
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

/* ─── Types ──────────────────────────────────────────────────────────────── */
import { toCanonicalStatus, CANONICAL_STATUSES } from "@/lib/status";
type FilterStatus = "all" | "driving" | "idle" | "stop" | "offline" | "delayed";

/* ─── Helpers ───────────────────────────────────────────────────────────── */
function timeAgo(iso?: string): string {
  if (!iso) return "—";
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diff < 1) return "Baru saja";
  if (diff < 60) return `${diff}m lalu`;
  if (diff < 1440) return `${Math.floor(diff / 60)}j lalu`;
  return `${Math.floor(diff / 1440)}d lalu`;
}

function toVehicleSlug(plateNumber: string): string {
  return plateNumber.toLowerCase().replace(/\s+/g, "");
}

/* ─── Inline status icons (match Badge.tsx) ─────────────────────────────── */
function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className="w-full h-full">
      <path d="M4 3.5l9 4.5-9 4.5V3.5z" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className="w-full h-full">
      <rect x="3" y="3" width="3.5" height="10" rx="0.5" />
      <rect x="9.5" y="3" width="3.5" height="10" rx="0.5" />
    </svg>
  );
}
function StopIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className="w-full h-full">
      <rect x="3" y="3" width="10" height="10" rx="1" />
    </svg>
  );
}
function OfflineIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-full h-full">
      <circle cx="8" cy="8" r="5.5" />
      <line x1="4" y1="4" x2="12" y2="12" />
    </svg>
  );
}
function DelayedIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-full h-full">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.5V8l2.5 2" />
    </svg>
  );
}

/* ─── STATUS_META ───────────────────────────────────────────────────────── */
const STATUS_META: Record<
  FilterStatus,
  { label: string; icon: React.ReactNode; colorVar: string }
> = {
  all:       { label: "Semua",      icon: null,            colorVar: "var(--text)" },
  driving:   { label: "Berkendara",  icon: <PlayIcon />,    colorVar: "var(--st-driving)" },
  idle:      { label: "Diam",        icon: <PauseIcon />,   colorVar: "var(--st-idle)" },
  stop:      { label: "Berhenti",    icon: <StopIcon />,    colorVar: "var(--st-stop)" },
  offline:   { label: "Offline",     icon: <OfflineIcon />, colorVar: "var(--st-offline)" },
  delayed:   { label: "Terlambat",  icon: <DelayedIcon />, colorVar: "var(--st-delayed)" },
};

const GROUP_ORDER: FilterStatus[] = [
  "driving",
  "idle",
  "stop",
  "offline",
  "delayed",
];

/* ─── Table sort ─────────────────────────────────────────────────────────── */
type SortKey = "plate_number" | "driver_name" | "status" | "speed" | "last_update";
type SortDir = "asc" | "desc" | false;

/* ─── SpeedingInfo ──────────────────────────────────────────────────────── */
interface SpeedingInfo {
  plate_number: string;
  speed: number;
  address: string;
}

/* ─── Main Page ──────────────────────────────────────────────────────────── */
function TrackingPageContent() {
  const { warning } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const reducedMotion = useReducedMotion();
  const fitAllRef = useRef<(() => void) | null>(null);

  const handleFitAllReady = useCallback(
    (fitAll: (() => void) | null) => {
      fitAllRef.current = fitAll;
    },
    []
  );

  /* ── State ──────────────────────────────────────────────────────────────── */
  const { vehicles: contextVehicles } = useAppContext();
  const vehicles = contextVehicles.length > 0 ? contextVehicles : FLEET_VEHICLES;
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [listSearchOpen, setListSearchOpen] = useState(false);
  const listSearchInputRef = useRef<HTMLInputElement>(null);
  const vehicleRowRefs = useRef<globalThis.Map<number, HTMLButtonElement>>(
    new globalThis.Map()
  );
  const [filter, setFilter] = useState<FilterStatus>("all");
  const [viewMode, setViewMode] = useState<"map" | "table">("map");

  /* Map style selected by the operator. */
  const [mapLayer, setMapLayer] = useState<
    "basemap" | "satellite" | "traffic"
  >("basemap");

  /** Layer visibility — single source of truth shared between toolbar, panel, and MapView */
  const { visibility, toggle } = useLayerVisibility({
    ...DEFAULT_LAYER_VISIBILITY,
    cluster: true,
    showTrack: false,
    plannedRoute: false,
    actualRoute: false,
    checkpoint: false,
    geofence: false,
  });

  /* Table sort */
  const [sortKey, setSortKey] = useState<SortKey>("plate_number");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  useEffect(() => {
    if (listSearchOpen) listSearchInputRef.current?.focus();
  }, [listSearchOpen]);

  /** Track which status groups are collapsed (true = collapsed/hidden) */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  function toggleGroup(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /* Speeding popup */
  const [speeding, setSpeeding] = useState<SpeedingInfo | null>(null);

  /* ── Vehicle selection from canonical/legacy URL ───────────────────────── */
  useEffect(() => {
    const focus = searchParams.get("focus");
    const vehicleSlug = searchParams.get("vehicle");

    let selectedVehicle: Vehicle | undefined;

    if (focus) {
      const id = Number.parseInt(focus, 10);

      if (!Number.isNaN(id)) {
        selectedVehicle = vehicles.find((vehicle) => vehicle.id === id);
      }
    } else if (vehicleSlug) {
      const normalizedSlug = vehicleSlug.toLowerCase().replace(/\s+/g, "");

      selectedVehicle = vehicles.find(
        (vehicle) =>
          toVehicleSlug(vehicle.plate_number) === normalizedSlug
      );
    }

    setSelectedId(selectedVehicle?.id ?? null);

    if (selectedVehicle) {
      setViewMode("map");
    }

    // Normalize the legacy plate slug to the stable numeric identity contract.
    if (
      selectedVehicle &&
      (vehicleSlug !== null || focus !== String(selectedVehicle.id))
    ) {
      const params = new URLSearchParams(searchParams.toString());

      params.set("focus", String(selectedVehicle.id));
      params.delete("vehicle");

      const query = params.toString();

      router.replace(
        query ? `/tracking?${query}` : "/tracking",
        { scroll: false }
      );
    }
  }, [router, searchParams, vehicles]);

  /* ── Speeding detection ────────────────────────────────────────────────── */
  const speedingInitializedRef =
    useRef(false);

  const speedingVehicleIdsRef =
    useRef<Set<number>>(new Set());

  useEffect(() => {
    const currentSpeedingIds =
      new Set(
        vehicles
          .filter(
            (vehicle) =>
              toCanonicalStatus(
                vehicle.status
              ) === "driving" &&
              vehicle.speed > 80
          )
          .map(
            (vehicle) =>
              vehicle.id
          )
      );

    // Jangan menampilkan alert mock hanya karena halaman baru dibuka.
    if (
      !speedingInitializedRef.current
    ) {
      speedingInitializedRef.current =
        true;

      speedingVehicleIdsRef.current =
        currentSpeedingIds;

      return;
    }

    const newlySpeeding =
      vehicles.find(
        (vehicle) =>
          currentSpeedingIds.has(
            vehicle.id
          ) &&
          !speedingVehicleIdsRef.current.has(
            vehicle.id
          )
      );

    speedingVehicleIdsRef.current =
      currentSpeedingIds;

    if (!newlySpeeding) {
      return;
    }

    setSpeeding({
      plate_number:
        newlySpeeding.plate_number,
      speed:
        newlySpeeding.speed,
      address:
        "Lokasi kendaraan sedang diperbarui",
    });

  }, [vehicles]);

  useEffect(() => {
    if (!speeding) {
      return;
    }

    const timer =
      window.setTimeout(
        () => {
          setSpeeding(null);
        },
        6000
      );

    return () => {
      window.clearTimeout(timer);
    };
  }, [speeding]);

  /* ── Filtered + sorted vehicles ────────────────────────────────────────── */
  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      // Normalize status so "stopped" → "stop" matches filter "stop"
      const canonical = toCanonicalStatus(v.status);
      const matchesFilter = filter === "all" || canonical === filter;
      const matchesSearch =
        !q ||
        v.plate_number.toLowerCase().includes(q) ||
        (v.driver_name ?? "").toLowerCase().includes(q);
      return matchesFilter && matchesSearch;
    });
  }, [vehicles, filter, search]);

  const sortedVehicles = useMemo(() => {
    return [...filteredVehicles].sort((a, b) => {
      if (!sortDir) return 0;
      let av = "", bv = "";
      switch (sortKey) {
        case "plate_number":  av = a.plate_number; bv = b.plate_number; break;
        case "driver_name":   av = a.driver_name ?? ""; bv = b.driver_name ?? ""; break;
        case "status":        av = a.status; bv = b.status; break;
        case "speed":         av = String(a.speed); bv = String(b.speed); break;
        case "last_update":   av = a.last_update; bv = b.last_update; break;
      }
      const cmp = av.localeCompare(bv, "id");
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filteredVehicles, sortKey, sortDir]);

  /* ── Counts per status ─────────────────────────────────────────────────── */
  const counts = useMemo(() => {
    const c: Record<FilterStatus, number> = {
      all: vehicles.length, driving: 0, idle: 0, stop: 0, offline: 0, delayed: 0,
    };
    vehicles.forEach((v) => {
      const canonical = toCanonicalStatus(v.status);
      if (canonical in c) c[canonical]++;
    });
    return c;
  }, [vehicles]);

  /* ── Grouped vehicle list for map sidebar ──────────────────────────────── */
  const groupedVehicles = useMemo(() => {
    const groups: Record<string, Vehicle[]> = {};
    sortedVehicles.forEach((v) => {
      const canonical = toCanonicalStatus(v.status);
      if (!groups[canonical]) groups[canonical] = [];
      groups[canonical].push(v);
    });
    return groups;
  }, [sortedVehicles]);

  const orderedListVehicles = useMemo(
    () =>
      GROUP_ORDER.flatMap((status) => groupedVehicles[status] ?? []),
    [groupedVehicles]
  );

  /* ── Select handlers ────────────────────────────────────────────────────── */
  const handleSelect = useCallback((id: number | null) => {
    const params = new URLSearchParams(searchParams.toString());

    params.delete("vehicle");

    if (id === null) {
      params.delete("focus");
    } else {
      const selectedVehicle = vehicles.find(
        (vehicle) => vehicle.id === id
      );

      if (!selectedVehicle) return;

      params.set("focus", String(selectedVehicle.id));
    }

    setSelectedId(id);

    if (id !== null && viewMode === "table") {
      setViewMode("map");
    }

    const query = params.toString();

    router.push(
      query ? `/tracking?${query}` : "/tracking",
      { scroll: false }
    );
  }, [router, searchParams, vehicles, viewMode]);

  useEffect(() => {
    if (selectedId === null) return;

    const selectedVehicle = filteredVehicles.find(
      (vehicle) => vehicle.id === selectedId
    );
    if (!selectedVehicle) return;

    const group = toCanonicalStatus(selectedVehicle.status);
    if (collapsedGroups.has(group)) {
      setCollapsedGroups((previous) => {
        const next = new Set(previous);
        next.delete(group);
        return next;
      });
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      vehicleRowRefs.current.get(selectedId)?.scrollIntoView({
        block: "nearest",
        behavior: reducedMotion ? "auto" : "smooth",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [collapsedGroups, filteredVehicles, reducedMotion, selectedId]);

  function handleVehicleRowKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    vehicleId: number
  ) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

    event.preventDefault();
    const currentIndex = orderedListVehicles.findIndex(
      (vehicle) => vehicle.id === vehicleId
    );
    if (currentIndex < 0) return;

    const direction = event.key === "ArrowDown" ? 1 : -1;
    const nextVehicle = orderedListVehicles[currentIndex + direction];
    if (!nextVehicle) return;

    handleSelect(nextVehicle.id);
    window.requestAnimationFrame(() => {
      vehicleRowRefs.current.get(nextVehicle.id)?.focus();
    });
  }

  useEffect(() => {
    if (selectedId === null) {
      return;
    }

    const selectionStillVisible =
      filteredVehicles.some(
        (vehicle) =>
          vehicle.id === selectedId
      );

    if (selectionStillVisible) {
      return;
    }

    const params =
      new URLSearchParams(
        searchParams.toString()
      );

    params.delete("vehicle");
    params.delete("focus");

    setSelectedId(null);

    const query =
      params.toString();

    router.replace(
      query
        ? `/tracking?${query}`
        : "/tracking",
      {
        scroll: false,
      }
    );
  }, [
    filteredVehicles,
    router,
    searchParams,
    selectedId,
  ]);

  /* ── Toolbar handlers ───────────────────────────────────────────────────── */
  function handleModeToggle(
    mode: "map" | "table"
  ) {
    setViewMode(mode);
  }

  function handleLayerChange(
    layer: typeof mapLayer
  ) {
    setMapLayer(layer);
  }

  function handleZoomToFit() {
    if (!fitAllRef.current) {
      warning("Peta belum siap", "Tunggu hingga peta selesai dimuat");
      return;
    }

    fitAllRef.current();
  }

  function handleClusterToggle() {
    toggle("cluster");
  }

  function handleZoneToggle() {
    toggle("geofence");
  }

  /* ── Sort handler ──────────────────────────────────────────────────────── */
  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : d === "desc" ? false : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function sortIcon(key: SortKey) {
    if (sortKey !== key || !sortDir) {
      return <SortAsc className="w-3 h-3 opacity-30" />;
    }
    return sortDir === "asc"
      ? <SortAsc className="w-3 h-3" />
      : <SortDesc className="w-3 h-3" />;
  }

  /* ──────────────────────────────────────────────────────────────────────── */
  return (
    <div className="flex h-[calc(100dvh-3.625rem)] max-h-[calc(100dvh-3.625rem)] min-h-0 flex-col overflow-hidden">
      {/* ── TOOLBAR ────────────────────────────────────────────────────────── */}
      <header
        className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 border-b border-border bg-surface-1 px-2 py-1 xl:h-9 xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:gap-2 xl:px-3 xl:py-0"
        role="toolbar"
        aria-label="Kontrol Realtime Monitor"
      >
        {/* Left: mode toggle */}
        <div className="flex h-7 shrink-0 items-center gap-1 border border-border bg-surface-2 p-0.5">
          <button
            id="tsb-mode-map"
            onClick={() => handleModeToggle("map")}
            className={`flex h-6 items-center gap-1.5 px-2 text-xs font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-brand ${
              viewMode === "map"
                ? "bg-brand text-white shadow-sm"
                : "text-muted hover:text-foreground hover:bg-surface-3"
            }`}
            aria-pressed={viewMode === "map"}
          >
            <Map className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Peta</span>
          </button>
          <button
            id="tsb-mode-tbl"
            onClick={() => handleModeToggle("table")}
            className={`flex h-6 items-center gap-1.5 px-2 text-xs font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-brand ${
              viewMode === "table"
                ? "bg-brand text-white shadow-sm"
                : "text-muted hover:text-foreground hover:bg-surface-3"
            }`}
            aria-pressed={viewMode === "table"}
          >
            <TableIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tabel</span>
          </button>
        </div>

        {/* Center: compact operational status filter */}
        <label
          id="tracking-status-filter"
          className="order-3 col-span-2 flex h-7 min-w-0 items-center gap-1.5 xl:order-none xl:col-span-1"
        >
          <span className="text-[11px] text-muted">Status</span>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as FilterStatus)}
            className="h-7 min-w-[148px] border border-border bg-surface-1 px-2 text-[11px] font-medium text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            aria-label="Filter status armada"
          >
            {(Object.keys(STATUS_META) as FilterStatus[])
              .filter((key) => key === "all" || counts[key] > 0 || key === filter)
              .map((key) => (
                <option key={key} value={key}>
                  {STATUS_META[key].label} ({counts[key]})
                </option>
              ))}
          </select>
        </label>

        {/* Right: map presentation controls */}
        <div className="flex min-w-0 items-center justify-self-end gap-1 xl:gap-2">
          <label className="hidden h-7 items-center gap-1 border border-border bg-surface-1 px-2 text-[11px] text-muted xl:flex">
            <span>Urutkan</span>
            <select
              value={sortKey}
              onChange={(event) => {
                setSortKey(event.target.value as SortKey);
                setSortDir("asc");
              }}
              className="h-6 border-0 bg-transparent pr-1 text-[11px] font-medium text-foreground focus-visible:outline-2 focus-visible:outline-brand"
              aria-label="Urutkan unit"
            >
              <option value="plate_number">Unit</option>
              <option value="driver_name">Pengemudi</option>
              <option value="status">Status</option>
              <option value="speed">Kecepatan</option>
              <option value="last_update">Update</option>
            </select>
          </label>
          {viewMode === "map" && (
            <>
              <div
                className="flex h-7 items-center gap-1 border border-border bg-surface-2 p-0.5"
                role="group"
                aria-label="Jenis peta"
              >
                {(
                  [
                    ["basemap", "Standar"],
                    ["satellite", "Satelit"],
                    ["traffic", "Lalu Lintas"],
                  ] as const
                ).map(([layer, label]) => {
                  const active = mapLayer === layer;
                  return (
                    <button
                      key={layer}
                      id={`tsb-map-layer-${layer}`}
                      type="button"
                      onClick={() => handleLayerChange(layer)}
                      className={`
                        h-6 whitespace-nowrap px-2 text-xs font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-brand
                        ${active
                          ? "bg-brand text-white shadow-sm"
                          : "text-muted hover:text-foreground hover:bg-surface-3"
                        }
                      `}
                      aria-pressed={active}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <Button
                id="tsb-zoom"
                variant="ghost"
                size="icon"
                onClick={handleZoomToFit}
                icon={<Maximize2 className="h-4 w-4" />}
                aria-label="Tampilkan seluruh unit"
                title="Tampilkan seluruh unit"
              />

              <Button
                id="tsb-cluster"
                variant={visibility.cluster ? "primary" : "ghost"}
                size="sm"
                onClick={handleClusterToggle}
                icon={<CircleDot className="h-4 w-4" />}
                aria-pressed={visibility.cluster}
                aria-label="Aktifkan atau nonaktifkan cluster kendaraan"
                title="Cluster digunakan pada overview; kendaraan tampil satu per satu ketika zoom dekat"
              >
                <span className="hidden md:inline">Cluster</span>
              </Button>

              <Button
                id="tsb-zone"
                variant={visibility.geofence ? "primary" : "ghost"}
                size="sm"
                onClick={handleZoneToggle}
                icon={<Hexagon className="h-4 w-4" />}
                aria-pressed={visibility.geofence}
              >
                <span className="hidden md:inline">Zona</span>
              </Button>
            </>
          )}

          {viewMode === "table" && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                id="tsb-find"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari plat atau pengemudi..."
                className="h-8 w-60 rounded-md border border-border bg-surface-2 pl-9 pr-3 text-xs text-foreground placeholder:text-faint transition-all duration-200 focus:border-brand focus:bg-surface-1 focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </div>
          )}
        </div>
      </header>

      {/* ── CONTENT ────────────────────────────────────────────────────────── */}
      {viewMode === "map" ? (
        <div className="grid min-h-0 flex-1 overflow-hidden" style={{ gridTemplateColumns: `${W_LIST}px minmax(0, 1fr)` }}>
          {/* ── LEFT: Vehicle List ─────────────────────────────────────────── */}
          <aside
            id="tracking-vehicle-list"
            className="flex min-h-0 flex-col overflow-hidden border-r border-border bg-surface-1"
            aria-label="Daftar kendaraan"
          >
            <div className="flex h-9 shrink-0 items-center border-b border-border bg-surface-1 px-3">
              {listSearchOpen ? (
                <div className="relative flex w-full items-center gap-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    ref={listSearchInputRef}
                    id="tsb-find"
                    type="text"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setSearch("");
                        setListSearchOpen(false);
                      }
                    }}
                    placeholder="Cari plat atau pengemudi..."
                    className="h-8 min-w-0 flex-1 border border-border bg-surface-1 pl-9 pr-3 text-sm text-foreground placeholder:text-faint transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setListSearchOpen(false);
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
                    aria-label="Tutup pencarian"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-foreground">Daftar Armada</p>
                    <p className="text-[11px] text-muted">{filteredVehicles.length} unit</p>
                  </div>
                  <span className="mr-1 flex h-6 shrink-0 items-center bg-surface-2 px-2 text-[11px] font-medium text-muted">
                    {Object.keys(groupedVehicles).length} grup
                  </span>
                  <button
                    type="button"
                    onClick={() => setListSearchOpen(true)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
                    aria-label="Cari armada"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>

            <div
              id="tracking-vehicle-scroll"
              className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [contain:layout_paint]"
            >
              {GROUP_ORDER.filter((g) => groupedVehicles[g]?.length).map((groupKey) => {
                const isCollapsed = collapsedGroups.has(groupKey);
                return (
                  <div key={groupKey}>
                    {/* Group header */}
                    <button
                      onClick={() => toggleGroup(groupKey)}
                    className="sticky top-0 z-10 flex h-9 w-full items-center gap-2.5 border-b border-border bg-surface-1/95 px-4 text-left backdrop-blur-sm transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
                      aria-expanded={!isCollapsed}
                      aria-controls={`group-${groupKey}`}
                    >
                      <ChevronRight
                        className={`h-4 w-4 text-muted shrink-0 transition-transform duration-200 ${!isCollapsed ? "rotate-90" : ""}`}
                      />
                      <span
                        className="h-2 w-2 rounded-full shrink-0 shadow-sm"
                        style={{ background: STATUS_META[groupKey].colorVar }}
                      />
                      <span className="flex-1 text-[13px] font-semibold text-foreground">
                        {STATUS_META[groupKey].label}
                      </span>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted">
                        {groupedVehicles[groupKey].length}
                      </span>
                    </button>

                    {/* Vehicles in group */}
                    {!isCollapsed && (
                      <div id={`group-${groupKey}`}>
                        {groupedVehicles[groupKey].map((v) => {
                          const isSelected = selectedId === v.id;
                          const canonicalStatus = toCanonicalStatus(v.status);
                          return (
                            <button
                              key={v.id}
                              ref={(element) => {
                                if (element) vehicleRowRefs.current.set(v.id, element);
                                else vehicleRowRefs.current.delete(v.id);
                              }}
                              onClick={() => handleSelect(v.id)}
                              onKeyDown={(event) => handleVehicleRowKeyDown(event, v.id)}
                              className={`v2-selectable-row group w-full border-b border-border/50 px-4 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-inset ${
                                isSelected
                                  ? "bg-brand/10"
                                  : "hover:bg-surface-2/50"
                              }`}
                              data-selected={isSelected}
                              aria-pressed={isSelected}
                              aria-label={`${v.plate_number}, ${v.driver_name?.trim() || "tanpa pengemudi"}, ${STATUS_META[canonicalStatus].label}`}
                            >
                              {/* Header row */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                                  <p className={`shrink-0 whitespace-nowrap font-mono text-sm font-bold tabular-nums ${isSelected ? "text-brand" : "text-foreground"}`}>
                                    {v.plate_number}
                                  </p>
                                  <p className={`min-w-0 truncate text-xs ${isSelected ? "text-brand/70" : "text-muted"}`}>
                                    {v.driver_name || "Tanpa driver"}
                                  </p>
                                </div>
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full shadow-sm"
                                  style={{ background: STATUS_META[canonicalStatus].colorVar }}
                                />
                              </div>
                              {/* Stats row */}
                              <div className="mt-1.5 flex items-center gap-3 text-[11px]">
                                <span className="flex items-center gap-1 text-muted">
                                  <Navigation className="h-3 w-3" />
                                  <span className="font-mono tabular-nums font-medium">{v.speed}</span>
                                  <span>km/j</span>
                                </span>
                                <span className="flex items-center gap-1 text-muted">
                                  <Fuel className="h-3 w-3" />
                                  <span className="font-mono tabular-nums font-medium">{v.fuel_level}</span>
                                  <span>%</span>
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {filteredVehicles.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center p-6">
                <EmptyState
                  icon={<Search className="w-10 h-10" />}
                  title="Tidak ada unit"
                  description="Coba ubah filter atau kata kunci pencarian."
                />
              </div>
            )}
          </aside>

          {/* ── RIGHT: Map ──────────────────────────────────────────────────── */}
          <main className="relative min-h-0 overflow-hidden">
            <TrackingMap
              vehicles={filteredVehicles}
              selectedId={selectedId}
              onSelectVehicle={handleSelect}
              visibility={visibility}
              toggleLayer={toggle}
              mapLayer={mapLayer}
              onFitAllReady={handleFitAllReady}
            />
          </main>
        </div>
      ) : (
        /* ── TABLE VIEW ─────────────────────────────────────────────────── */
            <div className="flex-1 overflow-auto bg-surface-2/30 p-2">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} height={56} rounded="lg" />
              ))}
            </div>
          ) : sortedVehicles.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <EmptyState
                icon={<Search className="w-12 h-12" />}
                title="Tidak ada unit ditemukan"
                description="Periksa filter atau kata kunci pencarian Anda."
              />
            </div>
          ) : (
            <div
              id="tracking-operational-table"
              className="min-w-[1000px] overflow-hidden rounded-md border border-border bg-surface-1"
            >
              <TableContainer scrollable className="v2-ledger--compact [&_th]:!h-8 [&_th]:!px-3 [&_th]:!py-0 [&_td]:!px-3 [&_td]:!py-1.5">
                <TableHead>
                  <tr>
                    <TableHeadCell
                      id="th-plate"
                      sortable
                      sorted={sortKey === "plate_number" ? sortDir ?? false : false}
                      onClick={() => handleSort("plate_number")}
                      className="font-semibold"
                    >
                      Plat Nomor
                    </TableHeadCell>
                    <TableHeadCell
                      id="th-driver"
                      sortable
                      sorted={sortKey === "driver_name" ? sortDir ?? false : false}
                      onClick={() => handleSort("driver_name")}
                      className="font-semibold"
                    >
                      Pengemudi
                    </TableHeadCell>
                    <TableHeadCell className="font-semibold">Kendaraan</TableHeadCell>
                    <TableHeadCell
                      className="text-right font-semibold"
                      sortable
                      sorted={sortKey === "speed" ? sortDir ?? false : false}
                      onClick={() => handleSort("speed")}
                    >
                      Kecepatan
                    </TableHeadCell>
                    <TableHeadCell className="text-right font-semibold">BBM</TableHeadCell>
                    <TableHeadCell
                      sortable
                      sorted={sortKey === "status" ? sortDir ?? false : false}
                      onClick={() => handleSort("status")}
                      className="font-semibold"
                    >
                      Status
                    </TableHeadCell>
                    <TableHeadCell
                      sortable
                      sorted={sortKey === "last_update" ? sortDir ?? false : false}
                      onClick={() => handleSort("last_update")}
                      className="font-semibold"
                    >
                      Update Terakhir
                    </TableHeadCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {sortedVehicles.map((v) => {
                    const isSelected = selectedId === v.id;
                    return (
                      <TableRow
                        key={v.id}
                        selectable
                        selected={isSelected}
                        onClick={() => handleSelect(v.id)}
                      >
                        <TableCell>
                          <span className="font-mono text-sm font-bold tabular-nums">
                            {v.plate_number}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="text-xs font-medium">
                            {v.driver_name || "—"}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="text-xs">
                            {v.brand} {v.model}
                          </span>
                        </TableCell>
                        <TableCell numeric>
                          <span className="font-mono text-sm tabular-nums font-semibold">
                            {v.speed} <span className="text-muted font-normal">km/j</span>
                          </span>
                        </TableCell>
                        <TableCell numeric>
                          <div className="flex items-center justify-end gap-1.5">
                            <div className="h-1.5 w-10 overflow-hidden rounded-full bg-surface-3">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${v.fuel_level}%`,
                                  background: v.fuel_level < 25
                                    ? "var(--st-offline)"
                                    : v.fuel_level < 50
                                    ? "var(--st-idle)"
                                    : "var(--st-driving)",
                                }}
                              />
                            </div>
                            <span className="w-9 text-right font-mono text-xs font-medium tabular-nums text-foreground">
                              {v.fuel_level}%
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusPill status={v.status as any} className="!gap-1 !px-2 !py-0.5 !text-xs" />
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs tabular-nums text-muted">
                            {timeAgo(v.last_update)}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </TableContainer>
            </div>
          )}
        </div>
      )}

      {/* ── SPEEDING POPUP ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {speeding && (
          <motion.div
            id="speeding-popup"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 400, damping: 30 }
            }
            className={`fixed bottom-4 z-toast flex max-w-xs items-start gap-3 rounded-lg border border-st-delayed/40 bg-surface-1 px-4 py-3 shadow-elev-2 ${
              viewMode === "map" && selectedId
                ? "right-[376px]"
                : "right-4"
            }`}
            role="alert"
            aria-live="polite"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-st-delayed/10">
              <AlertTriangle className="h-5 w-5 text-st-delayed" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">
                Melebihi batas kecepatan
              </p>
              <p className="mt-0.5 font-mono text-sm tabular-nums font-semibold" style={{ color: "var(--st-delayed)" }}>
                {speeding.plate_number} · {speeding.speed} km/j
              </p>
              <p className="mt-0.5 text-xs text-muted truncate">
                {speeding.address}
              </p>
            </div>
            <button
              onClick={() => setSpeeding(null)}
              className="shrink-0 p-1 rounded text-muted hover:text-foreground hover:bg-surface-2 transition-colors"
              aria-label="Tutup peringatan"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function TrackingPage() {
  return (
    <Suspense fallback={null}>
      <TrackingPageContent />
    </Suspense>
  );
}
