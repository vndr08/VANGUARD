"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Download, MapPin, Plus, Route, Save, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Card";
import { PageCommandBar, PageCommandTitle, PageMetric, PageToolbar } from "@/components/ui/PageChrome";
import { downloadCsv } from "@/lib/csv";
import { createPersistentGeofence } from "@/lib/operations-api";
import { DEFAULT_LAYER_VISIBILITY } from "@/components/map/types";
import type { GeofenceZone, ZoneType } from "@/lib/safety-data";
import {
  createGeozone,
  createRouteTemplate,
  loadGeozones,
  loadRouteTemplates,
  persistGeozone,
  persistRouteTemplate,
  resolveRouteTemplate,
  type RouteTemplate,
} from "@/lib/geozone-store";
import { useAccessControl } from "@/lib/access-control";

type ViewMode = "zones" | "routes";
type DraftPoint = { lat: number; lng: number };
const FIELD_CLASS = "h-9 w-full border border-border bg-surface-1 px-3 text-sm text-foreground placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

const GeofenceMap = dynamic(() => import("@/components/map/MapView").then((module) => {
  return function GeofenceMapInner({ zones, selected, selectedRoute, draftPoint, draftRadius, onMapClick }: {
    zones: GeofenceZone[];
    selected: GeofenceZone | null;
    selectedRoute: { origin: GeofenceZone; destination: GeofenceZone } | null;
    draftPoint: DraftPoint | null;
    draftRadius: number;
    onMapClick?: (point: DraftPoint) => void;
  }) {
    return (
      <module.default
        key={draftPoint ? "geozone-editor" : selectedRoute ? `${selectedRoute.origin.id}-${selectedRoute.destination.id}` : selected?.id ?? "geozone-map"}
        vehicles={[]}
        className="h-full w-full"
        center={draftPoint ? [draftPoint.lng, draftPoint.lat] : selectedRoute ? [(selectedRoute.origin.lng + selectedRoute.destination.lng) / 2, (selectedRoute.origin.lat + selectedRoute.destination.lat) / 2] : selected ? [selected.lng, selected.lat] : [107, -6.5]}
        zoom={draftPoint ? 12 : selectedRoute ? 8 : selected ? 12 : 8}
        pitch={0}
        visibility={{ ...DEFAULT_LAYER_VISIBILITY, geofence: true, cluster: false }}
        geofenceZones={zones}
        onMapClick={onMapClick}
        draftGeofence={draftPoint ? { ...draftPoint, radius: draftRadius, color: "#00AFC1" } : null}
        geofenceRoute={selectedRoute}
      />
    );
  };
}), { ssr: false });

