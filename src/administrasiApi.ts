import {
  collection,
  doc,
  Firestore,
  getDoc,
  getDocs,
  query,
  runTransaction,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AbsensiRecord,
  AgendaHarianItem,
  getTodayIsoDate,
  JadwalPelajaranItem,
  NilaiAsesmenHarianItem,
  NilaiRaporEntry,
  NilaiSumatifItem,
  SemesterType,
  slugifyTermPart,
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

export interface SyncScoreEntry {
  studentId: string;
  studentNis?: string;
  studentName?: string;
  score: number;
  completedAt?: string;
  forceActiveSubmit?: boolean;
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
  entries: SyncScoreEntry[];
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

export async function syncSumatifScoreToFirestore(
  firestoreDb: Firestore,
  params: SyncSumatifScoreParams
): Promise<{
  ok: boolean;
  id: string;
  targetKind: 'sumatif' | 'praktikum';
  updatedCount: number;
  item: NilaiSumatifItem;
}> {
  const ta = String(params.tahunPelajaran || '').trim();
  const sem = (params.semester === 'Genap' ? 'Genap' : 'Ganjil') as SemesterType;
  const kelas = String(params.kelas || '').trim();
  const tpId = String(params.tpId || '').trim();
  const fallbackTpKode = String(params.tpKode || '').trim();
  const overwriteMode =
    params.overwriteMode === 'latest' || params.overwriteMode === 'fill_empty'
      ? params.overwriteMode
      : 'highest';
  const validEntries = (params.entries || [])
    .map((e) => ({
      studentId: String(e?.studentId || '').trim(),
      score: Math.round(Math.max(0, Math.min(100, Number(e?.score)))),
      completedAt: String(e?.completedAt || '').trim(),
      forceActiveSubmit: Boolean(e?.forceActiveSubmit),
    }))
    .filter((e) => e.studentId !== '' && Number.isFinite(e.score));

  if (!kelas || (!tpId && !fallbackTpKode) || validEntries.length === 0) {
    throw new Error('Parameter kelas, TP, dan nilai siswa wajib diisi.');
  }

  let tpRow: (TujuanPembelajaranItem & { id: string }) | null = null;
  if (tpId) {
    const tpSnap = await getDoc(doc(firestoreDb, 'tujuan_pembelajaran', tpId));
    if (tpSnap.exists()) {
      tpRow = { id: tpSnap.id, ...(tpSnap.data() as any) };
    }
  }
  if (!tpRow && fallbackTpKode) {
    const qTp = query(
      collection(firestoreDb, 'tujuan_pembelajaran'),
      where('kodeTp', '==', fallbackTpKode)
    );
    const tpQuerySnap = await getDocs(qTp);
    const matched = tpQuerySnap.docs.find((d) => {
      const data = d.data() as any;
      return !ta || !data?.tahunPelajaran || data.tahunPelajaran === ta;
    });
    if (matched) {
      tpRow = { id: matched.id, ...(matched.data() as any) };
    }
  }

  const canonicalTpId = String(tpRow?.id || tpId).trim();
  const resolvedTpKode = String(tpRow?.kodeTp || fallbackTpKode || '').trim();
  const tpIsSumatif = Boolean(tpRow?.isSumatif);
  const tpIsPraktikum = Boolean(tpRow?.isPraktikum);

  let effectiveKind: 'sumatif' | 'praktikum' | undefined = params.targetKind;
  if (tpIsSumatif && !tpIsPraktikum) {
    effectiveKind = 'sumatif';
  } else if (tpIsPraktikum && !tpIsSumatif) {
    effectiveKind = 'praktikum';
  } else if (tpIsSumatif && tpIsPraktikum) {
    if (effectiveKind !== 'sumatif' && effectiveKind !== 'praktikum') {
      throw new Error(
        'TP memiliki penilaian Sumatif & Praktikum. Pilih terlebih dahulu tujuan Sumatif atau Praktikum pada paket soal.'
      );
    }
  } else if (!effectiveKind) {
    effectiveKind = 'sumatif';
  }

  const desiredJenis: NilaiSumatifItem['jenis'] =
    effectiveKind === 'praktikum' ? 'Praktik' : 'Sumatif Lingkup Materi';
  const autoPrefix = effectiveKind === 'praktikum' ? 'auto_praktik__' : 'auto_sumatif__';
  const autoId = `${autoPrefix}${slugifyTermPart(ta)}__${sem}__${slugifyTermPart(kelas)}__${slugifyTermPart(canonicalTpId || resolvedTpKode)}`;

  const qSum = query(
    collection(firestoreDb, 'nilai_sumatif'),
    where('tahunPelajaran', '==', ta),
    where('semester', '==', sem)
  );
  const sumSnap = await getDocs(qSum);
  const matchingDocs = sumSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as any) } as NilaiSumatifItem))
    .filter((item) => {
      if ((item.kelas || '').trim().toLowerCase() !== kelas.toLowerCase()) return false;
      if (
        item.jenis === 'Sumatif Tengah Semester' ||
        item.jenis === 'Sumatif Akhir Semester'
      ) {
        return false;
      }
      const matchesKind =
        effectiveKind === 'praktikum' ? item.jenis === 'Praktik' : item.jenis !== 'Praktik';
      if (!matchesKind) return false;
      const itemTpId = String(item.tpId || '').trim();
      const itemTpKode = String(item.tpKode || '').trim().toUpperCase();
      return (
        (itemTpId !== '' && (itemTpId === canonicalTpId || itemTpId === tpId)) ||
        (resolvedTpKode !== '' && itemTpKode === resolvedTpKode.toUpperCase())
      );
    });

  const preferredExisting =
    matchingDocs.find((d) => d.id === autoId) || matchingDocs[0] || null;
  const targetId = preferredExisting?.id || autoId;
  const targetRef = doc(firestoreDb, 'nilai_sumatif', targetId);

  let updatedCount = 0;
  let savedItem: NilaiSumatifItem | null = null;
  const nowIso = new Date().toISOString();

  await runTransaction(firestoreDb, async (tx) => {
    const snap = await tx.get(targetRef);
    const existing = snap.exists() ? ({ id: snap.id, ...(snap.data() as any) } as NilaiSumatifItem) : null;
    const mergedScores: Record<string, number> = {
      ...(existing?.scores && typeof existing.scores === 'object' ? existing.scores : {}),
    };
    const mergedNotes: Record<string, string> = {
      ...(existing?.notes && typeof existing.notes === 'object' ? existing.notes : {}),
    };
    let txUpdated = 0;
    for (const entry of validEntries) {
      const clearedKey = `__cleared_${entry.studentId}`;
      const clearedAt = String(mergedNotes[clearedKey] || '').trim();
      if (
        !entry.forceActiveSubmit &&
        clearedAt &&
        (!entry.completedAt || entry.completedAt <= clearedAt)
      ) {
        continue;
      }
      const prevRaw = mergedScores[entry.studentId];
      const hasPrev = prevRaw !== undefined && prevRaw !== null && String(prevRaw) !== '';
      const prevNum = hasPrev ? Number(prevRaw) : NaN;
      if (overwriteMode === 'fill_empty' && hasPrev && !Number.isNaN(prevNum)) {
        continue;
      }
      if (overwriteMode === 'highest' && hasPrev && !Number.isNaN(prevNum)) {
        const nextVal = Math.max(prevNum, entry.score);
        if (nextVal !== prevNum) {
          mergedScores[entry.studentId] = nextVal;
          txUpdated++;
        }
      } else {
        if (!hasPrev || Number.isNaN(prevNum) || prevNum !== entry.score) {
          txUpdated++;
        }
        mergedScores[entry.studentId] = entry.score;
      }
      if (clearedKey in mergedNotes) {
        delete mergedNotes[clearedKey];
      }
    }

    const payload: NilaiSumatifItem = {
      id: targetId,
      tahunPelajaran: ta,
      semester: sem,
      kelas: existing?.kelas || kelas,
      judul:
        existing?.judul || resolvedTpKode || String(params.soalSetTitle || '').trim() || 'Sumatif',
      jenis: existing?.jenis || desiredJenis,
      tanggal: existing?.tanggal || getTodayIsoDate(),
      tpId: existing?.tpId || canonicalTpId,
      tpKode: existing?.tpKode || resolvedTpKode,
      bobot: Number(existing?.bobot || 1) || 1,
      scores: mergedScores,
      notes: mergedNotes,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    tx.set(targetRef, payload);
    updatedCount = txUpdated;
    savedItem = payload;
  });

  return {
    ok: true,
    id: targetId,
    targetKind: effectiveKind,
    updatedCount,
    item: savedItem!,
  };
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
  entries: SyncScoreEntry[];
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

export async function syncAsesmenHarianScoreToFirestore(
  firestoreDb: Firestore,
  params: SyncAsesmenHarianScoreParams
): Promise<{
  ok: boolean;
  id: string;
  agendaId: string;
  updatedCount: number;
  skippedAbsentCount: number;
  item: NilaiAsesmenHarianItem;
}> {
  const agendaId = String(params.agendaId || '').trim();
  if (!agendaId) {
    throw new Error('Parameter agendaId wajib diisi.');
  }
  const validEntries = (params.entries || [])
    .map((e) => ({
      studentId: String(e?.studentId || '').trim(),
      score: Math.round(Math.max(0, Math.min(100, Number(e?.score)))),
      completedAt: String(e?.completedAt || '').trim(),
      forceActiveSubmit: Boolean(e?.forceActiveSubmit),
    }))
    .filter((e) => e.studentId !== '' && Number.isFinite(e.score));
  if (validEntries.length === 0) {
    throw new Error('Data nilai siswa wajib diisi.');
  }

  const overwriteMode =
    params.overwriteMode === 'latest' || params.overwriteMode === 'fill_empty'
      ? params.overwriteMode
      : 'highest';

  const agSnap = await getDoc(doc(firestoreDb, 'agenda_harian', agendaId));
  const agData = agSnap.exists() ? ({ id: agSnap.id, ...(agSnap.data() as any) } as AgendaHarianItem) : null;

  const effectiveTa = String(agData?.tahunPelajaran || params.tahunPelajaran || '').trim();
  const effectiveSem = ((agData?.semester || params.semester) === 'Genap'
    ? 'Genap'
    : 'Ganjil') as SemesterType;
  const kelas = String(agData?.kelas || params.kelas || '').trim();
  const tanggal = String(agData?.tanggal || params.tanggal || getTodayIsoDate()).trim();
  const materi = String(agData?.materi || params.materi || 'Asesmen Harian').trim();
  const tpId = String(agData?.tpId || params.tpId || '').trim();
  const tpKode = String(agData?.tpKode || params.tpKode || '').trim();

  const attendanceMode = String(agData?.attendanceMode || '').trim();
  const isAttendanceExempt =
    attendanceMode === 'no_attendance' || attendanceMode === 'all_present';
  const absentSet = new Set<string>();
  if (!isAttendanceExempt) {
    const absByAg = await getDocs(
      query(collection(firestoreDb, 'absensi_siswa'), where('agendaId', '==', agendaId))
    );
    if (!absByAg.empty) {
      absByAg.docs.forEach((d) => {
        const entries = (d.data() as any)?.entries || {};
        Object.entries(entries).forEach(([sid, val]: [string, any]) => {
          const st = String(val?.status || '').trim();
          if (st === 'S' || st === 'I' || st === 'A') absentSet.add(sid);
        });
      });
    } else if (kelas && tanggal) {
      const absSameDay = await getDocs(
        query(
          collection(firestoreDb, 'absensi_siswa'),
          where('tahunPelajaran', '==', effectiveTa),
          where('semester', '==', effectiveSem)
        )
      );
      absSameDay.docs.forEach((d) => {
        const data = d.data() as any;
        if (
          (data?.kelas || '').trim().toLowerCase() !== kelas.toLowerCase() ||
          data?.tanggal !== tanggal
        ) {
          return;
        }
        const entries = data?.entries || {};
        Object.entries(entries).forEach(([sid, val]: [string, any]) => {
          const st = String(val?.status || '').trim();
          if (st === 'S' || st === 'I' || st === 'A') absentSet.add(sid);
        });
      });
    }
  }

  const existingAhSnap = await getDocs(
    query(collection(firestoreDb, 'nilai_asesmen_harian'), where('agendaId', '==', agendaId))
  );
  const targetId = !existingAhSnap.empty ? existingAhSnap.docs[0].id : agendaId;
  const targetRef = doc(firestoreDb, 'nilai_asesmen_harian', targetId);

  let updatedCount = 0;
  let skippedAbsentCount = 0;
  let savedItem: NilaiAsesmenHarianItem | null = null;
  const nowIso = new Date().toISOString();

  await runTransaction(firestoreDb, async (tx) => {
    const snap = await tx.get(targetRef);
    const existing = snap.exists()
      ? ({ id: snap.id, ...(snap.data() as any) } as NilaiAsesmenHarianItem)
      : null;
    const mergedScores: Record<string, number> = {
      ...(existing?.scores && typeof existing.scores === 'object' ? existing.scores : {}),
    };
    const mergedNotes: Record<string, string> = {
      ...(existing?.notes && typeof existing.notes === 'object' ? existing.notes : {}),
    };
    let txUpdated = 0;
    let txSkipped = 0;

    for (const entry of validEntries) {
      if (absentSet.has(entry.studentId)) {
        txSkipped++;
        continue;
      }
      const clearedKey = `__cleared_${entry.studentId}`;
      const clearedAt = String(mergedNotes[clearedKey] || '').trim();
      if (
        !entry.forceActiveSubmit &&
        clearedAt &&
        (!entry.completedAt || entry.completedAt <= clearedAt)
      ) {
        continue;
      }
      const prevRaw = mergedScores[entry.studentId];
      const hasPrev = prevRaw !== undefined && prevRaw !== null && String(prevRaw) !== '';
      const prevNum = hasPrev ? Number(prevRaw) : NaN;
      if (overwriteMode === 'fill_empty' && hasPrev && !Number.isNaN(prevNum)) {
        continue;
      }
      if (overwriteMode === 'highest' && hasPrev && !Number.isNaN(prevNum)) {
        const nextVal = Math.max(prevNum, entry.score);
        if (nextVal !== prevNum) {
          mergedScores[entry.studentId] = nextVal;
          txUpdated++;
        }
      } else {
        if (!hasPrev || Number.isNaN(prevNum) || prevNum !== entry.score) {
          txUpdated++;
        }
        mergedScores[entry.studentId] = entry.score;
      }
      if (clearedKey in mergedNotes) {
        delete mergedNotes[clearedKey];
      }
    }

    const payload: NilaiAsesmenHarianItem = {
      id: targetId,
      agendaId,
      tahunPelajaran: effectiveTa,
      semester: effectiveSem,
      kelas: existing?.kelas || kelas,
      tanggal: existing?.tanggal || tanggal,
      materi: existing?.materi || materi,
      tpId: existing?.tpId || tpId,
      tpKode: existing?.tpKode || tpKode,
      scores: mergedScores,
      notes: mergedNotes,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    tx.set(targetRef, payload);
    updatedCount = txUpdated;
    skippedAbsentCount = txSkipped;
    savedItem = payload;
  });

  return {
    ok: true,
    id: targetId,
    agendaId,
    updatedCount,
    skippedAbsentCount,
    item: savedItem!,
  };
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
