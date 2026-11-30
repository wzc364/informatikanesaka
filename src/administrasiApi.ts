import { collection, Firestore, getDocs, writeBatch } from 'firebase/firestore';
import {
  AbsensiRecord,
  AgendaHarianItem,
  JadwalPelajaranItem,
  NilaiAsesmenHarianItem,
  NilaiRaporEntry,
  NilaiSumatifItem,
  TujuanPembelajaranItem,
} from './administrasiTypes';

export type AdministrasiEntityKey =
  | 'jadwal'
  | 'tp'
  | 'agenda'
  | 'absensi'
  | 'sumatif'
  | 'asesmen_harian'
  | 'rapor';

export interface AdministrasiMysqlBundle {
  jadwal: JadwalPelajaranItem[];
  tp: TujuanPembelajaranItem[];
  agenda: AgendaHarianItem[];
  absensi: AbsensiRecord[];
  sumatif: NilaiSumatifItem[];
  asesmenHarian: NilaiAsesmenHarianItem[];
  rapor: NilaiRaporEntry[];
}

export const EMPTY_ADMINISTRASI_BUNDLE: AdministrasiMysqlBundle = {
  jadwal: [],
  tp: [],
  agenda: [],
  absensi: [],
  sumatif: [],
  asesmenHarian: [],
  rapor: [],
};

export interface AdministrasiCounts {
  jadwal: number;
  tp: number;
  agenda: number;
  absensi: number;
  sumatif: number;
  asesmenHarian: number;
  rapor: number;
}

export interface AdministrasiDbStatus {
  loading: boolean;
  configured: boolean;
  connected: boolean;
  mode?: string;
  database?: string;
  error?: string;
  counts?: AdministrasiCounts;
}

export interface FirestoreAdministrasiCountSummary {
  total: number;
  byCollection: {
    jadwal_pelajaran: number;
    tujuan_pembelajaran: number;
    agenda_harian: number;
    absensi_siswa: number;
    nilai_sumatif: number;
    nilai_asesmen_harian: number;
    nilai_rapor: number;
  };
}

export const ADMINISTRASI_FIRESTORE_COLLECTIONS = [
  'jadwal_pelajaran',
  'tujuan_pembelajaran',
  'agenda_harian',
  'absensi_siswa',
  'nilai_sumatif',
  'nilai_asesmen_harian',
  'nilai_rapor',
] as const;

export class AdministrasiAuthError extends Error {
  code = 'ADMIN_UNAUTHORIZED';
  constructor(message = 'Sesi admin MySQL belum terverifikasi.') {
    super(message);
    this.name = 'AdministrasiAuthError';
  }
}

export async function administrasiApiFetch<T = any>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(path, {
    ...options,
    headers,
    cache: 'no-store',
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }
  if (res.status === 401 || data?.code === 'ADMIN_UNAUTHORIZED') {
    throw new AdministrasiAuthError(data?.error || 'Sesi admin MySQL belum terverifikasi.');
  }
  if (!res.ok) {
    throw new Error(data?.error || `Gagal mengakses API Administrasi (${res.status})`);
  }
  return data as T;
}

export async function fetchAdministrasiHealth(): Promise<AdministrasiDbStatus> {
  try {
    const res = await fetch('/api/administrasi/health', { cache: 'no-store' });
    const data = await res.json();
    return {
      loading: false,
      configured: Boolean(data?.configured),
      connected: Boolean(data?.connected),
      mode: data?.mode,
      database: data?.database,
      error: data?.error,
      counts: data?.counts,
    };
  } catch (err: any) {
    return {
      loading: false,
      configured: false,
      connected: false,
      error: err?.message || 'Gagal mengecek koneksi database Administrasi Pembelajaran.',
    };
  }
}

export async function fetchAdministrasiAll(): Promise<
  AdministrasiMysqlBundle & { configured: boolean; error?: string }
> {
  const data = await administrasiApiFetch<any>('/api/administrasi', { method: 'GET' });
  return {
    configured: Boolean(data?.configured),
    jadwal: Array.isArray(data?.jadwal) ? data.jadwal : [],
    tp: Array.isArray(data?.tp) ? data.tp : [],
    agenda: Array.isArray(data?.agenda) ? data.agenda : [],
    absensi: Array.isArray(data?.absensi) ? data.absensi : [],
    sumatif: Array.isArray(data?.sumatif) ? data.sumatif : [],
    asesmenHarian: Array.isArray(data?.asesmenHarian) ? data.asesmenHarian : [],
    rapor: Array.isArray(data?.rapor) ? data.rapor : [],
    error: data?.error,
  };
}

