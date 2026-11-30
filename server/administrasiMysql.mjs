import crypto from 'crypto';
import {
  callPhpBridge,
  formatDbError,
  getMysqlConfig,
  getPool,
  isMysqlConfigured,
  isPhpBridgeConfigured,
  verifyAdminToken,
} from './soalMysql.mjs';

const DEFAULT_TA = '2025/2026';
const DEFAULT_SEMESTER = 'Ganjil';

let administrasiSchemaReady = false;
let administrasiSchemaPromise = null;

function generateRecordId(prefix = 'adm') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function safeJsonParse(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function normalizeTa(val) {
  const s = String(val || '').trim();
  return s || DEFAULT_TA;
}

function normalizeSemester(val) {
  return String(val || '').trim() === 'Genap' ? 'Genap' : DEFAULT_SEMESTER;
}

function toInt(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function toNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toBoolFlag(val) {
  return val === true || val === 1 || val === '1' || val === 'true' ? 1 : 0;
}

const ENTITY_CONFIG = {
  jadwal: { table: 'jadwal_pelajaran', prefix: 'jdw' },
  tp: { table: 'tujuan_pembelajaran', prefix: 'tp' },
  agenda: { table: 'agenda_harian', prefix: 'agd' },
  absensi: { table: 'absensi_siswa', prefix: 'abs' },
  sumatif: { table: 'nilai_sumatif', prefix: 'sum' },
  asesmen_harian: { table: 'nilai_asesmen_harian', prefix: 'ah' },
  rapor: { table: 'nilai_rapor', prefix: 'rpr' },
};

function mapJadwalRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    kelas: String(row.kelas || ''),
    hari: String(row.hari || 'Senin'),
    jamKe: String(row.jam_ke || '1'),
    waktuMulai: String(row.waktu_mulai || ''),
    waktuSelesai: String(row.waktu_selesai || ''),
    mataPelajaran: String(row.mata_pelajaran || ''),
    ...(row.topik ? { topik: String(row.topik) } : {}),
    ...(row.guru ? { guru: String(row.guru) } : {}),
    ...(row.ruang ? { ruang: String(row.ruang) } : {}),
    isBreak: Boolean(Number(row.is_break)),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapTpRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    kodeTp: String(row.kode_tp || ''),
    kelas: String(row.kelas || ''),
    elemen: String(row.elemen || ''),
    materiId: String(row.materi_id || ''),
    deskripsi: String(row.deskripsi || ''),
    indikator: String(row.indikator || ''),
    kkm: toInt(row.kkm, 75),
    isSumatif: Boolean(Number(row.is_sumatif)),
    isPraktikum: Boolean(Number(row.is_praktikum)),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapAgendaRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    tanggal: String(row.tanggal || ''),
    kelas: String(row.kelas || ''),
    pertemuanKe: String(row.pertemuan_ke || ''),
    jadwalId: String(row.jadwal_id || ''),
    hari: String(row.hari || ''),
    jamKe: String(row.jam_ke || ''),
    waktuMulai: String(row.waktu_mulai || ''),
    waktuSelesai: String(row.waktu_selesai || ''),
    mataPelajaran: String(row.mata_pelajaran || ''),
    jenisKegiatan: String(row.jenis_kegiatan || ''),
    ...(row.attendance_mode ? { attendanceMode: String(row.attendance_mode) } : {}),
    tpId: String(row.tp_id || ''),
    tpKode: String(row.tp_kode || ''),
    materi: String(row.materi || ''),
    kegiatan: String(row.kegiatan || ''),
    catatan: String(row.catatan || ''),
    hadirCount: toInt(row.hadir_count, 0),
    sakitCount: toInt(row.sakit_count, 0),
    izinCount: toInt(row.izin_count, 0),
    alpaCount: toInt(row.alpa_count, 0),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapAbsensiRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    tanggal: String(row.tanggal || ''),
    kelas: String(row.kelas || ''),
    agendaId: String(row.agenda_id || ''),
    pertemuanKe: String(row.pertemuan_ke || ''),
    jamKe: String(row.jam_ke || ''),
    materi: String(row.materi || ''),
    entries: safeJsonParse(row.entries_json, {}),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapSumatifRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    kelas: String(row.kelas || ''),
    judul: String(row.judul || ''),
    jenis: String(row.jenis || 'Sumatif Lingkup Materi'),
    tanggal: String(row.tanggal || ''),
    tpId: String(row.tp_id || ''),
    tpKode: String(row.tp_kode || ''),
    bobot: toNum(row.bobot, 1) || 1,
    scores: safeJsonParse(row.scores_json, {}),
    notes: safeJsonParse(row.notes_json, {}),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapAsesmenHarianRow(row) {
  return {
    id: String(row.id),
    agendaId: String(row.agenda_id || row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    kelas: String(row.kelas || ''),
    tanggal: String(row.tanggal || ''),
    materi: String(row.materi || ''),
    tpId: String(row.tp_id || ''),
    tpKode: String(row.tp_kode || ''),
    scores: safeJsonParse(row.scores_json, {}),
    notes: safeJsonParse(row.notes_json, {}),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapRaporRow(row) {
  return {
    id: String(row.id),
    tahunPelajaran: normalizeTa(row.tahun_pelajaran),
    semester: normalizeSemester(row.semester),
    studentId: String(row.student_id || ''),
    studentNis: String(row.student_nis || ''),
    studentName: String(row.student_name || ''),
    kelas: String(row.kelas || ''),
    nilaiFormatif: toNum(row.nilai_formatif, 0),
    nilaiSumatif: toNum(row.nilai_sumatif, 0),
    nilaiProyek: toNum(row.nilai_proyek, 0),
    nilaiSumatifTp: row.nilai_sumatif_tp !== null && row.nilai_sumatif_tp !== undefined ? toNum(row.nilai_sumatif_tp, 0) : toNum(row.nilai_sumatif, 0),
    nilaiPraktikumTp: row.nilai_praktikum_tp !== null && row.nilai_praktikum_tp !== undefined ? toNum(row.nilai_praktikum_tp, 0) : toNum(row.nilai_proyek, 0),
    nilaiSumatifAkhir: row.nilai_sumatif_akhir !== null && row.nilai_sumatif_akhir !== undefined ? toNum(row.nilai_sumatif_akhir, 0) : 0,
    nilaiAkhir: toNum(row.nilai_akhir, 0),
    predikat: String(row.predikat || 'D'),
    capaianKompetensi: String(row.capaian_kompetensi || ''),
    catatanGuru: String(row.catatan_guru || ''),
    isFinalized: Boolean(Number(row.is_finalized)),
    updatedAt: String(row.updated_at || ''),
  };
}

const ENTITY_MAPPER = {
  jadwal: mapJadwalRow,
  tp: mapTpRow,
  agenda: mapAgendaRow,
  absensi: mapAbsensiRow,
  sumatif: mapSumatifRow,
  asesmen_harian: mapAsesmenHarianRow,
  rapor: mapRaporRow,
};

export async function ensureAdministrasiSchema() {
  if (administrasiSchemaReady) return getPool();
  if (administrasiSchemaPromise) return administrasiSchemaPromise;

  administrasiSchemaPromise = (async () => {
    const activePool = getPool();

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`jadwal_pelajaran\` (
        \`id\` VARCHAR(120) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`kelas\` VARCHAR(100) NOT NULL,
        \`hari\` VARCHAR(16) NOT NULL,
        \`jam_ke\` VARCHAR(32) NOT NULL,
        \`waktu_mulai\` VARCHAR(16) NOT NULL DEFAULT '',
        \`waktu_selesai\` VARCHAR(16) NOT NULL DEFAULT '',
        \`mata_pelajaran\` VARCHAR(255) NOT NULL,
        \`topik\` VARCHAR(255) NULL,
        \`guru\` VARCHAR(255) NULL,
        \`ruang\` VARCHAR(100) NULL,
        \`is_break\` TINYINT(1) NOT NULL DEFAULT 0,
        \`created_at\` VARCHAR(40) NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_jadwal_ta_sem_kelas\` (\`tahun_pelajaran\`, \`semester\`, \`kelas\`),
        INDEX \`idx_jadwal_hari\` (\`hari\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`tujuan_pembelajaran\` (
        \`id\` VARCHAR(120) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`kode_tp\` VARCHAR(64) NOT NULL,
        \`kelas\` VARCHAR(100) NOT NULL,
        \`elemen\` VARCHAR(255) NOT NULL,
        \`materi_id\` VARCHAR(120) NULL,
        \`deskripsi\` LONGTEXT NOT NULL,
        \`indikator\` LONGTEXT NULL,
        \`kkm\` INT NOT NULL DEFAULT 75,
        \`is_sumatif\` TINYINT(1) NOT NULL DEFAULT 0,
        \`is_praktikum\` TINYINT(1) NOT NULL DEFAULT 0,
        \`created_at\` VARCHAR(40) NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_tp_ta_kode\` (\`tahun_pelajaran\`, \`kode_tp\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`agenda_harian\` (
        \`id\` VARCHAR(120) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`tanggal\` VARCHAR(20) NOT NULL,
        \`kelas\` VARCHAR(100) NOT NULL DEFAULT '',
        \`pertemuan_ke\` VARCHAR(32) NOT NULL DEFAULT '1',
        \`jadwal_id\` VARCHAR(120) NULL,
        \`hari\` VARCHAR(24) NULL,
        \`jam_ke\` VARCHAR(32) NULL,
        \`waktu_mulai\` VARCHAR(16) NULL,
        \`waktu_selesai\` VARCHAR(16) NULL,
        \`mata_pelajaran\` VARCHAR(255) NULL,
        \`jenis_kegiatan\` VARCHAR(100) NULL,
        \`attendance_mode\` VARCHAR(32) NULL,
        \`tp_id\` VARCHAR(120) NULL,
        \`tp_kode\` VARCHAR(64) NULL,
        \`materi\` LONGTEXT NOT NULL,
        \`kegiatan\` LONGTEXT NOT NULL,
        \`catatan\` LONGTEXT NULL,
        \`hadir_count\` INT NOT NULL DEFAULT 0,
        \`sakit_count\` INT NOT NULL DEFAULT 0,
        \`izin_count\` INT NOT NULL DEFAULT 0,
        \`alpa_count\` INT NOT NULL DEFAULT 0,
        \`created_at\` VARCHAR(40) NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_agenda_ta_sem_tgl_kls\` (\`tahun_pelajaran\`, \`semester\`, \`tanggal\`, \`kelas\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`absensi_siswa\` (
        \`id\` VARCHAR(180) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`tanggal\` VARCHAR(20) NOT NULL,
        \`kelas\` VARCHAR(100) NOT NULL,
        \`agenda_id\` VARCHAR(120) NULL,
        \`pertemuan_ke\` VARCHAR(32) NULL,
        \`jam_ke\` VARCHAR(32) NULL,
        \`materi\` LONGTEXT NULL,
        \`entries_json\` LONGTEXT NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_absensi_agenda\` (\`agenda_id\`),
        INDEX \`idx_absensi_ta_sem_tgl_kls\` (\`tahun_pelajaran\`, \`semester\`, \`tanggal\`, \`kelas\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`nilai_sumatif\` (
        \`id\` VARCHAR(180) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`kelas\` VARCHAR(100) NOT NULL,
        \`judul\` VARCHAR(255) NOT NULL,
        \`jenis\` VARCHAR(64) NOT NULL,
        \`tanggal\` VARCHAR(20) NOT NULL,
        \`tp_id\` VARCHAR(120) NULL,
        \`tp_kode\` VARCHAR(64) NULL,
        \`bobot\` DOUBLE NOT NULL DEFAULT 1,
        \`scores_json\` LONGTEXT NOT NULL,
        \`notes_json\` LONGTEXT NULL,
        \`created_at\` VARCHAR(40) NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_sumatif_ta_sem_kls\` (\`tahun_pelajaran\`, \`semester\`, \`kelas\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`nilai_asesmen_harian\` (
        \`id\` VARCHAR(180) NOT NULL,
        \`agenda_id\` VARCHAR(120) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`kelas\` VARCHAR(100) NOT NULL,
        \`tanggal\` VARCHAR(20) NOT NULL,
        \`materi\` LONGTEXT NOT NULL,
        \`tp_id\` VARCHAR(120) NULL,
        \`tp_kode\` VARCHAR(64) NULL,
        \`scores_json\` LONGTEXT NOT NULL,
        \`notes_json\` LONGTEXT NULL,
        \`created_at\` VARCHAR(40) NOT NULL,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_ah_agenda\` (\`agenda_id\`),
        INDEX \`idx_ah_ta_sem_kls\` (\`tahun_pelajaran\`, \`semester\`, \`kelas\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await activePool.execute(`
      CREATE TABLE IF NOT EXISTS \`nilai_rapor\` (
        \`id\` VARCHAR(180) NOT NULL,
        \`tahun_pelajaran\` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
        \`semester\` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
        \`student_id\` VARCHAR(120) NOT NULL,
        \`student_nis\` VARCHAR(64) NOT NULL DEFAULT '',
        \`student_name\` VARCHAR(255) NOT NULL,
        \`kelas\` VARCHAR(100) NOT NULL,
        \`nilai_formatif\` DOUBLE NOT NULL DEFAULT 0,
        \`nilai_sumatif\` DOUBLE NOT NULL DEFAULT 0,
        \`nilai_proyek\` DOUBLE NOT NULL DEFAULT 0,
        \`nilai_sumatif_tp\` DOUBLE NULL,
        \`nilai_praktikum_tp\` DOUBLE NULL,
        \`nilai_sumatif_akhir\` DOUBLE NULL,
        \`nilai_akhir\` DOUBLE NOT NULL DEFAULT 0,
        \`predikat\` VARCHAR(4) NOT NULL DEFAULT 'D',
        \`capaian_kompetensi\` LONGTEXT NOT NULL,
        \`catatan_guru\` LONGTEXT NULL,
        \`is_finalized\` TINYINT(1) NOT NULL DEFAULT 0,
        \`updated_at\` VARCHAR(40) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`idx_rapor_ta_sem_kls\` (\`tahun_pelajaran\`, \`semester\`, \`kelas\`),
        INDEX \`idx_rapor_student\` (\`student_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    administrasiSchemaReady = true;
    return activePool;
  })().catch((err) => {
    administrasiSchemaPromise = null;
    throw err;
  });

  return administrasiSchemaPromise;
}

async function upsertSingleEntityInConn(conn, entity, rawItem, explicitId, now) {
  const cfg = ENTITY_CONFIG[entity];
  if (!cfg) {
    throw new Error(`Entitas administrasi tidak dikenal: ${entity}`);
  }
  const id = String(explicitId || rawItem?.id || '').trim() || generateRecordId(cfg.prefix);
  const [existingRows] = await conn.execute(
    `SELECT * FROM \`${cfg.table}\` WHERE id = ? LIMIT 1`,
    [id]
  );
  const existing = Array.isArray(existingRows) && existingRows.length > 0
    ? ENTITY_MAPPER[entity](existingRows[0])
    : {};
  const merged = { ...existing, ...(rawItem || {}), id };
  const createdAt = String(merged.createdAt || existing.createdAt || now);
  const updatedAt = String(merged.updatedAt || now);

  if (entity === 'jadwal') {
    await conn.execute(
      `INSERT INTO jadwal_pelajaran (
        id, tahun_pelajaran, semester, kelas, hari, jam_ke, waktu_mulai, waktu_selesai,
        mata_pelajaran, topik, guru, ruang, is_break, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        kelas = VALUES(kelas),
        hari = VALUES(hari),
        jam_ke = VALUES(jam_ke),
        waktu_mulai = VALUES(waktu_mulai),
        waktu_selesai = VALUES(waktu_selesai),
        mata_pelajaran = VALUES(mata_pelajaran),
        topik = VALUES(topik),
        guru = VALUES(guru),
        ruang = VALUES(ruang),
        is_break = VALUES(is_break),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.kelas || ''),
        String(merged.hari || 'Senin'),
        String(merged.jamKe || '1'),
        String(merged.waktuMulai || ''),
        String(merged.waktuSelesai || ''),
        String(merged.mataPelajaran || ''),
        merged.topik ? String(merged.topik) : null,
        merged.guru ? String(merged.guru) : null,
        merged.ruang ? String(merged.ruang) : null,
        toBoolFlag(merged.isBreak),
        createdAt,
        updatedAt,
      ]
    );
  } else if (entity === 'tp') {
    await conn.execute(
      `INSERT INTO tujuan_pembelajaran (
        id, tahun_pelajaran, kode_tp, kelas, elemen, materi_id, deskripsi, indikator,
        kkm, is_sumatif, is_praktikum, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        kode_tp = VALUES(kode_tp),
        kelas = VALUES(kelas),
        elemen = VALUES(elemen),
        materi_id = VALUES(materi_id),
        deskripsi = VALUES(deskripsi),
        indikator = VALUES(indikator),
        kkm = VALUES(kkm),
        is_sumatif = VALUES(is_sumatif),
        is_praktikum = VALUES(is_praktikum),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        String(merged.kodeTp || ''),
        String(merged.kelas || ''),
        String(merged.elemen || ''),
        String(merged.materiId || ''),
        String(merged.deskripsi || ''),
        String(merged.indikator || ''),
        toInt(merged.kkm, 75),
        toBoolFlag(merged.isSumatif),
        toBoolFlag(merged.isPraktikum),
        createdAt,
        updatedAt,
      ]
    );
  } else if (entity === 'agenda') {
    await conn.execute(
      `INSERT INTO agenda_harian (
        id, tahun_pelajaran, semester, tanggal, kelas, pertemuan_ke, jadwal_id, hari, jam_ke,
        waktu_mulai, waktu_selesai, mata_pelajaran, jenis_kegiatan, attendance_mode, tp_id, tp_kode,
        materi, kegiatan, catatan, hadir_count, sakit_count, izin_count, alpa_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        tanggal = VALUES(tanggal),
        kelas = VALUES(kelas),
        pertemuan_ke = VALUES(pertemuan_ke),
        jadwal_id = VALUES(jadwal_id),
        hari = VALUES(hari),
        jam_ke = VALUES(jam_ke),
        waktu_mulai = VALUES(waktu_mulai),
        waktu_selesai = VALUES(waktu_selesai),
        mata_pelajaran = VALUES(mata_pelajaran),
        jenis_kegiatan = VALUES(jenis_kegiatan),
        attendance_mode = VALUES(attendance_mode),
        tp_id = VALUES(tp_id),
        tp_kode = VALUES(tp_kode),
        materi = VALUES(materi),
        kegiatan = VALUES(kegiatan),
        catatan = VALUES(catatan),
        hadir_count = VALUES(hadir_count),
        sakit_count = VALUES(sakit_count),
        izin_count = VALUES(izin_count),
        alpa_count = VALUES(alpa_count),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.tanggal || ''),
        String(merged.kelas || ''),
        String(merged.pertemuanKe || ''),
        String(merged.jadwalId || ''),
        String(merged.hari || ''),
        String(merged.jamKe || ''),
        String(merged.waktuMulai || ''),
        String(merged.waktuSelesai || ''),
        String(merged.mataPelajaran || ''),
        String(merged.jenisKegiatan || ''),
        merged.attendanceMode ? String(merged.attendanceMode) : null,
        String(merged.tpId || ''),
        String(merged.tpKode || ''),
        String(merged.materi || ''),
        String(merged.kegiatan || ''),
        String(merged.catatan || ''),
        toInt(merged.hadirCount, 0),
        toInt(merged.sakitCount, 0),
        toInt(merged.izinCount, 0),
        toInt(merged.alpaCount, 0),
        createdAt,
        updatedAt,
      ]
    );
  } else if (entity === 'absensi') {
    const entriesJson = JSON.stringify(
      merged.entries && typeof merged.entries === 'object' ? merged.entries : {}
    );
    await conn.execute(
      `INSERT INTO absensi_siswa (
        id, tahun_pelajaran, semester, tanggal, kelas, agenda_id, pertemuan_ke, jam_ke, materi,
        entries_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        tanggal = VALUES(tanggal),
        kelas = VALUES(kelas),
        agenda_id = VALUES(agenda_id),
        pertemuan_ke = VALUES(pertemuan_ke),
        jam_ke = VALUES(jam_ke),
        materi = VALUES(materi),
        entries_json = VALUES(entries_json),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.tanggal || ''),
        String(merged.kelas || ''),
        String(merged.agendaId || ''),
        String(merged.pertemuanKe || ''),
        String(merged.jamKe || ''),
        String(merged.materi || ''),
        entriesJson,
        updatedAt,
      ]
    );
  } else if (entity === 'sumatif') {
    const scoresJson = JSON.stringify(
      merged.scores && typeof merged.scores === 'object' ? merged.scores : {}
    );
    const notesJson = JSON.stringify(
      merged.notes && typeof merged.notes === 'object' ? merged.notes : {}
    );
    await conn.execute(
      `INSERT INTO nilai_sumatif (
        id, tahun_pelajaran, semester, kelas, judul, jenis, tanggal, tp_id, tp_kode, bobot,
        scores_json, notes_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        kelas = VALUES(kelas),
        judul = VALUES(judul),
        jenis = VALUES(jenis),
        tanggal = VALUES(tanggal),
        tp_id = VALUES(tp_id),
        tp_kode = VALUES(tp_kode),
        bobot = VALUES(bobot),
        scores_json = VALUES(scores_json),
        notes_json = VALUES(notes_json),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.kelas || ''),
        String(merged.judul || ''),
        String(merged.jenis || 'Sumatif Lingkup Materi'),
        String(merged.tanggal || ''),
        String(merged.tpId || ''),
        String(merged.tpKode || ''),
        toNum(merged.bobot, 1) || 1,
        scoresJson,
        notesJson,
        createdAt,
        updatedAt,
      ]
    );
  } else if (entity === 'asesmen_harian') {
    const scoresJson = JSON.stringify(
      merged.scores && typeof merged.scores === 'object' ? merged.scores : {}
    );
    const notesJson = JSON.stringify(
      merged.notes && typeof merged.notes === 'object' ? merged.notes : {}
    );
    await conn.execute(
      `INSERT INTO nilai_asesmen_harian (
        id, agenda_id, tahun_pelajaran, semester, kelas, tanggal, materi, tp_id, tp_kode,
        scores_json, notes_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        agenda_id = VALUES(agenda_id),
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        kelas = VALUES(kelas),
        tanggal = VALUES(tanggal),
        materi = VALUES(materi),
        tp_id = VALUES(tp_id),
        tp_kode = VALUES(tp_kode),
        scores_json = VALUES(scores_json),
        notes_json = VALUES(notes_json),
        updated_at = VALUES(updated_at)`,
      [
        id,
        String(merged.agendaId || id),
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.kelas || ''),
        String(merged.tanggal || ''),
        String(merged.materi || ''),
        String(merged.tpId || ''),
        String(merged.tpKode || ''),
        scoresJson,
        notesJson,
        createdAt,
        updatedAt,
      ]
    );
  } else if (entity === 'rapor') {
    await conn.execute(
      `INSERT INTO nilai_rapor (
        id, tahun_pelajaran, semester, student_id, student_nis, student_name, kelas,
        nilai_formatif, nilai_sumatif, nilai_proyek, nilai_sumatif_tp, nilai_praktikum_tp,
        nilai_sumatif_akhir, nilai_akhir, predikat, capaian_kompetensi, catatan_guru,
        is_finalized, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        tahun_pelajaran = VALUES(tahun_pelajaran),
        semester = VALUES(semester),
        student_id = VALUES(student_id),
        student_nis = VALUES(student_nis),
        student_name = VALUES(student_name),
        kelas = VALUES(kelas),
        nilai_formatif = VALUES(nilai_formatif),
        nilai_sumatif = VALUES(nilai_sumatif),
        nilai_proyek = VALUES(nilai_proyek),
        nilai_sumatif_tp = VALUES(nilai_sumatif_tp),
        nilai_praktikum_tp = VALUES(nilai_praktikum_tp),
        nilai_sumatif_akhir = VALUES(nilai_sumatif_akhir),
        nilai_akhir = VALUES(nilai_akhir),
        predikat = VALUES(predikat),
        capaian_kompetensi = VALUES(capaian_kompetensi),
        catatan_guru = VALUES(catatan_guru),
        is_finalized = VALUES(is_finalized),
        updated_at = VALUES(updated_at)`,
      [
        id,
        normalizeTa(merged.tahunPelajaran),
        normalizeSemester(merged.semester),
        String(merged.studentId || ''),
        String(merged.studentNis || ''),
        String(merged.studentName || ''),
        String(merged.kelas || ''),
        toNum(merged.nilaiFormatif, 0),
        toNum(merged.nilaiSumatif, 0),
        toNum(merged.nilaiProyek, 0),
        merged.nilaiSumatifTp !== undefined ? toNum(merged.nilaiSumatifTp, 0) : toNum(merged.nilaiSumatif, 0),
        merged.nilaiPraktikumTp !== undefined ? toNum(merged.nilaiPraktikumTp, 0) : toNum(merged.nilaiProyek, 0),
        merged.nilaiSumatifAkhir !== undefined ? toNum(merged.nilaiSumatifAkhir, 0) : 0,
        toNum(merged.nilaiAkhir, 0),
        String(merged.predikat || 'D').slice(0, 4),
        String(merged.capaianKompetensi || ''),
        String(merged.catatanGuru || ''),
        toBoolFlag(merged.isFinalized),
        updatedAt,
      ]
    );
  }

  const [savedRows] = await conn.execute(
    `SELECT * FROM \`${cfg.table}\` WHERE id = ? LIMIT 1`,
    [id]
  );
  return {
    id,
    item: savedRows?.[0] ? ENTITY_MAPPER[entity](savedRows[0]) : merged,
  };
}

function slugifyTermPartServer(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-');
}

function todayIsoDateServer() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function resolveStudentCanonicalInConn(
  conn,
  studentId,
  studentNis,
  studentName = '',
  studentKelas = ''
) {
  const sid = String(studentId || '').trim();
  const nis = String(studentNis || '').trim();
  const nm = String(studentName || '').trim();
  const cls = String(studentKelas || '').trim();
  try {
    const [[cntRow]] = await conn.execute('SELECT COUNT(*) AS cnt FROM students');
    const totalStudents = Number(cntRow?.cnt || 0);
    if (totalStudents === 0) {
      return { tablePopulated: false, found: true, id: sid, kelas: cls };
    }
    const [stuRows] =
      nis !== ''
        ? await conn.execute(
            'SELECT id, kelas FROM students WHERE id = ? OR (nis <> \'\' AND nis = ?) LIMIT 1',
            [sid, nis]
          )
        : await conn.execute('SELECT id, kelas FROM students WHERE id = ? LIMIT 1', [sid]);
    if (Array.isArray(stuRows) && stuRows[0]) {
      return {
        tablePopulated: true,
        found: true,
        id: String(stuRows[0].id || sid).trim() || sid,
        kelas: String(stuRows[0].kelas || '').trim(),
      };
    }
    if (nm !== '') {
      const [nameRows] = cls
        ? await conn.execute(
            'SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) AND LOWER(TRIM(kelas)) = LOWER(TRIM(?)) LIMIT 1',
            [nm, cls]
          )
        : await conn.execute(
            'SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) LIMIT 1',
            [nm]
          );
      if (Array.isArray(nameRows) && nameRows[0]) {
        return {
          tablePopulated: true,
          found: true,
          id: String(nameRows[0].id || sid).trim() || sid,
          kelas: String(nameRows[0].kelas || '').trim(),
        };
      }
    }
    return { tablePopulated: true, found: false, id: sid, kelas: cls };
  } catch {
    // students table may not be initialized yet
    return { tablePopulated: false, found: true, id: sid, kelas: cls };
  }
}

async function syncSumatifScoreInMysql(activePool, params) {
  const ta = normalizeTa(params.tahunPelajaran);
  const sem = normalizeSemester(params.semester);
  let kelas = String(params.kelas || '').trim();
  const tpId = String(params.tpId || '').trim();
  const fallbackTpKode = String(params.tpKode || '').trim();
  const requestedKind =
    params.targetKind === 'praktikum'
      ? 'praktikum'
      : params.targetKind === 'sumatif'
      ? 'sumatif'
      : null;
  const soalSetTitle = String(params.soalSetTitle || '').trim();
  const overwriteMode =
    params.overwriteMode === 'latest' || params.overwriteMode === 'fill_empty'
      ? params.overwriteMode
      : 'highest';
  const entries = Array.isArray(params.entries) ? params.entries : [];
  const isAdmin = Boolean(params.isAdmin);
  const now = new Date().toISOString();

  const conn = await activePool.getConnection();
  try {
    await conn.beginTransaction();

    let tpRows = [];
    if (tpId) {
      const [rowsById] = await conn.execute(
        'SELECT * FROM tujuan_pembelajaran WHERE id = ? LIMIT 1',
        [tpId]
      );
      tpRows = rowsById;
    }
    if ((!Array.isArray(tpRows) || tpRows.length === 0) && fallbackTpKode) {
      const [rowsByKode] = await conn.execute(
        'SELECT * FROM tujuan_pembelajaran WHERE kode_tp = ? AND tahun_pelajaran = ? LIMIT 1',
        [fallbackTpKode, ta]
      );
      tpRows = rowsByKode;
    }
    const tpRow = Array.isArray(tpRows) && tpRows[0] ? tpRows[0] : null;
    if (!tpRow && !isAdmin) {
      await conn.rollback().catch(() => {});
      return {
        status: 404,
        payload: { error: 'Tujuan Pembelajaran terkait tidak ditemukan di MySQL.' },
      };
    }
    const canonicalTpId = String(tpRow?.id || tpId || fallbackTpKode).trim();

    const tpIsSumatif = Boolean(tpRow?.is_sumatif);
    const tpIsPraktikum = Boolean(tpRow?.is_praktikum);

    let effectiveKind = requestedKind;
    if (tpIsSumatif && !tpIsPraktikum) {
      effectiveKind = 'sumatif';
    } else if (tpIsPraktikum && !tpIsSumatif) {
      effectiveKind = 'praktikum';
    } else if (tpIsSumatif && tpIsPraktikum) {
      if (!effectiveKind) {
        await conn.rollback().catch(() => {});
        return {
          status: 400,
          payload: {
            error:
              'TP memiliki penilaian Sumatif & Praktikum. Pilih terlebih dahulu tujuan Sumatif atau Praktikum pada paket soal.',
          },
        };
      }
    } else if (!effectiveKind) {
      effectiveKind = 'sumatif';
    }

    const normalizedEntries = [...entries];
    // For non-admin student auto-sync, verify studentId/NIS/nama when students table is populated
    if (!isAdmin && normalizedEntries.length === 1) {
      const stuCheck = await resolveStudentCanonicalInConn(
        conn,
        normalizedEntries[0].studentId,
        normalizedEntries[0].studentNis,
        normalizedEntries[0].studentName,
        kelas
      );
      if (stuCheck.tablePopulated && !stuCheck.found) {
        await conn.rollback().catch(() => {});
        return {
          status: 404,
          payload: { error: 'Data siswa tidak ditemukan di MySQL.' },
        };
      }
      if (stuCheck.found) {
        normalizedEntries[0] = {
          ...normalizedEntries[0],
          studentId: stuCheck.id,
        };
        if (stuCheck.kelas) {
          kelas = stuCheck.kelas;
        }
      }
    }

    const resolvedTpKode = String(tpRow?.kode_tp || fallbackTpKode || '').trim();
    const desiredJenis = effectiveKind === 'praktikum' ? 'Praktik' : 'Sumatif Lingkup Materi';
    const autoPrefix = effectiveKind === 'praktikum' ? 'auto_praktik__' : 'auto_sumatif__';
    const autoId = `${autoPrefix}${slugifyTermPartServer(ta)}__${sem}__${slugifyTermPartServer(kelas)}__${slugifyTermPartServer(canonicalTpId)}`;

    const [sumRows] = await conn.execute(
      'SELECT * FROM nilai_sumatif WHERE tahun_pelajaran = ? AND semester = ? AND LOWER(TRIM(kelas)) = LOWER(TRIM(?)) FOR UPDATE',
      [ta, sem, kelas]
    );

    const matchingRows = (Array.isArray(sumRows) ? sumRows : []).filter((r) => {
      const rowJenis = String(r.jenis || '');
      const isAkhir =
        rowJenis === 'Sumatif Tengah Semester' || rowJenis === 'Sumatif Akhir Semester';
      if (isAkhir) return false;
      const matchesKind =
        effectiveKind === 'praktikum' ? rowJenis === 'Praktik' : rowJenis !== 'Praktik';
      if (!matchesKind) return false;
      const rowTpId = String(r.tp_id || '').trim();
      const rowTpKode = String(r.tp_kode || '').trim().toUpperCase();
      return (
        (rowTpId !== '' && (rowTpId === canonicalTpId || rowTpId === tpId)) ||
        (resolvedTpKode !== '' && rowTpKode === resolvedTpKode.toUpperCase())
      );
    });

    const preferredRow =
      matchingRows.find((r) => String(r.id) === autoId) || matchingRows[0] || null;
    const existingItem = preferredRow ? mapSumatifRow(preferredRow) : null;
    const targetId = existingItem?.id || autoId;

    const mergedScores = {
      ...(existingItem?.scores && typeof existingItem.scores === 'object'
        ? existingItem.scores
        : {}),
    };
    const mergedNotes = {
      ...(existingItem?.notes && typeof existingItem.notes === 'object'
        ? existingItem.notes
        : {}),
    };

    let updatedCount = 0;
    for (const entry of normalizedEntries) {
      const sid = String(entry.studentId || '').trim();
      if (!sid) continue;
      const cleanScore = Math.round(Math.max(0, Math.min(100, Number(entry.score))));
      if (!Number.isFinite(cleanScore)) continue;

      const clearedKey = `__cleared_${sid}`;
      const clearedAt = String(mergedNotes[clearedKey] || '').trim();
      const completedAt = String(entry.completedAt || '').trim();
      const forceActiveSubmit = Boolean(entry.forceActiveSubmit);
      if (!forceActiveSubmit && clearedAt && (!completedAt || completedAt <= clearedAt)) {
        continue;
      }

      const prevRaw = mergedScores[sid];
      const hasPrev = prevRaw !== undefined && prevRaw !== null && prevRaw !== '';
      const prevNum = hasPrev ? Number(prevRaw) : NaN;

      if (overwriteMode === 'fill_empty' && hasPrev && !Number.isNaN(prevNum)) {
        continue;
      }
      if (overwriteMode === 'highest' && hasPrev && !Number.isNaN(prevNum)) {
        const nextVal = Math.max(prevNum, cleanScore);
        if (nextVal !== prevNum) {
          mergedScores[sid] = nextVal;
          updatedCount++;
        }
      } else {
        if (!hasPrev || Number.isNaN(prevNum) || prevNum !== cleanScore) {
          updatedCount++;
        }
        mergedScores[sid] = cleanScore;
      }
      if (clearedKey in mergedNotes) {
        delete mergedNotes[clearedKey];
      }
    }

    const saved = await upsertSingleEntityInConn(
      conn,
      'sumatif',
      {
        id: targetId,
        tahunPelajaran: ta,
        semester: sem,
        kelas,
        judul: existingItem?.judul || resolvedTpKode || soalSetTitle || 'Sumatif',
        jenis: existingItem?.jenis || desiredJenis,
        tanggal: existingItem?.tanggal || todayIsoDateServer(),
        tpId: existingItem?.tpId || canonicalTpId,
        tpKode: existingItem?.tpKode || resolvedTpKode,
        bobot: existingItem?.bobot || 1,
        scores: mergedScores,
        notes: mergedNotes,
        createdAt: existingItem?.createdAt || now,
        updatedAt: now,
      },
      targetId,
      now
    );

    await conn.commit();
    return {
      status: 200,
      payload: {
        ok: true,
        id: saved.id,
        targetKind: effectiveKind,
        updatedCount,
        item: saved.item,
      },
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function syncAsesmenHarianScoreInMysql(activePool, params) {
  const agendaId = String(params.agendaId || '').trim();
  const ta = normalizeTa(params.tahunPelajaran);
  const sem = normalizeSemester(params.semester);
  let kelas = String(params.kelas || '').trim();
  let tanggal = String(params.tanggal || '').trim();
  let materi = String(params.materi || '').trim();
  let tpId = String(params.tpId || '').trim();
  let tpKode = String(params.tpKode || '').trim();
  const overwriteMode =
    params.overwriteMode === 'latest' || params.overwriteMode === 'fill_empty'
      ? params.overwriteMode
      : 'highest';
  const entries = Array.isArray(params.entries) ? params.entries : [];
  const isAdmin = Boolean(params.isAdmin);
  const now = new Date().toISOString();

  const conn = await activePool.getConnection();
  try {
    await conn.beginTransaction();

    const [agRows] = await conn.execute(
      'SELECT * FROM agenda_harian WHERE id = ? LIMIT 1',
      [agendaId]
    );
    const agRow = Array.isArray(agRows) && agRows[0] ? agRows[0] : null;
    if (!agRow && !isAdmin) {
      await conn.rollback().catch(() => {});
      return {
        status: 404,
        payload: { error: 'Agenda Harian terkait tidak ditemukan di MySQL.' },
      };
    }

    const effectiveTa = agRow ? normalizeTa(agRow.tahun_pelajaran) : ta;
    const effectiveSem = agRow ? normalizeSemester(agRow.semester) : sem;
    if (agRow?.kelas) kelas = String(agRow.kelas).trim();
    if (agRow?.tanggal) tanggal = String(agRow.tanggal).trim();
    if (agRow?.materi) materi = String(agRow.materi).trim();
    if (agRow?.tp_id) tpId = String(agRow.tp_id).trim();
    if (agRow?.tp_kode) tpKode = String(agRow.tp_kode).trim();

    const normalizedEntries = [...entries];
    if (!isAdmin && normalizedEntries.length === 1) {
      const stuCheck = await resolveStudentCanonicalInConn(
        conn,
        normalizedEntries[0].studentId,
        normalizedEntries[0].studentNis,
        normalizedEntries[0].studentName,
        kelas
      );
      if (stuCheck.tablePopulated && !stuCheck.found) {
        await conn.rollback().catch(() => {});
        return {
          status: 404,
          payload: { error: 'Data siswa tidak ditemukan di MySQL.' },
        };
      }
      if (stuCheck.found) {
        normalizedEntries[0] = {
          ...normalizedEntries[0],
          studentId: stuCheck.id,
        };
        if (!kelas && stuCheck.kelas) {
          kelas = stuCheck.kelas;
        }
      }
    }

    // Check attendance: skip students marked S / I / A unless attendanceMode exempts it
    const attendanceMode = String(agRow?.attendance_mode || '').trim();
    const isAttendanceExempt =
      attendanceMode === 'no_attendance' || attendanceMode === 'all_present';
    const absentSet = new Set();
    if (!isAttendanceExempt) {
      const [absByAgenda] = await conn.execute(
        'SELECT entries_json FROM absensi_siswa WHERE agenda_id = ? LIMIT 1',
        [agendaId]
      );
      const exactEntries =
        Array.isArray(absByAgenda) && absByAgenda[0]
          ? safeJsonParse(absByAgenda[0].entries_json, {})
          : null;
      if (exactEntries) {
        for (const [sid, val] of Object.entries(exactEntries)) {
          const st = String(val?.status || '').trim();
          if (st === 'S' || st === 'I' || st === 'A') {
            absentSet.add(sid);
          }
        }
      } else if (kelas && tanggal) {
        const [sameDayRows] = await conn.execute(
          'SELECT entries_json FROM absensi_siswa WHERE tahun_pelajaran = ? AND semester = ? AND kelas = ? AND tanggal = ?',
          [effectiveTa, effectiveSem, kelas, tanggal]
        );
        for (const row of Array.isArray(sameDayRows) ? sameDayRows : []) {
          const parsed = safeJsonParse(row.entries_json, {});
          for (const [sid, val] of Object.entries(parsed)) {
            const st = String(val?.status || '').trim();
            if (st === 'S' || st === 'I' || st === 'A') {
              absentSet.add(sid);
            }
          }
        }
      }
    }

    const [ahRows] = await conn.execute(
      'SELECT * FROM nilai_asesmen_harian WHERE id = ? OR agenda_id = ? FOR UPDATE',
      [agendaId, agendaId]
    );
    const preferredRow =
      (Array.isArray(ahRows) ? ahRows.find((r) => String(r.agenda_id) === agendaId) : null) ||
      (Array.isArray(ahRows) ? ahRows[0] : null) ||
      null;
    const existingItem = preferredRow ? mapAsesmenHarianRow(preferredRow) : null;
    const targetId = existingItem?.id || agendaId;

    const mergedScores = {
      ...(existingItem?.scores && typeof existingItem.scores === 'object'
        ? existingItem.scores
        : {}),
    };
    const mergedNotes = {
      ...(existingItem?.notes && typeof existingItem.notes === 'object'
        ? existingItem.notes
        : {}),
    };

    let updatedCount = 0;
    for (const entry of normalizedEntries) {
      const sid = String(entry.studentId || '').trim();
      if (!sid || absentSet.has(sid)) continue;
      const cleanScore = Math.round(Math.max(0, Math.min(100, Number(entry.score))));
      if (!Number.isFinite(cleanScore)) continue;

      const clearedKey = `__cleared_${sid}`;
      const clearedAt = String(mergedNotes[clearedKey] || '').trim();
      const completedAt = String(entry.completedAt || '').trim();
      const forceActiveSubmit = Boolean(entry.forceActiveSubmit);
      if (!forceActiveSubmit && clearedAt && (!completedAt || completedAt <= clearedAt)) {
        continue;
      }

      const prevRaw = mergedScores[sid];
      const hasPrev = prevRaw !== undefined && prevRaw !== null && prevRaw !== '';
      const prevNum = hasPrev ? Number(prevRaw) : NaN;

      if (overwriteMode === 'fill_empty' && hasPrev && !Number.isNaN(prevNum)) {
        continue;
      }
      if (overwriteMode === 'highest' && hasPrev && !Number.isNaN(prevNum)) {
        const nextVal = Math.max(prevNum, cleanScore);
        if (nextVal !== prevNum) {
          mergedScores[sid] = nextVal;
          updatedCount++;
        }
      } else {
        if (!hasPrev || Number.isNaN(prevNum) || prevNum !== cleanScore) {
          updatedCount++;
        }
        mergedScores[sid] = cleanScore;
      }
      if (clearedKey in mergedNotes) {
        delete mergedNotes[clearedKey];
      }
    }

    const saved = await upsertSingleEntityInConn(
      conn,
      'asesmen_harian',
      {
        id: targetId,
        agendaId,
        tahunPelajaran: effectiveTa,
        semester: effectiveSem,
        kelas,
        tanggal: existingItem?.tanggal || tanggal || todayIsoDateServer(),
        materi: existingItem?.materi || materi || 'Asesmen Harian',
        tpId: existingItem?.tpId || tpId,
        tpKode: existingItem?.tpKode || tpKode,
        scores: mergedScores,
        notes: mergedNotes,
        createdAt: existingItem?.createdAt || now,
        updatedAt: now,
      },
      targetId,
      now
    );

    await conn.commit();
    return {
      status: 200,
      payload: {
        ok: true,
        id: saved.id,
        agendaId,
        updatedCount,
        item: saved.item,
      },
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

export async function handleAdministrasiApiRequest({ method, subPath, body, authHeader }) {
  const cleanMethod = String(method || 'GET').toUpperCase();
  const cleanPath = String(subPath || '').replace(/^\/+|\/+$/g, '');
  const cfg = getMysqlConfig();

  // 1. GET /api/administrasi/health
  if (cleanMethod === 'GET' && cleanPath === 'health') {
    if (!isMysqlConfigured()) {
      return {
        status: 200,
        payload: {
          configured: false,
          connected: false,
          mode: 'none',
          error: 'Variabel koneksi MySQL belum diatur di Environment Variables.',
        },
      };
    }

    if (isPhpBridgeConfigured()) {
      try {
        const res = await callPhpBridge('administrasi_health', {});
        if (res.status >= 200 && res.status < 300) {
          return {
            status: 200,
            payload: {
              configured: true,
              connected: true,
              mode: 'php-bridge',
              database: res.payload?.database || cfg.database || 'nesj8697_digilab',
              counts: res.payload?.counts || {
                jadwal: 0,
                tp: 0,
                agenda: 0,
                absensi: 0,
                sumatif: 0,
                asesmenHarian: 0,
                rapor: 0,
              },
            },
          };
        }
        const rawErr = String(res.payload?.error || '');
        const isOutdatedBridge = rawErr.toLowerCase().includes('action tidak dikenal');
        return {
          status: 200,
          payload: {
            configured: true,
            connected: false,
            mode: 'php-bridge',
            error: isOutdatedBridge
              ? 'File soal_api.php di cPanel masih versi lama (belum mendukung Kelola Administrasi). Upload ulang database/soal_api.php terbaru ke cPanel.'
              : rawErr || 'Gagal mengecek tabel Administrasi Pembelajaran via PHP Bridge.',
          },
        };
      } catch (err) {
        return {
          status: 200,
          payload: {
            configured: true,
            connected: false,
            mode: 'php-bridge',
            error: err?.message || 'Gagal menghubungi PHP Bridge untuk Administrasi Pembelajaran.',
          },
        };
      }
    }

    try {
      const activePool = await ensureAdministrasiSchema();
      const [
        [cJadwal],
        [cTp],
        [cAgenda],
        [cAbsensi],
        [cSumatif],
        [cAh],
        [cRapor],
      ] = await Promise.all([
        activePool.execute('SELECT COUNT(*) AS cnt FROM jadwal_pelajaran'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM tujuan_pembelajaran'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM agenda_harian'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM absensi_siswa'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM nilai_sumatif'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM nilai_asesmen_harian'),
        activePool.execute('SELECT COUNT(*) AS cnt FROM nilai_rapor'),
      ]);
      return {
        status: 200,
        payload: {
          configured: true,
          connected: true,
          mode: 'direct-mysql',
          database: cfg.database,
          counts: {
            jadwal: Number(cJadwal?.[0]?.cnt || 0),
            tp: Number(cTp?.[0]?.cnt || 0),
            agenda: Number(cAgenda?.[0]?.cnt || 0),
            absensi: Number(cAbsensi?.[0]?.cnt || 0),
            sumatif: Number(cSumatif?.[0]?.cnt || 0),
            asesmenHarian: Number(cAh?.[0]?.cnt || 0),
            rapor: Number(cRapor?.[0]?.cnt || 0),
          },
        },
      };
    } catch (err) {
      const mapped = formatDbError(err);
      return {
        status: 200,
        payload: {
          configured: true,
          connected: false,
          mode: 'direct-mysql',
          error: mapped.message,
          code: mapped.code,
        },
      };
    }
  }

  // 2. GET /api/administrasi -> list all 7 tables
  if (cleanMethod === 'GET' && cleanPath === '') {
    if (!isMysqlConfigured()) {
      return {
        status: 200,
        payload: {
          configured: false,
          jadwal: [],
          tp: [],
          agenda: [],
          absensi: [],
          sumatif: [],
          asesmenHarian: [],
          rapor: [],
        },
      };
    }

    if (isPhpBridgeConfigured()) {
      try {
        const res = await callPhpBridge('administrasi_list', {});
        if (res.status < 200 || res.status >= 300) {
          const rawErr = String(res.payload?.error || '');
          return {
            status: res.status,
            payload: {
              configured: true,
              jadwal: [],
              tp: [],
              agenda: [],
              absensi: [],
              sumatif: [],
              asesmenHarian: [],
              rapor: [],
              error: rawErr.toLowerCase().includes('action tidak dikenal')
                ? 'File soal_api.php di cPanel masih versi lama. Upload ulang database/soal_api.php terbaru ke cPanel.'
                : rawErr || 'Gagal memuat data Administrasi Pembelajaran dari PHP Bridge.',
            },
          };
        }
        return {
          status: 200,
          payload: {
            configured: true,
            jadwal: Array.isArray(res.payload?.jadwal) ? res.payload.jadwal : [],
            tp: Array.isArray(res.payload?.tp) ? res.payload.tp : [],
            agenda: Array.isArray(res.payload?.agenda) ? res.payload.agenda : [],
            absensi: Array.isArray(res.payload?.absensi) ? res.payload.absensi : [],
            sumatif: Array.isArray(res.payload?.sumatif) ? res.payload.sumatif : [],
            asesmenHarian: Array.isArray(res.payload?.asesmenHarian) ? res.payload.asesmenHarian : [],
            rapor: Array.isArray(res.payload?.rapor) ? res.payload.rapor : [],
          },
        };
      } catch (err) {
        return {
          status: 502,
          payload: {
            configured: true,
            jadwal: [],
            tp: [],
            agenda: [],
            absensi: [],
            sumatif: [],
            asesmenHarian: [],
            rapor: [],
            error: err?.message || 'Gagal menghubungi PHP Bridge.',
          },
        };
      }
    }

    try {
      const activePool = await ensureAdministrasiSchema();
      const [
        [jadwalRows],
        [tpRows],
        [agendaRows],
        [absensiRows],
        [sumatifRows],
        [ahRows],
        [raporRows],
      ] = await Promise.all([
        activePool.execute('SELECT * FROM jadwal_pelajaran'),
        activePool.execute('SELECT * FROM tujuan_pembelajaran'),
        activePool.execute('SELECT * FROM agenda_harian'),
        activePool.execute('SELECT * FROM absensi_siswa'),
        activePool.execute('SELECT * FROM nilai_sumatif'),
        activePool.execute('SELECT * FROM nilai_asesmen_harian'),
        activePool.execute('SELECT * FROM nilai_rapor'),
      ]);
      return {
        status: 200,
        payload: {
          configured: true,
          jadwal: Array.isArray(jadwalRows) ? jadwalRows.map(mapJadwalRow) : [],
          tp: Array.isArray(tpRows) ? tpRows.map(mapTpRow) : [],
          agenda: Array.isArray(agendaRows) ? agendaRows.map(mapAgendaRow) : [],
          absensi: Array.isArray(absensiRows) ? absensiRows.map(mapAbsensiRow) : [],
          sumatif: Array.isArray(sumatifRows) ? sumatifRows.map(mapSumatifRow) : [],
          asesmenHarian: Array.isArray(ahRows) ? ahRows.map(mapAsesmenHarianRow) : [],
          rapor: Array.isArray(raporRows) ? raporRows.map(mapRaporRow) : [],
        },
      };
    } catch (err) {
      const mapped = formatDbError(err);
      return {
        status: mapped.status,
        payload: {
          configured: true,
          jadwal: [],
          tp: [],
          agenda: [],
          absensi: [],
          sumatif: [],
          asesmenHarian: [],
          rapor: [],
          error: mapped.message,
          code: mapped.code,
        },
      };
    }
  }

  // 2B. POST /api/administrasi/sync-sumatif-score
  // Student auto-submit allows exactly 1 validated student score; Admin allows batch per-class sync.
  if (cleanMethod === 'POST' && cleanPath === 'sync-sumatif-score') {
    const isAdmin = await verifyAdminToken(authHeader);
    const rawEntries = Array.isArray(body?.entries)
      ? body.entries
      : body?.studentId
      ? [{ studentId: body.studentId, score: body.score }]
      : [];

    const validEntries = rawEntries
      .map((e) => ({
        studentId: String(e?.studentId || '').trim(),
        studentNis: String(e?.studentNis || '').trim(),
        studentName: String(e?.studentName || '').trim(),
        score: Number(e?.score),
        completedAt: String(e?.completedAt || '').trim(),
        forceActiveSubmit: Boolean(e?.forceActiveSubmit),
      }))
      .filter((e) => e.studentId !== '' && Number.isFinite(e.score));

    if (validEntries.length === 0) {
      return {
        status: 400,
        payload: { error: 'Data studentId dan nilai (0-100) wajib diisi.' },
      };
    }
    if (!isAdmin && validEntries.length !== 1) {
      return {
        status: 401,
        payload: {
          error: 'Sesi admin MySQL belum terverifikasi untuk sinkronisasi massal.',
          code: 'ADMIN_UNAUTHORIZED',
        },
      };
    }
    if (validEntries.length > 500) {
      return { status: 400, payload: { error: 'Maksimal 500 entri per sinkronisasi.' } };
    }

    const kelas = String(body?.kelas || '').trim();
    const tpId = String(body?.tpId || '').trim();
    const tpKode = String(body?.tpKode || '').trim();
    if (!kelas || (!tpId && !tpKode)) {
      return {
        status: 400,
        payload: { error: 'Parameter kelas dan TP (tpId atau tpKode) wajib diisi untuk sinkronisasi.' },
      };
    }

    if (!isMysqlConfigured()) {
      return {
        status: 503,
        payload: {
          error: 'Database MySQL (nesj8697_digilab) belum dikonfigurasi.',
          code: 'MYSQL_NOT_CONFIGURED',
        },
      };
    }

    const syncPayload = {
      tahunPelajaran: normalizeTa(body?.tahunPelajaran),
      semester: normalizeSemester(body?.semester),
      kelas,
      tpId,
      tpKode: String(body?.tpKode || '').trim(),
      targetKind:
        body?.targetKind === 'praktikum'
          ? 'praktikum'
          : body?.targetKind === 'sumatif'
          ? 'sumatif'
          : undefined,
      soalSetTitle: String(body?.soalSetTitle || '').trim(),
      overwriteMode:
        body?.overwriteMode === 'latest' || body?.overwriteMode === 'fill_empty'
          ? body.overwriteMode
          : 'highest',
      entries: validEntries,
      isAdmin,
    };

    if (isPhpBridgeConfigured()) {
      try {
        return await callPhpBridge('administrasi_sync_sumatif_score', syncPayload);
      } catch (err) {
        return {
          status: 502,
          payload: { error: err?.message || 'Gagal menghubungi PHP Bridge.' },
        };
      }
    }

    try {
      const activePool = await ensureAdministrasiSchema();
      return await syncSumatifScoreInMysql(activePool, syncPayload);
    } catch (err) {
      const mapped = formatDbError(err);
      return {
        status: mapped.status,
        payload: { error: mapped.message, code: mapped.code },
      };
    }
  }

  // 2C. POST /api/administrasi/sync-asesmen-harian-score
  // Student auto-submit allows 1 validated student score; Admin allows batch per-agenda sync.
  if (cleanMethod === 'POST' && cleanPath === 'sync-asesmen-harian-score') {
    const isAdmin = await verifyAdminToken(authHeader);
    const rawEntries = Array.isArray(body?.entries)
      ? body.entries
      : body?.studentId
      ? [{ studentId: body.studentId, studentNis: body.studentNis, score: body.score }]
      : [];

    const validEntries = rawEntries
      .map((e) => ({
        studentId: String(e?.studentId || '').trim(),
        studentNis: String(e?.studentNis || '').trim(),
        studentName: String(e?.studentName || '').trim(),
        score: Number(e?.score),
        completedAt: String(e?.completedAt || '').trim(),
        forceActiveSubmit: Boolean(e?.forceActiveSubmit),
      }))
      .filter((e) => e.studentId !== '' && Number.isFinite(e.score));

    if (validEntries.length === 0) {
      return {
        status: 400,
        payload: { error: 'Data studentId dan nilai (0-100) wajib diisi.' },
      };
    }
    if (!isAdmin && validEntries.length !== 1) {
      return {
        status: 401,
        payload: {
          error: 'Sesi admin MySQL belum terverifikasi untuk sinkronisasi massal.',
          code: 'ADMIN_UNAUTHORIZED',
        },
      };
    }
    if (validEntries.length > 500) {
      return { status: 400, payload: { error: 'Maksimal 500 entri per sinkronisasi.' } };
    }

    const agendaId = String(body?.agendaId || '').trim();
    if (!agendaId) {
      return {
        status: 400,
        payload: { error: 'Parameter agendaId wajib diisi untuk sinkronisasi Asesmen Harian.' },
      };
    }

    if (!isMysqlConfigured()) {
      return {
        status: 503,
        payload: {
          error: 'Database MySQL (nesj8697_digilab) belum dikonfigurasi.',
          code: 'MYSQL_NOT_CONFIGURED',
        },
      };
    }

    const syncPayload = {
      agendaId,
      tahunPelajaran: normalizeTa(body?.tahunPelajaran),
      semester: normalizeSemester(body?.semester),
      kelas: String(body?.kelas || '').trim(),
      tanggal: String(body?.tanggal || '').trim(),
      materi: String(body?.materi || '').trim(),
      tpId: String(body?.tpId || '').trim(),
      tpKode: String(body?.tpKode || '').trim(),
      overwriteMode:
        body?.overwriteMode === 'latest' || body?.overwriteMode === 'fill_empty'
          ? body.overwriteMode
          : 'highest',
      entries: validEntries,
      isAdmin,
    };

    if (isPhpBridgeConfigured()) {
      try {
        return await callPhpBridge('administrasi_sync_asesmen_harian_score', syncPayload);
      } catch (err) {
        return {
          status: 502,
          payload: { error: err?.message || 'Gagal menghubungi PHP Bridge.' },
        };
      }
    }

    try {
      const activePool = await ensureAdministrasiSchema();
      return await syncAsesmenHarianScoreInMysql(activePool, syncPayload);
    } catch (err) {
      const mapped = formatDbError(err);
      return {
        status: mapped.status,
        payload: { error: mapped.message, code: mapped.code },
      };
    }
  }

  // All admin write routes require verified Admin Bearer token
  if (!(await verifyAdminToken(authHeader))) {
    return {
      status: 401,
      payload: {
        error: 'Sesi admin MySQL belum terverifikasi. Masukkan passcode admin untuk menyimpan ke database nesj8697_digilab.',
        code: 'ADMIN_UNAUTHORIZED',
      },
    };
  }

  if (!isMysqlConfigured()) {
    return {
      status: 503,
      payload: {
        error: 'Database MySQL (nesj8697_digilab) belum dikonfigurasi.',
        code: 'MYSQL_NOT_CONFIGURED',
      },
    };
  }

  // Delegate admin writes to PHP Bridge if configured
  if (isPhpBridgeConfigured()) {
    try {
      if (cleanMethod === 'POST' && cleanPath === 'upsert') {
        return await callPhpBridge('administrasi_upsert', body || {});
      }
      if (cleanMethod === 'POST' && cleanPath === 'batch') {
        return await callPhpBridge('administrasi_batch', body || {});
      }
      if (cleanMethod === 'POST' && cleanPath === 'delete') {
        return await callPhpBridge('administrasi_delete', body || {});
      }
      if (cleanMethod === 'POST' && cleanPath === 'bulk') {
        return await callPhpBridge('administrasi_bulk', body || {});
      }
      return { status: 404, payload: { error: 'Endpoint Administrasi Pembelajaran tidak ditemukan.' } };
    } catch (err) {
      return {
        status: 502,
        payload: { error: err?.message || 'Gagal menghubungi PHP Bridge.' },
      };
    }
  }

  // Direct MySQL Admin Writes
  try {
    const activePool = await ensureAdministrasiSchema();
    const now = new Date().toISOString();

    if (cleanMethod === 'POST' && cleanPath === 'upsert') {
      const entity = String(body?.entity || '').trim();
      if (!ENTITY_CONFIG[entity]) {
        return { status: 400, payload: { error: 'Parameter entity tidak valid.' } };
      }
      const conn = await activePool.getConnection();
      let saved;
      try {
        await conn.beginTransaction();
        saved = await upsertSingleEntityInConn(conn, entity, body?.item || {}, body?.id, now);
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
      return { status: 200, payload: { ok: true, id: saved.id, item: saved.item } };
    }

    if (cleanMethod === 'POST' && cleanPath === 'batch') {
      const operations = Array.isArray(body?.operations) ? body.operations : [];
      if (operations.length === 0) {
        return { status: 400, payload: { error: 'Daftar operasi batch tidak boleh kosong.' } };
      }
      const conn = await activePool.getConnection();
      const results = [];
      try {
        await conn.beginTransaction();
        for (const op of operations) {
          const action = String(op?.action || 'upsert').toLowerCase();
          const entity = String(op?.entity || '').trim();
          const cfgEnt = ENTITY_CONFIG[entity];
          if (!cfgEnt) {
            throw new Error(`Entitas batch tidak valid: ${entity}`);
          }
          if (action === 'delete') {
            const delId = String(op?.id || '').trim();
            if (delId) {
              await conn.execute(`DELETE FROM \`${cfgEnt.table}\` WHERE id = ?`, [delId]);
              results.push({ entity, action: 'delete', id: delId });
            }
          } else {
            const saved = await upsertSingleEntityInConn(conn, entity, op?.item || {}, op?.id, now);
            results.push({ entity, action: 'upsert', id: saved.id, item: saved.item });
          }
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
      return { status: 200, payload: { ok: true, results } };
    }

    if (cleanMethod === 'POST' && cleanPath === 'delete') {
      const entity = String(body?.entity || '').trim();
      const id = String(body?.id || '').trim();
      const cfgEnt = ENTITY_CONFIG[entity];
      if (!cfgEnt || !id) {
        return { status: 400, payload: { error: 'Parameter entity dan id wajib diisi.' } };
      }
      await activePool.execute(`DELETE FROM \`${cfgEnt.table}\` WHERE id = ?`, [id]);
      return { status: 200, payload: { ok: true, id } };
    }

    if (cleanMethod === 'POST' && cleanPath === 'bulk') {
      const entityMap = [
        ['jadwal', body?.jadwal],
        ['tp', body?.tp],
        ['agenda', body?.agenda],
        ['absensi', body?.absensi],
        ['sumatif', body?.sumatif],
        ['asesmen_harian', body?.asesmenHarian],
        ['rapor', body?.rapor],
      ];
      const conn = await activePool.getConnection();
      const processed = {
        jadwal: 0,
        tp: 0,
        agenda: 0,
        absensi: 0,
        sumatif: 0,
        asesmenHarian: 0,
        rapor: 0,
      };
      try {
        await conn.beginTransaction();
        for (const [ent, list] of entityMap) {
          if (!Array.isArray(list)) continue;
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            await upsertSingleEntityInConn(conn, ent, item, item.id, now);
            const statKey = ent === 'asesmen_harian' ? 'asesmenHarian' : ent;
            processed[statKey]++;
          }
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
      return { status: 201, payload: { ok: true, processed } };
    }

    return { status: 404, payload: { error: 'Endpoint Administrasi Pembelajaran tidak ditemukan.' } };
  } catch (err) {
    const mapped = formatDbError(err);
    return {
      status: mapped.status,
      payload: { error: mapped.message, code: mapped.code },
    };
  }
}
