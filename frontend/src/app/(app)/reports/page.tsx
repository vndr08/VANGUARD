"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  BarChart2,
  Calendar,
  Clock,
  Droplet,
  FileText,
  Gauge,
  Globe,
  Heart,
  MapPin,
  Route,
  Search,
  Shield,
  X,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { PageCommandBar, PageCommandTitle, PageToolbar } from "@/components/ui/PageChrome";
import { OPERATIONS_DATASET } from "@/lib/operations-data";
import { selectOperationsPulse } from "@/lib/operations-selectors";

type ReportCategory = "operasional" | "perjalanan" | "bahan_bakar" | "driver" | "keamanan" | "geofence";

interface ReportDefinition {
  id: string;
  name: string;
  description: string;
  category: ReportCategory;
  icon: React.ReactNode;
  available: boolean;
}

const REPORTS: ReportDefinition[] = [
  { id: "ringkasan-armada", name: "Ringkasan Operasional", description: "Status tugas aktif, terlambat, selesai, dan perjalanan berjalan.", category: "operasional", icon: <Activity />, available: true },
  { id: "utilisasi-kendaraan", name: "Utilisasi Kendaraan", description: "Perbandingan utilisasi antarunit dan tren harian.", category: "operasional", icon: <BarChart2 />, available: false },
  { id: "aktivitas-harian", name: "Aktivitas Harian", description: "Rekap aktivitas kendaraan per hari kerja.", category: "operasional", icon: <Calendar />, available: false },
  { id: "riwayat-perjalanan", name: "Riwayat Perjalanan", description: "Jarak, durasi, serta waktu mulai dan selesai perjalanan.", category: "perjalanan", icon: <Route />, available: true },
  { id: "jarak-tempuh", name: "Jarak Tempuh", description: "Total jarak tempuh per kendaraan dan periode.", category: "perjalanan", icon: <Zap />, available: true },
  { id: "rekap-rute", name: "Rekap Rute", description: "Perbandingan rute rencana dan aktual.", category: "perjalanan", icon: <Globe />, available: true },
  { id: "pelanggaran-kecepatan", name: "Pelanggaran Kecepatan", description: "Kejadian kecepatan berlebih beserta lokasi dan waktu.", category: "perjalanan", icon: <Gauge />, available: false },
  { id: "konsumsi-bbm", name: "Konsumsi BBM", description: "Volume bahan bakar dan tren konsumsi operasional.", category: "bahan_bakar", icon: <Droplet />, available: false },
  { id: "efisiensi-bbm", name: "Efisiensi BBM", description: "Efisiensi jarak per liter antarunit.", category: "bahan_bakar", icon: <Activity />, available: false },
  { id: "kinerja-driver", name: "Kinerja Pengemudi", description: "Ringkasan perjalanan, jam kerja, dan kejadian keselamatan.", category: "driver", icon: <Heart />, available: false },
  { id: "skor-mengemudi", name: "Skor Mengemudi", description: "Pengereman keras, kecepatan, dan pola berkendara.", category: "driver", icon: <Gauge />, available: false },
  { id: "jam-kerja", name: "Jam Kerja", description: "Waktu kerja dan istirahat pengemudi.", category: "driver", icon: <Clock />, available: false },
  { id: "log-kejadian", name: "Log Kejadian", description: "Kejadian keselamatan dan pelanggaran operasional.", category: "keamanan", icon: <Shield />, available: false },
  { id: "insiden-kecelakaan", name: "Insiden dan Kecelakaan", description: "Rekam insiden serta bukti pendukung yang tersedia.", category: "keamanan", icon: <FileText />, available: false },
  { id: "masuk-keluar-zona", name: "Masuk dan Keluar Zona", description: "Kejadian geofence per lokasi operasional.", category: "geofence", icon: <MapPin />, available: true },
];

const CATEGORIES: ReportCategory[] = ["operasional", "perjalanan", "bahan_bakar", "driver", "keamanan", "geofence"];
const CATEGORY_LABELS: Record<ReportCategory, string> = {
  operasional: "Operasional",
  perjalanan: "Perjalanan",
  bahan_bakar: "Bahan Bakar",
  driver: "Pengemudi",
  keamanan: "Keamanan",
  geofence: "Geofence",
};