export async function administrasiUpsert<T = any>(
  token: string,
  entity: AdministrasiEntityKey,
  item: Record<string, any>,
  id?: string
): Promise<{ ok: boolean; id: string; item: T }> {
  return administrasiApiFetch(
    '/api/administrasi/upsert',
    {
      method: 'POST',
      body: JSON.stringify({ entity, id: id || item.id, item }),
    },
    token
  );
}

export async function administrasiBatch(
  token: string,
  operations: Array<{
    action: 'upsert' | 'delete';
    entity: AdministrasiEntityKey;
    id?: string;
    item?: Record<string, any>;
  }>
): Promise<{ ok: boolean; results: any[] }> {
  return administrasiApiFetch(
    '/api/administrasi/batch',
    {
      method: 'POST',
      body: JSON.stringify({ operations }),
    },
    token
  );
}

export async function administrasiDelete(
  token: string,
  entity: AdministrasiEntityKey,
  id: string
): Promise<{ ok: boolean; id: string }> {
  return administrasiApiFetch(
    '/api/administrasi/delete',
    {
      method: 'POST',
      body: JSON.stringify({ entity, id }),
    },
    token
  );
}

export interface SyncSumatifScoreParams {
  tahunPelajaran: string;
  semester: string;
  kelas: string;
  tpId: string;
  tpKode?: string;
  targetKind?: 'sumatif' | 'praktikum';
  soalSetTitle?: string;
  overwriteMode?: 'highest' | 'latest' | 'fill_empty';
  entries: Array<{ studentId: string; studentNis?: string; score: number }>;
}

export async function syncSumatifScoreToMysql(
  params: SyncSumatifScoreParams,
  token?: string | null
): Promise<{
  ok: boolean;
  id: string;
  targetKind: 'sumatif' | 'praktikum';
  updatedCount: number;
  item: NilaiSumatifItem;
}> {
  return administrasiApiFetch(
    '/api/administrasi/sync-sumatif-score',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    token || undefined
  );
}

export interface SyncAsesmenHarianScoreParams {
  tahunPelajaran: string;
  semester: string;
  kelas: string;
  agendaId: string;
  tanggal?: string;
  materi?: string;
  tpId?: string;
  tpKode?: string;
  overwriteMode?: 'highest' | 'latest' | 'fill_empty';
  entries: Array<{ studentId: string; studentNis?: string; score: number }>;
}

export async function syncAsesmenHarianScoreToMysql(
  params: SyncAsesmenHarianScoreParams,
  token?: string | null
): Promise<{
  ok: boolean;
  id: string;
  agendaId: string;
  updatedCount: number;
  skippedAbsentCount?: number;
  item: NilaiAsesmenHarianItem;
}> {
  return administrasiApiFetch(
    '/api/administrasi/sync-asesmen-harian-score',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    token || undefined
  );
}

export async function countFirestoreAdministrasiDocs(
  db: Firestore
): Promise<FirestoreAdministrasiCountSummary> {
  const [sJadwal, sTp, sAgenda, sAbsensi, sSumatif, sAh, sRapor] = await Promise.all([
    getDocs(collection(db, 'jadwal_pelajaran')),
    getDocs(collection(db, 'tujuan_pembelajaran')),
    getDocs(collection(db, 'agenda_harian')),
    getDocs(collection(db, 'absensi_siswa')),
    getDocs(collection(db, 'nilai_sumatif')),
    getDocs(collection(db, 'nilai_asesmen_harian')),
    getDocs(collection(db, 'nilai_rapor')),
  ]);
  const byCollection = {
    jadwal_pelajaran: sJadwal.size,
    tujuan_pembelajaran: sTp.size,
    agenda_harian: sAgenda.size,
    absensi_siswa: sAbsensi.size,
    nilai_sumatif: sSumatif.size,
    nilai_asesmen_harian: sAh.size,
    nilai_rapor: sRapor.size,
  };
  const total =
    byCollection.jadwal_pelajaran +
    byCollection.tujuan_pembelajaran +
    byCollection.agenda_harian +
    byCollection.absensi_siswa +
    byCollection.nilai_sumatif +
    byCollection.nilai_asesmen_harian +
    byCollection.nilai_rapor;
  return { total, byCollection };
}

async function deleteSnapDocsInBatches(db: Firestore, docs: any[]): Promise<number> {
  if (docs.length === 0) return 0;
  let batch = writeBatch(db);
  let ops = 0;
  for (const d of docs) {
    batch.delete(d.ref);
    ops++;
    if (ops === 400) {
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
    }
  }
  if (ops > 0) {
    await batch.commit();
  }
  return docs.length;
}

