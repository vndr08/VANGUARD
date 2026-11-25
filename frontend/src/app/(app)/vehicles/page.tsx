"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Download,
  Search,
  Truck,
  X,
} from "lucide-react";
import { useAppContext } from "@/components/context/AppContext";
import { StatusPill } from "@/components/ui/Badge";
import {
  TableContainer,
  TableHead,
  TableHeadCell,
  TableBody,
  TableRow,
  TableCell,
  PlateCell,
  StatusCell,
} from "@/components/ui/Table";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { PageCommandBar, PageCommandTitle, PageMetric } from "@/components/ui/PageChrome";
import { downloadCsv } from "@/lib/csv";

/* ─── Types ─────────────────────────────────────────────────────────────────── */

type VehicleStatus = "driving" | "idle" | "stopped" | "offline";

type SortField = "plate_number" | "brand" | "status" | "odometer";
type SortDir = "asc" | "desc" | "none";

type FilterStatus = "all" | VehicleStatus;
type FilterType = "all" | "truck" | "van" | "pickup" | "trailer";

/** Map API Vehicle.status → Badge VehicleStatus */
function toBadgeStatus(s: VehicleStatus): "driving" | "idle" | "stop" | "offline" {
  return s === "stopped" ? "stop" : (s as "driving" | "idle" | "offline");
}
function formatVehicleType(type: FilterType): string {
  const labels: Record<FilterType, string> = {
    all: "Semua tipe",
    truck: "Truk",
    van: "Van",
    pickup: "Pickup",
    trailer: "Trailer",
  };
  return labels[type];
}

/* ─── Fuel Mini Bar ─────────────────────────────────────────────────────────── */