export default function GeofencesPage() {
  const { can } = useAccessControl();
  const canManageGeofences = can("geofence:manage");
  const [zones, setZones] = useState<GeofenceZone[]>([]);
  const [routes, setRoutes] = useState<RouteTemplate[]>([]);
  const [view, setView] = useState<ViewMode>("zones");
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [zoneEditorOpen, setZoneEditorOpen] = useState(false);
  const [routeEditorOpen, setRouteEditorOpen] = useState(false);
  const [draftPoint, setDraftPoint] = useState<DraftPoint | null>(null);
  const [zoneName, setZoneName] = useState("");
  const [zoneType, setZoneType] = useState<ZoneType>("Depot");
  const [zoneRadius, setZoneRadius] = useState(500);
  const [zoneNotes, setZoneNotes] = useState("");
  const [routeName, setRouteName] = useState("");
  const [originZoneId, setOriginZoneId] = useState("");
  const [destinationZoneId, setDestinationZoneId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSavingZone, setIsSavingZone] = useState(false);

  useEffect(() => {
    const nextZones = loadGeozones();
    const nextRoutes = loadRouteTemplates();
    setZones(nextZones);
    setRoutes(nextRoutes);
    setSelectedZoneId(nextZones[0]?.id ?? null);
    setSelectedRouteId(nextRoutes[0]?.id ?? null);
    setOriginZoneId(nextZones[0]?.id ?? "");
    setDestinationZoneId(nextZones[1]?.id ?? "");
  }, []);

  const selectedZone = zones.find((zone) => zone.id === selectedZoneId) ?? null;
  const selectedRoute = routes.find((route) => route.id === selectedRouteId) ?? null;
  const selectedRouteZones = selectedRoute ? resolveRouteTemplate(selectedRoute, zones) : null;
  const activeZones = useMemo(() => zones.filter((zone) => zone.status === "active").length, [zones]);
  const handleMapClick = useCallback((point: DraftPoint) => { setDraftPoint(point); setError(null); }, []);

  function openZoneEditor() {
    if (!canManageGeofences) return;
    setView("zones"); setZoneEditorOpen(true); setRouteEditorOpen(false); setDraftPoint(null); setError(null);
  }

  function openRouteEditor() {
    if (!canManageGeofences) return;
    setView("routes"); setRouteEditorOpen(true); setZoneEditorOpen(false); setError(null);
  }

  async function saveZone(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageGeofences) return;
    if (isSavingZone) return;
    try {
      if (!draftPoint) throw new Error("Klik peta untuk menentukan pusat geozone");
      setIsSavingZone(true);
      const draft = createGeozone({ name: zoneName, type: zoneType, lat: draftPoint.lat, lng: draftPoint.lng, radius: zoneRadius, notes: zoneNotes }, Date.now());
      const operationsGeofenceId = await createPersistentGeofence(draft);
      const zone = operationsGeofenceId ? { ...draft, operationsGeofenceId } : draft;
      persistGeozone(zone);
      setZones((current) => [...current, zone]);
      setSelectedZoneId(zone.id);
      setZoneEditorOpen(false); setDraftPoint(null); setZoneName(""); setZoneNotes(""); setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Geozone tidak dapat disimpan");
    } finally {
      setIsSavingZone(false);
    }
  }

  function saveRoute(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageGeofences) return;
    try {
      const route = createRouteTemplate(routeName, originZoneId, destinationZoneId, zones, Date.now());
      persistRouteTemplate(route);
      setRoutes((current) => [...current, route]);
      setSelectedRouteId(route.id);
      setRouteEditorOpen(false); setRouteName(""); setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Rute tidak dapat disimpan");
    }
  }

  function handleExport() {
    downloadCsv("vanguard-geozone.csv", ["id", "name", "type", "latitude", "longitude", "radius_m", "status", "notes"], zones.map((zone) => [zone.id, zone.name, zone.type, zone.lat, zone.lng, zone.radius, zone.status, zone.notes]));
  }

  return (
    <div className="flex h-[calc(100dvh-3.625rem)] min-h-0 flex-col overflow-hidden">
      <PageCommandBar>
        <PageCommandTitle title="Geofence & Rute" meta="Master lokasi operasional" />
        <div className="flex shrink-0 divide-x divide-border"><PageMetric label="Zona" value={zones.length} /><PageMetric label="Aktif" value={activeZones} /><PageMetric label="Rute" value={routes.length} /></div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} onClick={handleExport}>Export</Button>
          <Button variant="secondary" size="sm" icon={<Route className="h-4 w-4" />} onClick={openRouteEditor} disabled={!canManageGeofences} title={!canManageGeofences ? "Hanya Administrator yang dapat mengelola rute" : undefined}>Rute From - To</Button>
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={openZoneEditor} disabled={!canManageGeofences} title={!canManageGeofences ? "Hanya Administrator yang dapat membuat geozone" : undefined}>Geozone baru</Button>
        </div>
      </PageCommandBar>

      <PageToolbar className="gap-1">
        <button onClick={() => setView("zones")} className={`h-8 px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-brand ${view === "zones" ? "bg-foreground text-surface-1" : "text-muted hover:bg-surface-2"}`}>Daftar geozone</button>
        <button onClick={() => setView("routes")} className={`h-8 px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-brand ${view === "routes" ? "bg-foreground text-surface-1" : "text-muted hover:bg-surface-2"}`}>Rute From - To</button>
        <p className="ml-3 text-xs text-muted">Gambar zona terlebih dahulu, lalu hubungkan geozone asal dan tujuan.</p>
      </PageToolbar>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[380px] shrink-0 flex-col overflow-hidden border-r border-border bg-surface-1">
          <div className="border-b border-border px-4 py-3"><p className="text-xs font-semibold text-foreground">{view === "zones" ? "Geozone tersimpan" : "Template rute"}</p><p className="mt-0.5 text-[11px] text-muted">{view === "zones" ? "Klik baris untuk memusatkan peta." : "Rute ini tersedia saat menambahkan task."}</p></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {view === "zones" ? zones.map((zone) => (
              <button key={zone.id} onClick={() => setSelectedZoneId(zone.id)} className={`flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand ${selectedZoneId === zone.id ? "bg-surface-2" : "hover:bg-surface-2/60"}`}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: zone.color }} />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{zone.name}</span><span className="text-xs text-muted">{zone.type} · radius {zone.radius} m</span></span>
                <span className="font-mono text-[10px] uppercase text-muted">{zone.operationsGeofenceId ? "tersinkron" : zone.status === "active" ? "aktif" : "nonaktif"}</span>
              </button>
            )) : routes.map((route) => {
              const endpoints = resolveRouteTemplate(route, zones);
              return <button key={route.id} onClick={() => { setSelectedRouteId(route.id); if (endpoints) setSelectedZoneId(endpoints.origin.id); }} className={`w-full border-b border-border px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand ${selectedRouteId === route.id ? "bg-surface-2" : "hover:bg-surface-2/60"}`}><span className="block truncate text-sm font-semibold text-foreground">{route.name}</span><span className="mt-1 flex items-center gap-2 text-xs text-muted"><span className="truncate">{endpoints?.origin.name ?? "Zona tidak ditemukan"}</span><Route className="h-3.5 w-3.5 shrink-0 text-brand" /><span className="truncate">{endpoints?.destination.name ?? "Zona tidak ditemukan"}</span></span></button>;
            })}
          </div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-bg">
          <GeofenceMap zones={zones} selected={selectedZone} selectedRoute={view === "routes" ? selectedRouteZones : null} draftPoint={draftPoint} draftRadius={zoneRadius} onMapClick={zoneEditorOpen ? handleMapClick : undefined} />
          {!zoneEditorOpen && !routeEditorOpen && selectedZone && (
            <div className="absolute right-3 top-3 z-dock w-72 border border-border bg-surface-1 p-4 shadow-elev-2">
              <div className="flex items-start gap-3"><MapPin className="mt-0.5 h-4 w-4 text-brand" /><div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{selectedZone.name}</p><p className="mt-1 font-mono text-[11px] text-muted">{selectedZone.lat.toFixed(6)}, {selectedZone.lng.toFixed(6)}</p></div></div>
              <p className="mt-3 border-t border-border pt-3 text-xs text-muted">{selectedZone.operationsGeofenceId ? "Siap untuk otomatisasi tugas" : "Belum tersinkron ke backend operasi"}</p>
              {selectedRouteZones && view === "routes" && <p className="mt-3 border-t border-border pt-3 text-xs text-muted">Tujuan: <span className="font-medium text-foreground">{selectedRouteZones.destination.name}</span></p>}
            </div>
          )}

          {zoneEditorOpen && (
            <form onSubmit={saveZone} className="absolute right-3 top-3 z-dock w-[340px] border border-border bg-surface-1 p-4 shadow-elev-2">
              <EditorHeader title="Geozone baru" onClose={() => { setZoneEditorOpen(false); setDraftPoint(null); setError(null); }} />
              <p className="mt-2 border-l-2 border-brand pl-2 text-xs text-muted">Klik peta untuk menentukan pusat zona. Lingkaran mengikuti radius.</p>
              <div className="mt-4 space-y-3">
                <Field label="Nama geozone"><input value={zoneName} onChange={(event) => setZoneName(event.target.value)} className={FIELD_CLASS} placeholder="Contoh: DC Bekasi" /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Tipe"><select value={zoneType} onChange={(event) => setZoneType(event.target.value as ZoneType)} className={FIELD_CLASS}><option>Depot</option><option>Customer</option><option>Port</option><option>Checkpoint</option></select></Field>
                  <Field label="Radius (meter)"><input type="number" min={50} max={5000} value={zoneRadius} onChange={(event) => setZoneRadius(Number(event.target.value))} className={FIELD_CLASS} /></Field>
                </div>
                <Field label="Catatan"><input value={zoneNotes} onChange={(event) => setZoneNotes(event.target.value)} className={FIELD_CLASS} placeholder="Opsional" /></Field>
                <div className="border-y border-border py-2 font-mono text-[11px] text-muted">{draftPoint ? `${draftPoint.lat.toFixed(6)}, ${draftPoint.lng.toFixed(6)}` : "Titik belum dipilih"}</div>
                {error && <p role="alert" className="text-xs text-critical">{error}</p>}
                <Button type="submit" className="w-full" loading={isSavingZone} icon={<Save className="h-4 w-4" />}>Simpan geozone</Button>
              </div>
            </form>
          )}

          {routeEditorOpen && (
            <form onSubmit={saveRoute} className="absolute right-3 top-3 z-dock w-[340px] border border-border bg-surface-1 p-4 shadow-elev-2">
              <EditorHeader title="Rute From - To" onClose={() => { setRouteEditorOpen(false); setError(null); }} />
              <p className="mt-2 text-xs text-muted">Pilih dua geozone yang sudah dibuat. Rute ini akan menjadi pilihan saat Add Task.</p>
              <div className="mt-4 space-y-3">
                <Field label="Nama rute"><input value={routeName} onChange={(event) => setRouteName(event.target.value)} className={FIELD_CLASS} placeholder="Otomatis dari asal dan tujuan" /></Field>
                <Field label="From"><select value={originZoneId} onChange={(event) => setOriginZoneId(event.target.value)} className={FIELD_CLASS}>{zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></Field>
                <Field label="To"><select value={destinationZoneId} onChange={(event) => setDestinationZoneId(event.target.value)} className={FIELD_CLASS}>{zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}</select></Field>
                {error && <p role="alert" className="text-xs text-critical">{error}</p>}
                <Button type="submit" className="w-full" icon={<Save className="h-4 w-4" />}>Simpan rute</Button>
              </div>
            </form>
          )}

          {zones.length === 0 && <div className="absolute inset-0 flex items-center justify-center"><EmptyState icon={<MapPin className="h-8 w-8" />} title="Belum ada geozone" description="Buat geozone pertama dari titik di peta." /></div>}
        </main>
      </div>
    </div>
  );
}

function EditorHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return <div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-foreground">{title}</h2><button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand" aria-label="Tutup"><X className="h-4 w-4" /></button></div>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-medium text-muted"><span className="mb-1.5 block">{label}</span>{children}</label>;
}