export default function ReportsPage() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<ReportCategory | "all">("all");
  const pulse = useMemo(
    () => selectOperationsPulse(OPERATIONS_DATASET, OPERATIONS_DATASET.referenceTimeMs),
    []
  );
  const totalDistanceKm = useMemo(
    () => OPERATIONS_DATASET.trips.reduce((sum, trip) => sum + trip.traveledKm, 0),
    []
  );

  const filteredReports = useMemo(() => {
    const query = search.trim().toLowerCase();
    return REPORTS.filter((report) => {
      const matchesQuery = !query
        || report.name.toLowerCase().includes(query)
        || report.description.toLowerCase().includes(query);
      return matchesQuery && (category === "all" || report.category === category);
    });
  }, [category, search]);

  function resetFilters() {
    setSearch("");
    setCategory("all");
  }

  return (
    <div className="flex h-[calc(100dvh-3.625rem)] max-h-[calc(100dvh-3.625rem)] min-h-0 flex-col overflow-hidden bg-bg">
      <PageCommandBar className="justify-between">
        <PageCommandTitle title="Pusat Laporan" meta="Katalog definisi laporan operasional" />
        <p className="shrink-0 text-xs text-muted"><span className="font-mono font-semibold tabular-nums text-foreground">{REPORTS.length}</span> jenis</p>
      </PageCommandBar>

      <PageToolbar className="h-auto min-h-10 flex-wrap py-1.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari jenis laporan..."
              className="w-full rounded-lg border border-border bg-surface-2 py-1.5 pl-9 pr-3 text-sm text-foreground placeholder:text-faint focus-visible:outline-2 focus-visible:outline-brand"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => setCategory("all")}
              className={`rounded-md border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand ${category === "all" ? "border-brand bg-brand text-signal-ink" : "border-border bg-surface-2 text-muted hover:bg-surface-3"}`}
            >
              Semua
            </button>
            {CATEGORIES.map((item) => (
              <button
                key={item}
                onClick={() => setCategory(item)}
                className={`rounded-md border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand ${category === item ? "border-brand bg-brand text-signal-ink" : "border-border bg-surface-2 text-muted hover:bg-surface-3"}`}
              >
                {CATEGORY_LABELS[item]}
              </button>
            ))}
          </div>
          {(search || category !== "all") && (
            <Button variant="ghost" size="sm" icon={<X className="h-4 w-4" />} onClick={resetFilters}>Reset</Button>
          )}
      </PageToolbar>

      <main className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <section className="mb-4 grid divide-y divide-border border-y border-border sm:grid-cols-5 sm:divide-x sm:divide-y-0" aria-label="Ringkasan operasi saat ini">
          {[
            ["Tugas aktif", pulse.activeTaskCount],
            ["Terlambat", pulse.lateTaskCount],
            ["Selesai", pulse.completedTodayCount],
            ["Perjalanan berjalan", pulse.runningTripCount],
            ["Jarak tercatat", `${totalDistanceKm.toFixed(1)} km`],
          ].map(([label, value]) => (
            <div key={String(label)} className="px-3 py-2.5">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">{value}</p>
            </div>
          ))}
        </section>
        {filteredReports.length === 0 ? (
          <Card padding="md">
            <EmptyState
              icon={<FileText className="h-8 w-8 opacity-40" />}
              title="Laporan tidak ditemukan"
              description="Tidak ada definisi laporan yang cocok dengan filter."
              action={<Button variant="secondary" size="sm" onClick={resetFilters}>Reset filter</Button>}
            />
          </Card>
        ) : (
          <div className="divide-y divide-border border-y border-border">
            {filteredReports.map((report) => (
              <article key={report.id} className="grid gap-3 py-4 sm:grid-cols-[36px_minmax(0,1fr)_140px] sm:items-center">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-2 text-muted [&_svg]:h-4 [&_svg]:w-4">
                  {report.icon}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-foreground">{report.name}</h2>
                  <p className="mt-0.5 text-sm text-muted">{report.description}</p>
                </div>
                <Badge variant={report.available ? "success" : "default"} className="w-fit sm:justify-self-end">
                  {report.available ? "Tersedia" : "Belum tersedia"}
                </Badge>
              </article>
            ))}
          </div>
        )}
        <p className="mt-4 max-w-2xl text-sm text-muted">Ringkasan di atas dihitung dari data operasi canonical. Kategori yang belum tersedia tidak menjalankan ekspor atau tindakan simulasi.</p>
      </main>
    </div>
  );
}