function FuelMiniBar({ level }: { level: number }) {
  const color =
    level > 60 ? "bg-st-driving" :
    level > 25 ? "bg-st-idle" :
    "bg-st-offline";
  return (
    <div className="flex items-center gap-2">
      <div className="w-12 h-1.5 rounded-full bg-surface-3 overflow-hidden">
        <div
          className={`h-full rounded-full ${color} transition-all`}
          style={{ width: `${Math.min(100, Math.max(0, level))}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-muted w-8 text-right">
        {Math.round(level)}%
      </span>
    </div>
  );
}

/* ─── Main Page ─────────────────────────────────────────────────────────────── */

export default function VehiclesPage() {
  const { vehicles: contextVehicles } = useAppContext();
  const vehicles = contextVehicles;

  // UI state
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>("all");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [sortField, setSortField] = useState<SortField>("plate_number");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);


  // ─── KPI counts
  const counts = useMemo(() => ({
    total: vehicles.length,
    aktif: vehicles.filter((v) => v.status === "driving" || v.status === "idle").length,
    maintenance: vehicles.filter((v) => v.status === "stopped").length,
    offline: vehicles.filter((v) => v.status === "offline").length,
  }), [vehicles]);

  // ─── Filtered & sorted rows
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (q && !v.plate_number.toLowerCase().includes(q)
        && !v.brand.toLowerCase().includes(q)
        && !v.model.toLowerCase().includes(q)
        && !(v.driver_name ?? "").toLowerCase().includes(q)) return false;
      if (filterStatus !== "all" && v.status !== filterStatus) return false;
      if (filterType !== "all" && v.vehicle_type !== filterType) return false;
      return true;
    });
  }, [vehicles, search, filterStatus, filterType]);

  const sorted = useMemo(() => {
    const arr = [...rows];
    if (sortDir === "none") return arr;
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortField === "plate_number") cmp = a.plate_number.localeCompare(b.plate_number);
      if (sortField === "brand") cmp = a.brand.localeCompare(b.brand);
      if (sortField === "status") cmp = a.status.localeCompare(b.status);
      if (sortField === "odometer") cmp = a.odometer - b.odometer;
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [rows, sortField, sortDir]);

  // ─── Sort handler
  function handleSort(field: SortField) {
    if (field === sortField) {
      setSortDir((prev) => (prev === "asc" ? "desc" : prev === "desc" ? "none" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  }

  // ─── Export
  function handleExport() {
    downloadCsv(
      "vanguard-kendaraan.csv",
      ["id", "plate_number", "brand", "model", "vehicle_type", "year", "driver_name", "status", "fuel_level", "odometer"],
      sorted.map((vehicle) => [
        vehicle.id,
        vehicle.plate_number,
        vehicle.brand,
        vehicle.model,
        vehicle.vehicle_type,
        vehicle.year,
        vehicle.driver_name,
        vehicle.status,
        vehicle.fuel_level,
        vehicle.odometer,
      ])
    );
  }

  // ─── Reset filters
  function resetFilters() {
    setSearch("");
    setFilterStatus("all");
    setFilterType("all");
  }

  const isFiltered = search !== "" || filterStatus !== "all" || filterType !== "all";

  return (
    <div className="flex h-[calc(100dvh-3.625rem)] max-h-[calc(100dvh-3.625rem)] min-h-0 flex-col overflow-hidden">
      {/* ─── Compact fleet summary ─────────────────────────────────────────── */}
      <PageCommandBar>
        <PageCommandTitle title="Kendaraan" meta={`${counts.total} unit`} />
        <div className="flex shrink-0 items-center divide-x divide-border text-xs">
          <PageMetric label="Total" value={counts.total} />
          <PageMetric label="Aktif" value={counts.aktif} color="var(--st-driving)" />
          <PageMetric label="Berhenti" value={counts.maintenance} color="var(--st-stop)" />
          <PageMetric label="Offline" value={counts.offline} color="var(--st-offline)" />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {searchOpen ? (
            <div className="relative flex w-72 shrink-0 items-center gap-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setSearch("");
                    setSearchOpen(false);
                  }
                }}
                placeholder="Cari kendaraan..."
                className="h-7 min-w-0 flex-1 border border-border bg-surface-1 pl-8 pr-2 text-[11px] text-foreground placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                aria-label="Cari kendaraan"
              />
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSearchOpen(false);
                }}
                className="flex h-7 w-7 shrink-0 items-center justify-center border border-border text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
                aria-label="Tutup pencarian"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex h-7 w-7 shrink-0 items-center justify-center border border-border text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
              aria-label="Cari kendaraan"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          )}
          <label className="flex h-7 shrink-0 items-center gap-1.5 text-[11px] text-muted">
            <span>Status</span>
            <select
              value={filterStatus}
              onChange={(event) => setFilterStatus(event.target.value as FilterStatus)}
              className="h-7 min-w-[142px] border border-border bg-surface-1 px-2 text-[11px] font-medium text-foreground focus-visible:outline-2 focus-visible:outline-brand"
              aria-label="Filter status kendaraan"
            >
              <option value="all">Semua ({counts.total})</option>
              <option value="driving">Berkendara ({vehicles.filter((vehicle) => vehicle.status === "driving").length})</option>
              <option value="idle">Diam ({vehicles.filter((vehicle) => vehicle.status === "idle").length})</option>
              <option value="stopped">Berhenti ({counts.maintenance})</option>
              <option value="offline">Offline ({counts.offline})</option>
            </select>
          </label>
          <select
            value={filterType}
            onChange={(event) => setFilterType(event.target.value as FilterType)}
            className="h-7 shrink-0 border border-border bg-surface-1 px-2 text-[11px] text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            aria-label="Filter tipe kendaraan"
          >
            <option value="all">Semua tipe</option>
            <option value="truck">Truck</option>
            <option value="van">Van</option>
            <option value="pickup">Pickup</option>
            <option value="trailer">Trailer</option>
          </select>
          {isFiltered && (
            <button
              type="button"
              onClick={resetFilters}
              className="flex h-7 shrink-0 items-center gap-1 border border-border px-2 text-[11px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            >
              <X className="h-3 w-3" />
              Reset
            </button>
          )}
          <Button
            variant="secondary"
            size="sm"
            icon={<Download className="h-4 w-4" />}
            onClick={handleExport}
            aria-label="Export data kendaraan"
          >
            Export
          </Button>
        </div>
      </PageCommandBar>

      {/* ─── Table ─────────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {sorted.length === 0 ? (
          <Card padding="none">
            <EmptyState
              icon={<Truck className="w-8 h-8 opacity-40" />}
              title={isFiltered ? "Tidak ada kendaraan" : "Belum ada kendaraan"}
              description={
                isFiltered
                  ? "Tidak ada kendaraan yang cocok dengan filter."
                  : "Belum ada kendaraan dalam sumber data armada."
              }
              action={
                isFiltered ? (
                  <Button variant="secondary" size="sm" onClick={resetFilters}>
                    Reset Filter
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : (
          <TableContainer className="v2-vehicle-table">
            <TableHead>
              <tr>
                <TableHeadCell
                  sortable
                  sorted={sortField === "plate_number" ? sortDir !== "none" ? sortDir : false : false}
                  onClick={() => handleSort("plate_number")}
                  width={140}
                  className="!h-9 !px-3 !py-0"
                >
                  Plat
                </TableHeadCell>
                <TableHeadCell
                  sortable
                  sorted={sortField === "brand" ? sortDir !== "none" ? sortDir : false : false}
                  onClick={() => handleSort("brand")}
                  className="!h-9 !px-3 !py-0"
                >
                  Brand / Model
                </TableHeadCell>
                <TableHeadCell width={84} className="!h-9 !px-3 !py-0">Tipe</TableHeadCell>
                <TableHeadCell width={132} className="!h-9 !px-3 !py-0">Pengemudi</TableHeadCell>
                <TableHeadCell
                  sortable
                  sorted={sortField === "status" ? sortDir !== "none" ? sortDir : false : false}
                  onClick={() => handleSort("status")}
                  width={120}
                  className="!h-9 !px-3 !py-0"
                >
                  Status
                </TableHeadCell>
                <TableHeadCell width={112} className="!h-9 !px-3 !py-0">BBM</TableHeadCell>
                <TableHeadCell
                  sortable
                  sorted={sortField === "odometer" ? sortDir !== "none" ? sortDir : false : false}
                  onClick={() => handleSort("odometer")}
                  className="!h-9 !px-3 !py-0 text-right"
                  width={120}
                >
                  Odometer
                </TableHeadCell>
                <TableHeadCell width={78} className="!h-9 !px-3 !py-0">Tahun</TableHeadCell>
              </tr>
            </TableHead>
            <TableBody>
              {sorted.map((v) => {
                return (
                  <TableRow key={v.id}>
                    <PlateCell className="!px-3 !py-2 whitespace-nowrap">
                      <Link href={`/tracking?focus=${v.id}`} className="font-mono text-xs font-semibold tabular-nums text-foreground hover:text-brand focus-visible:outline-2 focus-visible:outline-brand">
                        {v.plate_number}
                      </Link>
                    </PlateCell>
                    <TableCell className="!px-3 !py-2 whitespace-nowrap">
                      <span className="text-sm font-medium text-foreground">
                        {v.brand}
                      </span>
                      {v.model && (
                        <span className="text-sm text-muted"> · {v.model}</span>
                      )}
                    </TableCell>
                    <TableCell className="!px-3 !py-2 whitespace-nowrap">
                      <span className="text-xs font-medium text-muted">
                        {formatVehicleType(v.vehicle_type as FilterType)}
                      </span>
                    </TableCell>
                    <TableCell className="!px-3 !py-2 whitespace-nowrap">
                      <span className="text-sm text-muted">
                        {v.driver_name || "—"}
                      </span>
                    </TableCell>
                    <StatusCell className="!px-3 !py-2 whitespace-nowrap">
                      <StatusPill
                        status={toBadgeStatus(v.status as VehicleStatus)}
                        showIcon={false}
                        className="!px-2 !py-0.5 !text-xs"
                      />
                    </StatusCell>
                    <TableCell className="!px-3 !py-2">
                      <FuelMiniBar level={v.fuel_level} />
                    </TableCell>
                    <TableCell className="!px-3 !py-2 text-right whitespace-nowrap">
                      <span className="text-xs tabular-nums font-mono text-muted">
                        {Math.round(v.odometer).toLocaleString("id-ID")} km
                      </span>
                    </TableCell>
                    <TableCell className="!px-3 !py-2 whitespace-nowrap">
                      <span className="text-xs tabular-nums font-mono text-muted">
                        {v.year}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </TableContainer>
        )}
      </div>

    </div>
  );
}