export async function migrateAllFirestoreAdministrasiToMysql(
  db: Firestore,
  token: string,
  onProgress?: (msg: string) => void
): Promise<{
  migratedTotal: number;
  deletedTotal: number;
  byEntity: AdministrasiCounts;
}> {
  onProgress?.('Membaca semua data Administrasi Pembelajaran dari Firestore...');
  const [sJadwal, sTp, sAgenda, sAbsensi, sSumatif, sAh, sRapor] = await Promise.all([
    getDocs(collection(db, 'jadwal_pelajaran')),
    getDocs(collection(db, 'tujuan_pembelajaran')),
    getDocs(collection(db, 'agenda_harian')),
    getDocs(collection(db, 'absensi_siswa')),
    getDocs(collection(db, 'nilai_sumatif')),
    getDocs(collection(db, 'nilai_asesmen_harian')),
    getDocs(collection(db, 'nilai_rapor')),
  ]);

  const toList = (snap: any) =>
    snap.docs.map((d: any) => ({ ...(d.data() || {}), id: d.id }));

  const bundle: AdministrasiMysqlBundle = {
    jadwal: toList(sJadwal),
    tp: toList(sTp),
    agenda: toList(sAgenda),
    absensi: toList(sAbsensi),
    sumatif: toList(sSumatif),
    asesmenHarian: toList(sAh),
    rapor: toList(sRapor),
  };

  const migratedTotal =
    bundle.jadwal.length +
    bundle.tp.length +
    bundle.agenda.length +
    bundle.absensi.length +
    bundle.sumatif.length +
    bundle.asesmenHarian.length +
    bundle.rapor.length;

  if (migratedTotal > 0) {
    // Send in safe chunks so large JSON payloads never hit request body limits
    const CHUNK_SIZE = 100;
    const keys: Array<keyof AdministrasiMysqlBundle> = [
      'jadwal',
      'tp',
      'agenda',
      'absensi',
      'sumatif',
      'asesmenHarian',
      'rapor',
    ];
    for (const key of keys) {
      const items = bundle[key];
      if (!items || items.length === 0) continue;
      onProgress?.(`Menyalin data ${key} (${items.length} baris) ke MySQL...`);
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        await administrasiApiFetch(
          '/api/administrasi/bulk',
          {
            method: 'POST',
            body: JSON.stringify({ [key]: chunk }),
          },
          token
        );
      }
    }

    // Verify all IDs exist in MySQL before deleting anything from Firestore
    onProgress?.('Memverifikasi seluruh data berhasil masuk ke MySQL nesj8697_digilab...');
    const verify = await fetchAdministrasiAll();
    const checks: Array<[string, any[], any[]]> = [
      ['Jadwal Pelajaran', bundle.jadwal, verify.jadwal],
      ['Tujuan Pembelajaran', bundle.tp, verify.tp],
      ['Agenda Harian', bundle.agenda, verify.agenda],
      ['Absensi Siswa', bundle.absensi, verify.absensi],
      ['Nilai Sumatif', bundle.sumatif, verify.sumatif],
      ['Asesmen Harian', bundle.asesmenHarian, verify.asesmenHarian],
      ['Nilai Rapor', bundle.rapor, verify.rapor],
    ];
    for (const [label, src, dst] of checks) {
      const idSet = new Set(dst.map((x: any) => String(x.id)));
      const missing = src.filter((x: any) => !idSet.has(String(x.id))).length;
      if (missing > 0) {
        throw new Error(
          `${missing} data ${label} belum terverifikasi di MySQL. Data Firestore dipertahankan demi keamanan.`
        );
      }
    }
  }

  onProgress?.('Menghapus data lama Kelola Administrasi Pembelajaran dari Firestore...');
  const allDocs = [
    ...sJadwal.docs,
    ...sTp.docs,
    ...sAgenda.docs,
    ...sAbsensi.docs,
    ...sSumatif.docs,
    ...sAh.docs,
    ...sRapor.docs,
  ];
  const deletedTotal = await deleteSnapDocsInBatches(db, allDocs);

  return {
    migratedTotal,
    deletedTotal,
    byEntity: {
      jadwal: bundle.jadwal.length,
      tp: bundle.tp.length,
      agenda: bundle.agenda.length,
      absensi: bundle.absensi.length,
      sumatif: bundle.sumatif.length,
      asesmenHarian: bundle.asesmenHarian.length,
      rapor: bundle.rapor.length,
    },
  };
}

export async function deleteAllFirestoreAdministrasiDocs(db: Firestore): Promise<number> {
  const snaps = await Promise.all(
    ADMINISTRASI_FIRESTORE_COLLECTIONS.map((col) => getDocs(collection(db, col)))
  );
  const allDocs = snaps.flatMap((s) => s.docs);
  return deleteSnapDocsInBatches(db, allDocs);
}
