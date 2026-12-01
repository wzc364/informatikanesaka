<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$configPath = __DIR__ . '/soal_config.php';
if (!file_exists($configPath)) {
    http_response_code(500);
    echo json_encode([
        'error' => 'File soal_config.php belum ditemukan di folder yang sama dengan soal_api.php.'
    ]);
    exit;
}

$cfg = require $configPath;
if (!is_array($cfg)) {
    http_response_code(500);
    echo json_encode(['error' => 'Format soal_config.php tidak valid.']);
    exit;
}

$rawBody = file_get_contents('php://input');
$body = $rawBody ? json_decode($rawBody, true) : [];
if (!is_array($body)) {
    $body = [];
}

$expectedKey = trim((string)($cfg['api_key'] ?? ''));
$providedKey = '';
if (isset($_SERVER['HTTP_X_API_KEY'])) {
    $providedKey = trim((string)$_SERVER['HTTP_X_API_KEY']);
} elseif (function_exists('getallheaders')) {
    $headers = getallheaders();
    foreach ($headers as $k => $v) {
        if (strtolower((string)$k) === 'x-api-key') {
            $providedKey = trim((string)$v);
            break;
        }
    }
}
if ($providedKey === '' && isset($body['apiKey'])) {
    $providedKey = trim((string)$body['apiKey']);
}

if ($expectedKey === '' || $expectedKey === 'GANTI_DENGAN_API_KEY_RAHASIA_ANDA' || $providedKey === '' || !hash_equals($expectedKey, $providedKey)) {
    http_response_code(401);
    echo json_encode(['error' => 'Akses ditolak: api_key tidak cocok dengan soal_config.php.']);
    exit;
}

try {
    $host = (string)($cfg['host'] ?? 'localhost');
    $port = (int)($cfg['port'] ?? 3306);
    $dbname = (string)($cfg['database'] ?? '');
    $user = (string)($cfg['username'] ?? '');
    $pass = (string)($cfg['password'] ?? '');

    $dsn = "mysql:host={$host};port={$port};dbname={$dbname};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => 'Koneksi PHP ke MySQL lokal gagal. Periksa soal_config.php.']);
    exit;
}

function safeJsonDecodePhp($raw, $fallback = []) {
    if (!is_string($raw) || trim($raw) === '') {
        return $fallback;
    }
    $dec = json_decode($raw, true);
    return is_array($dec) ? $dec : $fallback;
}

function ensureTables(PDO $pdo): void {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `soal_sets` (
            `id` VARCHAR(100) NOT NULL,
            `title` VARCHAR(255) NOT NULL,
            `description` TEXT NULL,
            `kelas` VARCHAR(100) NOT NULL DEFAULT 'Semua Kelas',
            `is_active` TINYINT(1) NOT NULL DEFAULT 1,
            `is_full_screen` TINYINT(1) NOT NULL DEFAULT 0,
            `is_score_visible` TINYINT(1) NOT NULL DEFAULT 1,
            `timer_mode` VARCHAR(32) NOT NULL DEFAULT 'per_judul',
            `title_timer_seconds` INT NOT NULL DEFAULT 900,
            `default_question_timer_seconds` INT NOT NULL DEFAULT 30,
            `shuffle_questions` TINYINT(1) NOT NULL DEFAULT 0,
            `max_attempts` INT NOT NULL DEFAULT 1,
            `passing_score` INT NULL,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_soal_sets_active` (`is_active`),
            INDEX `idx_soal_sets_updated` (`updated_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $hasMaxAttempts = $pdo->query("SHOW COLUMNS FROM `soal_sets` LIKE 'max_attempts'")->fetch();
    if (!$hasMaxAttempts) {
        $pdo->exec("ALTER TABLE `soal_sets` ADD COLUMN `max_attempts` INT NOT NULL DEFAULT 1 AFTER `shuffle_questions`");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `soal_questions` (
            `id` VARCHAR(100) NOT NULL,
            `set_id` VARCHAR(100) NOT NULL,
            `sort_order` INT NOT NULL DEFAULT 0,
            `is_active` TINYINT(1) NOT NULL DEFAULT 1,
            `question_text` LONGTEXT NOT NULL,
            `question_image` LONGTEXT NULL,
            `options_json` LONGTEXT NOT NULL,
            `correct_answer` TINYINT NOT NULL DEFAULT 0,
            `timer_seconds` INT NOT NULL DEFAULT 30,
            `explanation` LONGTEXT NULL,
            `points` INT NULL,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_soal_questions_set_order` (`set_id`, `sort_order`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `soal_admin_config` (
            `config_key` VARCHAR(100) NOT NULL,
            `config_value` TEXT NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`config_key`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `classes` (
            `id` VARCHAR(120) NOT NULL,
            `nama_kelas` VARCHAR(100) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            UNIQUE KEY `uq_classes_nama_ta` (`nama_kelas`, `tahun_pelajaran`),
            INDEX `idx_classes_tahun` (`tahun_pelajaran`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `students` (
            `id` VARCHAR(120) NOT NULL,
            `nis` VARCHAR(64) NOT NULL DEFAULT '',
            `nama` VARCHAR(255) NOT NULL,
            `jenis_kelamin` VARCHAR(16) NOT NULL DEFAULT 'L',
            `kelas` VARCHAR(100) NOT NULL,
            `class_id` VARCHAR(120) NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `avatar_url` LONGTEXT NULL,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_students_nis_ta` (`nis`, `tahun_pelajaran`),
            INDEX `idx_students_kelas_ta` (`kelas`, `tahun_pelajaran`),
            INDEX `idx_students_class_id` (`class_id`),
            CONSTRAINT `fk_students_class`
                FOREIGN KEY (`class_id`) REFERENCES `classes` (`id`)
                ON DELETE SET NULL
                ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `jadwal_pelajaran` (
            `id` VARCHAR(120) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `kelas` VARCHAR(100) NOT NULL,
            `hari` VARCHAR(16) NOT NULL,
            `jam_ke` VARCHAR(32) NOT NULL,
            `waktu_mulai` VARCHAR(16) NOT NULL DEFAULT '',
            `waktu_selesai` VARCHAR(16) NOT NULL DEFAULT '',
            `mata_pelajaran` VARCHAR(255) NOT NULL,
            `topik` VARCHAR(255) NULL,
            `guru` VARCHAR(255) NULL,
            `ruang` VARCHAR(100) NULL,
            `is_break` TINYINT(1) NOT NULL DEFAULT 0,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_jadwal_ta_sem_kelas` (`tahun_pelajaran`, `semester`, `kelas`),
            INDEX `idx_jadwal_hari` (`hari`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `tujuan_pembelajaran` (
            `id` VARCHAR(120) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `kode_tp` VARCHAR(64) NOT NULL,
            `kelas` VARCHAR(100) NOT NULL,
            `elemen` VARCHAR(255) NOT NULL,
            `materi_id` VARCHAR(120) NULL,
            `deskripsi` LONGTEXT NOT NULL,
            `indikator` LONGTEXT NULL,
            `kkm` INT NOT NULL DEFAULT 75,
            `is_sumatif` TINYINT(1) NOT NULL DEFAULT 0,
            `is_praktikum` TINYINT(1) NOT NULL DEFAULT 0,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_tp_ta_kode` (`tahun_pelajaran`, `kode_tp`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `agenda_harian` (
            `id` VARCHAR(120) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `tanggal` VARCHAR(20) NOT NULL,
            `kelas` VARCHAR(100) NOT NULL DEFAULT '',
            `pertemuan_ke` VARCHAR(32) NOT NULL DEFAULT '1',
            `jadwal_id` VARCHAR(120) NULL,
            `hari` VARCHAR(24) NULL,
            `jam_ke` VARCHAR(32) NULL,
            `waktu_mulai` VARCHAR(16) NULL,
            `waktu_selesai` VARCHAR(16) NULL,
            `mata_pelajaran` VARCHAR(255) NULL,
            `jenis_kegiatan` VARCHAR(100) NULL,
            `attendance_mode` VARCHAR(32) NULL,
            `tp_id` VARCHAR(120) NULL,
            `tp_kode` VARCHAR(64) NULL,
            `materi` LONGTEXT NOT NULL,
            `kegiatan` LONGTEXT NOT NULL,
            `catatan` LONGTEXT NULL,
            `hadir_count` INT NOT NULL DEFAULT 0,
            `sakit_count` INT NOT NULL DEFAULT 0,
            `izin_count` INT NOT NULL DEFAULT 0,
            `alpa_count` INT NOT NULL DEFAULT 0,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_agenda_ta_sem_tgl_kls` (`tahun_pelajaran`, `semester`, `tanggal`, `kelas`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `absensi_siswa` (
            `id` VARCHAR(180) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `tanggal` VARCHAR(20) NOT NULL,
            `kelas` VARCHAR(100) NOT NULL,
            `agenda_id` VARCHAR(120) NULL,
            `pertemuan_ke` VARCHAR(32) NULL,
            `jam_ke` VARCHAR(32) NULL,
            `materi` LONGTEXT NULL,
            `entries_json` LONGTEXT NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_absensi_agenda` (`agenda_id`),
            INDEX `idx_absensi_ta_sem_tgl_kls` (`tahun_pelajaran`, `semester`, `tanggal`, `kelas`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `nilai_sumatif` (
            `id` VARCHAR(180) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `kelas` VARCHAR(100) NOT NULL,
            `judul` VARCHAR(255) NOT NULL,
            `jenis` VARCHAR(64) NOT NULL,
            `tanggal` VARCHAR(20) NOT NULL,
            `tp_id` VARCHAR(120) NULL,
            `tp_kode` VARCHAR(64) NULL,
            `bobot` DOUBLE NOT NULL DEFAULT 1,
            `scores_json` LONGTEXT NOT NULL,
            `notes_json` LONGTEXT NULL,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_sumatif_ta_sem_kls` (`tahun_pelajaran`, `semester`, `kelas`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `nilai_asesmen_harian` (
            `id` VARCHAR(180) NOT NULL,
            `agenda_id` VARCHAR(120) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `kelas` VARCHAR(100) NOT NULL,
            `tanggal` VARCHAR(20) NOT NULL,
            `materi` LONGTEXT NOT NULL,
            `tp_id` VARCHAR(120) NULL,
            `tp_kode` VARCHAR(64) NULL,
            `scores_json` LONGTEXT NOT NULL,
            `notes_json` LONGTEXT NULL,
            `created_at` VARCHAR(40) NOT NULL,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_ah_agenda` (`agenda_id`),
            INDEX `idx_ah_ta_sem_kls` (`tahun_pelajaran`, `semester`, `kelas`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `nilai_rapor` (
            `id` VARCHAR(180) NOT NULL,
            `tahun_pelajaran` VARCHAR(32) NOT NULL DEFAULT '2025/2026',
            `semester` VARCHAR(16) NOT NULL DEFAULT 'Ganjil',
            `student_id` VARCHAR(120) NOT NULL,
            `student_nis` VARCHAR(64) NOT NULL DEFAULT '',
            `student_name` VARCHAR(255) NOT NULL,
            `kelas` VARCHAR(100) NOT NULL,
            `nilai_formatif` DOUBLE NOT NULL DEFAULT 0,
            `nilai_sumatif` DOUBLE NOT NULL DEFAULT 0,
            `nilai_proyek` DOUBLE NOT NULL DEFAULT 0,
            `nilai_sumatif_tp` DOUBLE NULL,
            `nilai_praktikum_tp` DOUBLE NULL,
            `nilai_sumatif_akhir` DOUBLE NULL,
            `nilai_akhir` DOUBLE NOT NULL DEFAULT 0,
            `predikat` VARCHAR(4) NOT NULL DEFAULT 'D',
            `capaian_kompetensi` LONGTEXT NOT NULL,
            `catatan_guru` LONGTEXT NULL,
            `is_finalized` TINYINT(1) NOT NULL DEFAULT 0,
            `updated_at` VARCHAR(40) NOT NULL,
            PRIMARY KEY (`id`),
            INDEX `idx_rapor_ta_sem_kls` (`tahun_pelajaran`, `semester`, `kelas`),
            INDEX `idx_rapor_student` (`student_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
}

function slugifyPartPhp(string $raw): string {
    $clean = strtolower(trim($raw));
    $clean = preg_replace('/[^a-z0-9]+/', '_', $clean);
    $clean = trim((string)$clean, '_');
    return $clean !== '' ? $clean : 'default';
}

function buildClassIdPhp(string $kelas, string $ta): string {
    return 'cls_' . slugifyPartPhp($ta) . '_' . slugifyPartPhp($kelas);
}

function normalizeJkPhp($raw): string {
    $val = strtoupper(trim((string)$raw));
    return strpos($val, 'P') === 0 ? 'P' : 'L';
}

function normalizeTaPhp($raw): string {
    $clean = trim((string)$raw);
    return $clean !== '' ? $clean : '2025/2026';
}

function mapStudentRowPhp(array $row): array {
    $ta = normalizeTaPhp($row['tahun_pelajaran'] ?? '');
    $res = [
        'id' => (string)$row['id'],
        'nis' => (string)($row['nis'] ?? ''),
        'nama' => (string)($row['nama'] ?? ''),
        'jenisKelamin' => normalizeJkPhp($row['jenis_kelamin'] ?? 'L'),
        'kelas' => (string)($row['kelas'] ?? ''),
        'classId' => !empty($row['class_id']) ? (string)$row['class_id'] : buildClassIdPhp((string)($row['kelas'] ?? ''), $ta),
        'tahunPelajaran' => $ta,
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
    if (!empty($row['avatar_url'])) {
        $res['avatarUrl'] = (string)$row['avatar_url'];
    }
    return $res;
}

function mapClassRowPhp(array $row): array {
    return [
        'id' => (string)$row['id'],
        'namaKelas' => (string)($row['nama_kelas'] ?? ''),
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function upsertClassPhp(PDO $pdo, string $kelas, string $ta, string $now): ?string {
    $cleanKelas = trim($kelas);
    $cleanTa = normalizeTaPhp($ta);
    if ($cleanKelas === '') return null;
    $classId = buildClassIdPhp($cleanKelas, $cleanTa);
    $stmt = $pdo->prepare('INSERT INTO classes (id, nama_kelas, tahun_pelajaran, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)');
    $stmt->execute([$classId, $cleanKelas, $cleanTa, $now, $now]);
    $q = $pdo->prepare('SELECT id FROM classes WHERE nama_kelas = ? AND tahun_pelajaran = ? LIMIT 1');
    $q->execute([$cleanKelas, $cleanTa]);
    $row = $q->fetch();
    return $row ? (string)$row['id'] : $classId;
}

function pruneEmptyClassesPhp(PDO $pdo): void {
    $pdo->exec('DELETE FROM classes WHERE id NOT IN (SELECT DISTINCT class_id FROM students WHERE class_id IS NOT NULL)');
}

function normalizeSemesterPhp($raw): string {
    return trim((string)$raw) === 'Genap' ? 'Genap' : 'Ganjil';
}

function decodeJsonObjectPhp($raw) {
    if (is_array($raw)) {
        return count($raw) === 0 ? new stdClass() : $raw;
    }
    if (is_object($raw)) {
        return $raw;
    }
    if (is_string($raw) && trim($raw) !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return count($decoded) === 0 ? new stdClass() : $decoded;
        }
    }
    return new stdClass();
}

function encodeJsonObjectPhp($raw): string {
    if (is_string($raw) && trim($raw) !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return count($decoded) === 0 ? '{}' : (json_encode($decoded, JSON_UNESCAPED_UNICODE) ?: '{}');
        }
    }
    if (is_array($raw)) {
        return count($raw) === 0 ? '{}' : (json_encode($raw, JSON_UNESCAPED_UNICODE) ?: '{}');
    }
    if (is_object($raw)) {
        return json_encode($raw, JSON_UNESCAPED_UNICODE) ?: '{}';
    }
    return '{}';
}

function administrasiEntityTablePhp(string $entity): ?array {
    switch ($entity) {
        case 'jadwal': return ['table' => 'jadwal_pelajaran', 'prefix' => 'jdw'];
        case 'tp': return ['table' => 'tujuan_pembelajaran', 'prefix' => 'tp'];
        case 'agenda': return ['table' => 'agenda_harian', 'prefix' => 'agd'];
        case 'absensi': return ['table' => 'absensi_siswa', 'prefix' => 'abs'];
        case 'sumatif': return ['table' => 'nilai_sumatif', 'prefix' => 'sum'];
        case 'asesmen_harian': return ['table' => 'nilai_asesmen_harian', 'prefix' => 'ah'];
        case 'rapor': return ['table' => 'nilai_rapor', 'prefix' => 'rpr'];
        default: return null;
    }
}

function mapJadwalRowPhp(array $row): array {
    $res = [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'hari' => (string)($row['hari'] ?? 'Senin'),
        'jamKe' => (string)($row['jam_ke'] ?? '1'),
        'waktuMulai' => (string)($row['waktu_mulai'] ?? ''),
        'waktuSelesai' => (string)($row['waktu_selesai'] ?? ''),
        'mataPelajaran' => (string)($row['mata_pelajaran'] ?? ''),
        'isBreak' => ((int)($row['is_break'] ?? 0)) === 1,
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
    if (!empty($row['topik'])) $res['topik'] = (string)$row['topik'];
    if (!empty($row['guru'])) $res['guru'] = (string)$row['guru'];
    if (!empty($row['ruang'])) $res['ruang'] = (string)$row['ruang'];
    return $res;
}

function mapTpRowPhp(array $row): array {
    return [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'kodeTp' => (string)($row['kode_tp'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'elemen' => (string)($row['elemen'] ?? ''),
        'materiId' => (string)($row['materi_id'] ?? ''),
        'deskripsi' => (string)($row['deskripsi'] ?? ''),
        'indikator' => (string)($row['indikator'] ?? ''),
        'kkm' => (int)($row['kkm'] ?? 75),
        'isSumatif' => ((int)($row['is_sumatif'] ?? 0)) === 1,
        'isPraktikum' => ((int)($row['is_praktikum'] ?? 0)) === 1,
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function mapAgendaRowPhp(array $row): array {
    $res = [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'tanggal' => (string)($row['tanggal'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'pertemuanKe' => (string)($row['pertemuan_ke'] ?? ''),
        'jadwalId' => (string)($row['jadwal_id'] ?? ''),
        'hari' => (string)($row['hari'] ?? ''),
        'jamKe' => (string)($row['jam_ke'] ?? ''),
        'waktuMulai' => (string)($row['waktu_mulai'] ?? ''),
        'waktuSelesai' => (string)($row['waktu_selesai'] ?? ''),
        'mataPelajaran' => (string)($row['mata_pelajaran'] ?? ''),
        'jenisKegiatan' => (string)($row['jenis_kegiatan'] ?? ''),
        'tpId' => (string)($row['tp_id'] ?? ''),
        'tpKode' => (string)($row['tp_kode'] ?? ''),
        'materi' => (string)($row['materi'] ?? ''),
        'kegiatan' => (string)($row['kegiatan'] ?? ''),
        'catatan' => (string)($row['catatan'] ?? ''),
        'hadirCount' => (int)($row['hadir_count'] ?? 0),
        'sakitCount' => (int)($row['sakit_count'] ?? 0),
        'izinCount' => (int)($row['izin_count'] ?? 0),
        'alpaCount' => (int)($row['alpa_count'] ?? 0),
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
    if (!empty($row['attendance_mode'])) $res['attendanceMode'] = (string)$row['attendance_mode'];
    return $res;
}

function mapAbsensiRowPhp(array $row): array {
    return [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'tanggal' => (string)($row['tanggal'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'agendaId' => (string)($row['agenda_id'] ?? ''),
        'pertemuanKe' => (string)($row['pertemuan_ke'] ?? ''),
        'jamKe' => (string)($row['jam_ke'] ?? ''),
        'materi' => (string)($row['materi'] ?? ''),
        'entries' => decodeJsonObjectPhp($row['entries_json'] ?? '{}'),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function mapSumatifRowPhp(array $row): array {
    $bobot = (float)($row['bobot'] ?? 1);
    return [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'judul' => (string)($row['judul'] ?? ''),
        'jenis' => (string)($row['jenis'] ?? 'Sumatif Lingkup Materi'),
        'tanggal' => (string)($row['tanggal'] ?? ''),
        'tpId' => (string)($row['tp_id'] ?? ''),
        'tpKode' => (string)($row['tp_kode'] ?? ''),
        'bobot' => $bobot > 0 ? $bobot : 1,
        'scores' => decodeJsonObjectPhp($row['scores_json'] ?? '{}'),
        'notes' => decodeJsonObjectPhp($row['notes_json'] ?? '{}'),
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function mapAsesmenHarianRowPhp(array $row): array {
    return [
        'id' => (string)$row['id'],
        'agendaId' => (string)(!empty($row['agenda_id']) ? $row['agenda_id'] : $row['id']),
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'tanggal' => (string)($row['tanggal'] ?? ''),
        'materi' => (string)($row['materi'] ?? ''),
        'tpId' => (string)($row['tp_id'] ?? ''),
        'tpKode' => (string)($row['tp_kode'] ?? ''),
        'scores' => decodeJsonObjectPhp($row['scores_json'] ?? '{}'),
        'notes' => decodeJsonObjectPhp($row['notes_json'] ?? '{}'),
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function mapRaporRowPhp(array $row): array {
    return [
        'id' => (string)$row['id'],
        'tahunPelajaran' => normalizeTaPhp($row['tahun_pelajaran'] ?? ''),
        'semester' => normalizeSemesterPhp($row['semester'] ?? ''),
        'studentId' => (string)($row['student_id'] ?? ''),
        'studentNis' => (string)($row['student_nis'] ?? ''),
        'studentName' => (string)($row['student_name'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? ''),
        'nilaiFormatif' => (float)($row['nilai_formatif'] ?? 0),
        'nilaiSumatif' => (float)($row['nilai_sumatif'] ?? 0),
        'nilaiProyek' => (float)($row['nilai_proyek'] ?? 0),
        'nilaiSumatifTp' => $row['nilai_sumatif_tp'] !== null ? (float)$row['nilai_sumatif_tp'] : (float)($row['nilai_sumatif'] ?? 0),
        'nilaiPraktikumTp' => $row['nilai_praktikum_tp'] !== null ? (float)$row['nilai_praktikum_tp'] : (float)($row['nilai_proyek'] ?? 0),
        'nilaiSumatifAkhir' => $row['nilai_sumatif_akhir'] !== null ? (float)$row['nilai_sumatif_akhir'] : 0,
        'nilaiAkhir' => (float)($row['nilai_akhir'] ?? 0),
        'predikat' => (string)($row['predikat'] ?? 'D'),
        'capaianKompetensi' => (string)($row['capaian_kompetensi'] ?? ''),
        'catatanGuru' => (string)($row['catatan_guru'] ?? ''),
        'isFinalized' => ((int)($row['is_finalized'] ?? 0)) === 1,
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function mapAdministrasiRowPhp(string $entity, array $row): array {
    switch ($entity) {
        case 'jadwal': return mapJadwalRowPhp($row);
        case 'tp': return mapTpRowPhp($row);
        case 'agenda': return mapAgendaRowPhp($row);
        case 'absensi': return mapAbsensiRowPhp($row);
        case 'sumatif': return mapSumatifRowPhp($row);
        case 'asesmen_harian': return mapAsesmenHarianRowPhp($row);
        case 'rapor': return mapRaporRowPhp($row);
        default: return $row;
    }
}

function upsertAdministrasiPhp(PDO $pdo, string $entity, array $rawItem, ?string $explicitId, string $now): array {
    $cfgEnt = administrasiEntityTablePhp($entity);
    if (!$cfgEnt) {
        throw new RuntimeException("Entitas administrasi tidak valid: {$entity}");
    }
    $table = $cfgEnt['table'];
    $id = trim((string)($explicitId ?: ($rawItem['id'] ?? '')));
    if ($id === '') {
        $id = generateId($cfgEnt['prefix']);
    }

    $qExist = $pdo->prepare("SELECT * FROM `{$table}` WHERE id = ? LIMIT 1");
    $qExist->execute([$id]);
    $existRow = $qExist->fetch();
    $existing = $existRow ? mapAdministrasiRowPhp($entity, $existRow) : [];
    $merged = array_merge($existing, $rawItem);
    $merged['id'] = $id;

    $createdAt = trim((string)($merged['createdAt'] ?? $existing['createdAt'] ?? $now)) ?: $now;
    $updatedAt = trim((string)($merged['updatedAt'] ?? $now)) ?: $now;

    if ($entity === 'jadwal') {
        $pdo->prepare("INSERT INTO jadwal_pelajaran (id, tahun_pelajaran, semester, kelas, hari, jam_ke, waktu_mulai, waktu_selesai, mata_pelajaran, topik, guru, ruang, is_break, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), kelas=VALUES(kelas), hari=VALUES(hari), jam_ke=VALUES(jam_ke), waktu_mulai=VALUES(waktu_mulai), waktu_selesai=VALUES(waktu_selesai), mata_pelajaran=VALUES(mata_pelajaran), topik=VALUES(topik), guru=VALUES(guru), ruang=VALUES(ruang), is_break=VALUES(is_break), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['hari'] ?? 'Senin'),
                (string)($merged['jamKe'] ?? '1'),
                (string)($merged['waktuMulai'] ?? ''),
                (string)($merged['waktuSelesai'] ?? ''),
                (string)($merged['mataPelajaran'] ?? ''),
                !empty($merged['topik']) ? (string)$merged['topik'] : null,
                !empty($merged['guru']) ? (string)$merged['guru'] : null,
                !empty($merged['ruang']) ? (string)$merged['ruang'] : null,
                !empty($merged['isBreak']) ? 1 : 0,
                $createdAt,
                $updatedAt,
            ]);
    } elseif ($entity === 'tp') {
        $pdo->prepare("INSERT INTO tujuan_pembelajaran (id, tahun_pelajaran, kode_tp, kelas, elemen, materi_id, deskripsi, indikator, kkm, is_sumatif, is_praktikum, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), kode_tp=VALUES(kode_tp), kelas=VALUES(kelas), elemen=VALUES(elemen), materi_id=VALUES(materi_id), deskripsi=VALUES(deskripsi), indikator=VALUES(indikator), kkm=VALUES(kkm), is_sumatif=VALUES(is_sumatif), is_praktikum=VALUES(is_praktikum), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                (string)($merged['kodeTp'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['elemen'] ?? ''),
                (string)($merged['materiId'] ?? ''),
                (string)($merged['deskripsi'] ?? ''),
                (string)($merged['indikator'] ?? ''),
                (int)($merged['kkm'] ?? 75),
                !empty($merged['isSumatif']) ? 1 : 0,
                !empty($merged['isPraktikum']) ? 1 : 0,
                $createdAt,
                $updatedAt,
            ]);
    } elseif ($entity === 'agenda') {
        $pdo->prepare("INSERT INTO agenda_harian (id, tahun_pelajaran, semester, tanggal, kelas, pertemuan_ke, jadwal_id, hari, jam_ke, waktu_mulai, waktu_selesai, mata_pelajaran, jenis_kegiatan, attendance_mode, tp_id, tp_kode, materi, kegiatan, catatan, hadir_count, sakit_count, izin_count, alpa_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), tanggal=VALUES(tanggal), kelas=VALUES(kelas), pertemuan_ke=VALUES(pertemuan_ke), jadwal_id=VALUES(jadwal_id), hari=VALUES(hari), jam_ke=VALUES(jam_ke), waktu_mulai=VALUES(waktu_mulai), waktu_selesai=VALUES(waktu_selesai), mata_pelajaran=VALUES(mata_pelajaran), jenis_kegiatan=VALUES(jenis_kegiatan), attendance_mode=VALUES(attendance_mode), tp_id=VALUES(tp_id), tp_kode=VALUES(tp_kode), materi=VALUES(materi), kegiatan=VALUES(kegiatan), catatan=VALUES(catatan), hadir_count=VALUES(hadir_count), sakit_count=VALUES(sakit_count), izin_count=VALUES(izin_count), alpa_count=VALUES(alpa_count), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['tanggal'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['pertemuanKe'] ?? ''),
                (string)($merged['jadwalId'] ?? ''),
                (string)($merged['hari'] ?? ''),
                (string)($merged['jamKe'] ?? ''),
                (string)($merged['waktuMulai'] ?? ''),
                (string)($merged['waktuSelesai'] ?? ''),
                (string)($merged['mataPelajaran'] ?? ''),
                (string)($merged['jenisKegiatan'] ?? ''),
                !empty($merged['attendanceMode']) ? (string)$merged['attendanceMode'] : null,
                (string)($merged['tpId'] ?? ''),
                (string)($merged['tpKode'] ?? ''),
                (string)($merged['materi'] ?? ''),
                (string)($merged['kegiatan'] ?? ''),
                (string)($merged['catatan'] ?? ''),
                (int)($merged['hadirCount'] ?? 0),
                (int)($merged['sakitCount'] ?? 0),
                (int)($merged['izinCount'] ?? 0),
                (int)($merged['alpaCount'] ?? 0),
                $createdAt,
                $updatedAt,
            ]);
    } elseif ($entity === 'absensi') {
        $pdo->prepare("INSERT INTO absensi_siswa (id, tahun_pelajaran, semester, tanggal, kelas, agenda_id, pertemuan_ke, jam_ke, materi, entries_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), tanggal=VALUES(tanggal), kelas=VALUES(kelas), agenda_id=VALUES(agenda_id), pertemuan_ke=VALUES(pertemuan_ke), jam_ke=VALUES(jam_ke), materi=VALUES(materi), entries_json=VALUES(entries_json), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['tanggal'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['agendaId'] ?? ''),
                (string)($merged['pertemuanKe'] ?? ''),
                (string)($merged['jamKe'] ?? ''),
                (string)($merged['materi'] ?? ''),
                encodeJsonObjectPhp($merged['entries'] ?? []),
                $updatedAt,
            ]);
    } elseif ($entity === 'sumatif') {
        $bobot = (float)($merged['bobot'] ?? 1);
        $pdo->prepare("INSERT INTO nilai_sumatif (id, tahun_pelajaran, semester, kelas, judul, jenis, tanggal, tp_id, tp_kode, bobot, scores_json, notes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), kelas=VALUES(kelas), judul=VALUES(judul), jenis=VALUES(jenis), tanggal=VALUES(tanggal), tp_id=VALUES(tp_id), tp_kode=VALUES(tp_kode), bobot=VALUES(bobot), scores_json=VALUES(scores_json), notes_json=VALUES(notes_json), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['judul'] ?? ''),
                (string)($merged['jenis'] ?? 'Sumatif Lingkup Materi'),
                (string)($merged['tanggal'] ?? ''),
                (string)($merged['tpId'] ?? ''),
                (string)($merged['tpKode'] ?? ''),
                $bobot > 0 ? $bobot : 1,
                encodeJsonObjectPhp($merged['scores'] ?? []),
                encodeJsonObjectPhp($merged['notes'] ?? []),
                $createdAt,
                $updatedAt,
            ]);
    } elseif ($entity === 'asesmen_harian') {
        $pdo->prepare("INSERT INTO nilai_asesmen_harian (id, agenda_id, tahun_pelajaran, semester, kelas, tanggal, materi, tp_id, tp_kode, scores_json, notes_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE agenda_id=VALUES(agenda_id), tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), kelas=VALUES(kelas), tanggal=VALUES(tanggal), materi=VALUES(materi), tp_id=VALUES(tp_id), tp_kode=VALUES(tp_kode), scores_json=VALUES(scores_json), notes_json=VALUES(notes_json), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                (string)($merged['agendaId'] ?? $id),
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (string)($merged['tanggal'] ?? ''),
                (string)($merged['materi'] ?? ''),
                (string)($merged['tpId'] ?? ''),
                (string)($merged['tpKode'] ?? ''),
                encodeJsonObjectPhp($merged['scores'] ?? []),
                encodeJsonObjectPhp($merged['notes'] ?? []),
                $createdAt,
                $updatedAt,
            ]);
    } elseif ($entity === 'rapor') {
        $pdo->prepare("INSERT INTO nilai_rapor (id, tahun_pelajaran, semester, student_id, student_nis, student_name, kelas, nilai_formatif, nilai_sumatif, nilai_proyek, nilai_sumatif_tp, nilai_praktikum_tp, nilai_sumatif_akhir, nilai_akhir, predikat, capaian_kompetensi, catatan_guru, is_finalized, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tahun_pelajaran=VALUES(tahun_pelajaran), semester=VALUES(semester), student_id=VALUES(student_id), student_nis=VALUES(student_nis), student_name=VALUES(student_name), kelas=VALUES(kelas), nilai_formatif=VALUES(nilai_formatif), nilai_sumatif=VALUES(nilai_sumatif), nilai_proyek=VALUES(nilai_proyek), nilai_sumatif_tp=VALUES(nilai_sumatif_tp), nilai_praktikum_tp=VALUES(nilai_praktikum_tp), nilai_sumatif_akhir=VALUES(nilai_sumatif_akhir), nilai_akhir=VALUES(nilai_akhir), predikat=VALUES(predikat), capaian_kompetensi=VALUES(capaian_kompetensi), catatan_guru=VALUES(catatan_guru), is_finalized=VALUES(is_finalized), updated_at=VALUES(updated_at)")
            ->execute([
                $id,
                normalizeTaPhp($merged['tahunPelajaran'] ?? ''),
                normalizeSemesterPhp($merged['semester'] ?? ''),
                (string)($merged['studentId'] ?? ''),
                (string)($merged['studentNis'] ?? ''),
                (string)($merged['studentName'] ?? ''),
                (string)($merged['kelas'] ?? ''),
                (float)($merged['nilaiFormatif'] ?? 0),
                (float)($merged['nilaiSumatif'] ?? 0),
                (float)($merged['nilaiProyek'] ?? 0),
                array_key_exists('nilaiSumatifTp', $merged) ? (float)$merged['nilaiSumatifTp'] : (float)($merged['nilaiSumatif'] ?? 0),
                array_key_exists('nilaiPraktikumTp', $merged) ? (float)$merged['nilaiPraktikumTp'] : (float)($merged['nilaiProyek'] ?? 0),
                array_key_exists('nilaiSumatifAkhir', $merged) ? (float)$merged['nilaiSumatifAkhir'] : 0,
                (float)($merged['nilaiAkhir'] ?? 0),
                substr((string)($merged['predikat'] ?? 'D'), 0, 4),
                (string)($merged['capaianKompetensi'] ?? ''),
                (string)($merged['catatanGuru'] ?? ''),
                !empty($merged['isFinalized']) ? 1 : 0,
                $updatedAt,
            ]);
    }

    $qExist->execute([$id]);
    $saved = $qExist->fetch();
    return [
        'id' => $id,
        'item' => $saved ? mapAdministrasiRowPhp($entity, $saved) : $merged,
    ];
}

function generateId(string $prefix = 'soal'): string {
    return $prefix . '_' . bin2hex(random_bytes(8));
}

function nowIso(): string {
    return gmdate('Y-m-d\TH:i:s.000\Z');
}

function normalizeOptions($raw): array {
    if (is_string($raw)) {
        $decoded = json_decode($raw, true);
        $raw = is_array($decoded) ? $decoded : [];
    }
    $arr = is_array($raw) ? $raw : [];
    $out = [];
    for ($i = 0; $i < 4; $i++) {
        $item = isset($arr[$i]) && is_array($arr[$i]) ? $arr[$i] : [];
        $text = trim((string)($item['text'] ?? ''));
        $image = trim((string)($item['image'] ?? ''));
        $opt = ['text' => $text];
        if ($image !== '') {
            $opt['image'] = $image;
        }
        $out[] = $opt;
    }
    return $out;
}

function mapSetRow(array $row): array {
    $res = [
        'id' => (string)$row['id'],
        'title' => (string)($row['title'] ?? ''),
        'description' => (string)($row['description'] ?? ''),
        'kelas' => (string)($row['kelas'] ?? 'Semua Kelas'),
        'isActive' => ((int)($row['is_active'] ?? 1)) === 1,
        'isFullScreen' => ((int)($row['is_full_screen'] ?? 0)) === 1,
        'isScoreVisible' => ((int)($row['is_score_visible'] ?? 1)) === 1,
        'timerMode' => ($row['timer_mode'] ?? '') === 'per_soal' ? 'per_soal' : 'per_judul',
        'titleTimerSeconds' => (int)($row['title_timer_seconds'] ?? 900),
        'defaultQuestionTimerSeconds' => (int)($row['default_question_timer_seconds'] ?? 30),
        'shuffleQuestions' => ((int)($row['shuffle_questions'] ?? 0)) === 1,
        'shuffleOptions' => ((int)($row['shuffle_options'] ?? 0)) === 1,
        'maxAttempts' => array_key_exists('max_attempts', $row) && $row['max_attempts'] !== null ? max(0, (int)$row['max_attempts']) : 1,
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
    if ($row['passing_score'] !== null) {
        $res['passingScore'] = (int)$row['passing_score'];
    }
    return $res;
}

function mapQuestionRow(array $row): array {
    $res = [
        'id' => (string)$row['id'],
        'setId' => (string)$row['set_id'],
        'order' => (int)($row['sort_order'] ?? 0),
        'isActive' => ((int)($row['is_active'] ?? 1)) === 1,
        'questionText' => (string)($row['question_text'] ?? ''),
        'options' => normalizeOptions($row['options_json'] ?? '[]'),
        'correctAnswer' => max(0, min(3, (int)($row['correct_answer'] ?? 0))),
        'timerSeconds' => (int)($row['timer_seconds'] ?? 30),
        'createdAt' => (string)($row['created_at'] ?? ''),
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
    if (!empty($row['question_image'])) {
        $res['questionImage'] = (string)$row['question_image'];
    }
    if (!empty($row['explanation'])) {
        $res['explanation'] = (string)$row['explanation'];
    }
    if ($row['points'] !== null) {
        $res['points'] = (int)$row['points'];
    }
    return $res;
}

function seedDefaultOnce(PDO $pdo): void {
    $stmt = $pdo->prepare('SELECT config_value FROM soal_admin_config WHERE config_key = ? LIMIT 1');
    $stmt->execute(['seeded_pola_bilangan']);
    if ($stmt->fetch()) {
        return;
    }

    $count = (int)$pdo->query('SELECT COUNT(*) FROM soal_sets')->fetchColumn();
    $now = nowIso();
    if ($count === 0) {
        $defaultQuestions = [
            ['pb-q1', 'Suku ke-n dari barisan aritmetika 3, 7, 11, 15, ... adalah...', [['text' => '4n - 1'], ['text' => '4n + 1'], ['text' => '3n + 4'], ['text' => '4n + 3']], 0, 'Suku pertama a = 3, beda b = 4. Un = a + (n-1)b = 3 + 4n - 4 = 4n - 1.', 0],
            ['pb-q2', 'Diketahui barisan aritmetika 5, 8, 11, 14, ... Suku ke-10 dari barisan tersebut adalah...', [['text' => '29'], ['text' => '32'], ['text' => '35'], ['text' => '38']], 1, 'a = 5, b = 3. U10 = a + 9b = 5 + 9(3) = 5 + 27 = 32.', 1],
            ['pb-q3', 'Rumus suku ke-n untuk barisan geometri 2, 6, 18, 54, ... adalah...', [['text' => '2 × 3ⁿ'], ['text' => '3 × 2ⁿ⁻¹'], ['text' => '2 × 3ⁿ⁻¹'], ['text' => '6ⁿ⁻¹']], 2, 'Suku pertama a = 2, rasio r = 3. Un = a × rⁿ⁻¹ = 2 × 3ⁿ⁻¹.', 2],
            ['pb-q4', 'Suku ke-6 dari barisan geometri 1, 2, 4, 8, ... adalah...', [['text' => '16'], ['text' => '32'], ['text' => '64'], ['text' => '128']], 1, 'a = 1, r = 2. U6 = a × r⁵ = 1 × 2⁵ = 32.', 3],
            ['pb-q5', 'Diketahui deret aritmetika 2 + 5 + 8 + 11 + ... Jumlah 10 suku pertama adalah...', [['text' => '145'], ['text' => '150'], ['text' => '155'], ['text' => '160']], 2, 'a = 2, b = 3, n = 10. Sn = n/2 (2a + (n-1)b) = 10/2 (4 + 9(3)) = 5 (31) = 155.', 4],
            ['pb-q6', 'Suatu barisan aritmetika memiliki suku ke-4 = 14 dan suku ke-9 = 29. Suku ke-15 adalah...', [['text' => '41'], ['text' => '44'], ['text' => '47'], ['text' => '50']], 2, 'U9 - U4 = 5b => 29 - 14 = 15 => b = 3. U4 = a + 3b = 14 => a = 5. U15 = 5 + 14(3) = 47.', 5],
            ['pb-q7', 'Rasio dari barisan geometri 64, 32, 16, 8, ... adalah...', [['text' => '2'], ['text' => '1/2'], ['text' => '-2'], ['text' => '1/4']], 1, 'Rasio r = U2 / U1 = 32 / 64 = 1/2.', 6],
            ['pb-q8', 'Tiga suku berikutnya dari barisan bilangan 1, 3, 6, 10, 15, ... adalah...', [['text' => '18, 22, 27'], ['text' => '21, 28, 36'], ['text' => '20, 26, 33'], ['text' => '21, 27, 34']], 1, 'Ini barisan bilangan segitiga (+2, +3, +4, +5, +6, +7, +8). Suku berikutnya: 15+6=21, 21+7=28, 28+8=36.', 7],
            ['pb-q9', 'Suku ke-8 dari barisan geometri 3, 6, 12, 24, ... adalah...', [['text' => '192'], ['text' => '384'], ['text' => '768'], ['text' => '1536']], 1, 'a = 3, r = 2. U8 = 3 × 2⁷ = 3 × 128 = 384.', 8],
            ['pb-q10', 'Jika suku pertama barisan aritmetika adalah 7 dan bedanya 4, maka suku ke-20 adalah...', [['text' => '79'], ['text' => '83'], ['text' => '87'], ['text' => '91']], 1, 'a = 7, b = 4. U20 = 7 + 19(4) = 7 + 76 = 83.', 9],
            ['pb-q11', 'Amuba membelah diri menjadi 2 setiap 20 menit. Jika mula-mula ada 5 amuba, banyak amuba setelah 2 jam adalah...', [['text' => '160'], ['text' => '320'], ['text' => '640'], ['text' => '1280']], 1, '2 jam = 120 menit. Banyak pembelahan = 120 / 20 = 6 kali. U7 = 5 × 2⁶ = 5 × 64 = 320.', 10],
            ['pb-q12', 'Diketahui barisan bilangan kuadrat 1, 4, 9, 16, 25, ... Suku ke-13 barisan tersebut adalah...', [['text' => '144'], ['text' => '169'], ['text' => '196'], ['text' => '225']], 1, 'Rumus suku ke-n adalah Un = n². U13 = 13² = 169.', 11],
            ['pb-q13', 'Jumlah 6 suku pertama dari barisan geometri 3, 6, 12, 24, ... adalah...', [['text' => '93'], ['text' => '189'], ['text' => '378'], ['text' => '765']], 1, 'a = 3, r = 2. S6 = a(r⁶ - 1)/(r - 1) = 3(64 - 1)/(2 - 1) = 3(63) = 189.', 12],
            ['pb-q14', 'Suku kelima barisan aritmetika adalah 21 dan suku kesepuluh adalah 41. Beda barisan tersebut adalah...', [['text' => '3'], ['text' => '4'], ['text' => '5'], ['text' => '6']], 1, 'U10 - U5 = 5b => 41 - 21 = 20 => b = 4.', 13],
            ['pb-q15', 'Seutas tali dipotong menjadi 5 bagian membentuk barisan geometri. Jika potongan terpendek 3 cm dan terpanjang 768 cm, panjang tali semula adalah...', [['text' => '771 cm'], ['text' => '1023 cm'], ['text' => '1536 cm'], ['text' => '3069 cm']], 1, 'a = 3, U5 = 3r⁴ = 768 => r⁴ = 256 => r = 4. S5 = 3(1024 - 1)/3 = 1023 cm.', 14],
            ['pb-q16', 'Suku ke-n suatu barisan ditentukan oleh Un = 3n² - 2. Suku ke-7 dari barisan tersebut adalah...', [['text' => '145'], ['text' => '147'], ['text' => '150'], ['text' => '142']], 0, 'U7 = 3(7)² - 2 = 3(49) - 2 = 147 - 2 = 145.', 15],
            ['pb-q17', 'Suku ke-15 dari barisan aritmetika 50, 45, 40, 35, ... adalah...', [['text' => '-15'], ['text' => '-20'], ['text' => '-25'], ['text' => '20']], 1, 'a = 50, b = -5. U15 = 50 + 14(-5) = 50 - 70 = -20.', 16],
            ['pb-q18', 'Suatu gedung pertunjukan memiliki 15 baris kursi. Baris pertama berisi 20 kursi, baris kedua 24 kursi, baris ketiga 28 kursi, dan seterusnya. Jumlah seluruh kursi adalah...', [['text' => '680'], ['text' => '700'], ['text' => '720'], ['text' => '750']], 2, 'a = 20, b = 4, n = 15. S15 = 15/2 (40 + 56) = 7.5 (96) = 720.', 17],
            ['pb-q19', 'Suku tengah dari barisan aritmetika 3, 7, 11, ..., 99 adalah...', [['text' => '49'], ['text' => '51'], ['text' => '53'], ['text' => '55']], 1, 'Ut = (a + Un) / 2 = (3 + 99) / 2 = 102 / 2 = 51.', 18],
            ['pb-q20', 'Diketahui barisan geometri dengan U2 = 6 dan U5 = 162. Suku ke-4 dari barisan tersebut adalah...', [['text' => '18'], ['text' => '36'], ['text' => '54'], ['text' => '108']], 2, 'U5 / U2 = r³ = 162 / 6 = 27 => r = 3. U2 = 2a = 6 => a = 2. U4 = 2 × 3³ = 54.', 19],
        ];

        $pdo->beginTransaction();
        try {
            $insSet = $pdo->prepare(
                'INSERT INTO soal_sets (id, title, description, kelas, is_active, is_full_screen, is_score_visible, timer_mode, title_timer_seconds, default_question_timer_seconds, shuffle_questions, passing_score, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $insSet->execute([
                'pola-bilangan-20-soal',
                'Ujian Pola Bilangan Aritmetika & Geometri',
                '20 soal pilihan ganda tentang barisan dan deret aritmetika serta geometri. Skor 5 poin per soal, waktu pengerjaan 40 menit.',
                'Semua Kelas',
                1,
                1,
                1,
                'per_judul',
                2400,
                120,
                0,
                75,
                $now,
                $now,
            ]);

            $insQ = $pdo->prepare(
                'INSERT INTO soal_questions (id, set_id, sort_order, is_active, question_text, question_image, options_json, correct_answer, timer_seconds, explanation, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            foreach ($defaultQuestions as $dq) {
                $insQ->execute([
                    $dq[0],
                    'pola-bilangan-20-soal',
                    $dq[5],
                    1,
                    $dq[1],
                    '',
                    json_encode($dq[2], JSON_UNESCAPED_UNICODE),
                    $dq[3],
                    120,
                    $dq[4],
                    5,
                    $now,
                    $now,
                ]);
            }

            $pdo->prepare('INSERT IGNORE INTO soal_admin_config (config_key, config_value, updated_at) VALUES (?, ?, ?)')
                ->execute(['seeded_pola_bilangan', '1', $now]);
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    } else {
        $pdo->prepare('INSERT IGNORE INTO soal_admin_config (config_key, config_value, updated_at) VALUES (?, ?, ?)')
            ->execute(['seeded_pola_bilangan', '1', $now]);
    }
}

try {
    ensureTables($pdo);
    seedDefaultOnce($pdo);

    $action = (string)($body['action'] ?? ($_GET['action'] ?? 'list'));
    $now = nowIso();

    switch ($action) {
        case 'health': {
            $pdo->query('SELECT 1');
            echo json_encode(['configured' => true, 'connected' => true]);
            break;
        }

        case 'list': {
            $sets = array_map(
                'mapSetRow',
                $pdo->query('SELECT * FROM soal_sets ORDER BY updated_at DESC, created_at DESC')->fetchAll()
            );
            $questions = array_map(
                'mapQuestionRow',
                $pdo->query('SELECT * FROM soal_questions ORDER BY sort_order ASC, created_at ASC')->fetchAll()
            );
            echo json_encode([
                'configured' => true,
                'sets' => $sets,
                'questions' => $questions,
            ], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'create_set': {
            $title = trim((string)($body['title'] ?? ''));
            if ($title === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Judul kartu soal wajib diisi.']);
                break;
            }
            $id = trim((string)($body['id'] ?? '')) ?: generateId('set');
            $maxAttempts = array_key_exists('maxAttempts', $body) ? max(0, min(99, (int)$body['maxAttempts'])) : 1;
            $stmt = $pdo->prepare(
                'INSERT INTO soal_sets (id, title, description, kelas, is_active, is_full_screen, is_score_visible, timer_mode, title_timer_seconds, default_question_timer_seconds, shuffle_questions, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                $id,
                $title,
                trim((string)($body['description'] ?? '')),
                trim((string)($body['kelas'] ?? '')) ?: 'Semua Kelas',
                array_key_exists('isActive', $body) ? ($body['isActive'] ? 1 : 0) : 1,
                !empty($body['isFullScreen']) ? 1 : 0,
                array_key_exists('isScoreVisible', $body) ? ($body['isScoreVisible'] ? 1 : 0) : 1,
                ($body['timerMode'] ?? '') === 'per_soal' ? 'per_soal' : 'per_judul',
                max(0, (int)($body['titleTimerSeconds'] ?? 900)),
                max(5, (int)($body['defaultQuestionTimerSeconds'] ?? 30)),
                !empty($body['shuffleQuestions']) ? 1 : 0,
                $maxAttempts,
                $now,
                $now,
            ]);
            $q = $pdo->prepare('SELECT * FROM soal_sets WHERE id = ? LIMIT 1');
            $q->execute([$id]);
            http_response_code(201);
            echo json_encode(['set' => mapSetRow($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'update_set': {
            $setId = trim((string)($body['id'] ?? ''));
            $q = $pdo->prepare('SELECT * FROM soal_sets WHERE id = ? LIMIT 1');
            $q->execute([$setId]);
            $row = $q->fetch();
            if (!$row) {
                http_response_code(404);
                echo json_encode(['error' => 'Kartu soal tidak ditemukan.']);
                break;
            }
            $existing = mapSetRow($row);
            $title = array_key_exists('title', $body) ? trim((string)$body['title']) : $existing['title'];
            if ($title === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Judul kartu soal tidak boleh kosong.']);
                break;
            }
            $maxAttempts = array_key_exists('maxAttempts', $body)
                ? max(0, min(99, (int)$body['maxAttempts']))
                : (int)($existing['maxAttempts'] ?? 1);
            $stmt = $pdo->prepare(
                'UPDATE soal_sets SET title = ?, description = ?, kelas = ?, is_active = ?, is_full_screen = ?, is_score_visible = ?, timer_mode = ?, title_timer_seconds = ?, default_question_timer_seconds = ?, shuffle_questions = ?, max_attempts = ?, updated_at = ? WHERE id = ?'
            );
            $stmt->execute([
                $title,
                array_key_exists('description', $body) ? trim((string)$body['description']) : $existing['description'],
                array_key_exists('kelas', $body) ? (trim((string)$body['kelas']) ?: 'Semua Kelas') : $existing['kelas'],
                array_key_exists('isActive', $body) ? ($body['isActive'] ? 1 : 0) : ($existing['isActive'] ? 1 : 0),
                array_key_exists('isFullScreen', $body) ? ($body['isFullScreen'] ? 1 : 0) : ($existing['isFullScreen'] ? 1 : 0),
                array_key_exists('isScoreVisible', $body) ? ($body['isScoreVisible'] ? 1 : 0) : ($existing['isScoreVisible'] ? 1 : 0),
                array_key_exists('timerMode', $body) ? ($body['timerMode'] === 'per_soal' ? 'per_soal' : 'per_judul') : $existing['timerMode'],
                array_key_exists('titleTimerSeconds', $body) ? max(0, (int)$body['titleTimerSeconds']) : $existing['titleTimerSeconds'],
                array_key_exists('defaultQuestionTimerSeconds', $body) ? max(5, (int)$body['defaultQuestionTimerSeconds']) : $existing['defaultQuestionTimerSeconds'],
                array_key_exists('shuffleQuestions', $body) ? ($body['shuffleQuestions'] ? 1 : 0) : ($existing['shuffleQuestions'] ? 1 : 0),
                $maxAttempts,
                $now,
                $setId,
            ]);
            $q->execute([$setId]);
            echo json_encode(['set' => mapSetRow($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'delete_set': {
            $setId = trim((string)($body['id'] ?? ''));
            $pdo->beginTransaction();
            try {
                $pdo->prepare('DELETE FROM soal_questions WHERE set_id = ?')->execute([$setId]);
                $pdo->prepare('DELETE FROM soal_sets WHERE id = ?')->execute([$setId]);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }
            echo json_encode(['ok' => true]);
            break;
        }

        case 'toggle_all_questions': {
            $setId = trim((string)($body['setId'] ?? ''));
            $activate = !empty($body['activate']) ? 1 : 0;
            if ($setId === '') {
                http_response_code(400);
                echo json_encode(['error' => 'setId wajib diisi.']);
                break;
            }
            $pdo->prepare('UPDATE soal_questions SET is_active = ?, updated_at = ? WHERE set_id = ?')
                ->execute([$activate, $now, $setId]);
            $pdo->prepare('UPDATE soal_sets SET updated_at = ? WHERE id = ?')->execute([$now, $setId]);
            echo json_encode(['ok' => true]);
            break;
        }

        case 'bulk_questions': {
            $rawQuestions = isset($body['questions']) && is_array($body['questions']) ? $body['questions'] : [];
            if (count($rawQuestions) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Daftar soal tidak boleh kosong.']);
                break;
            }
            $pdo->beginTransaction();
            try {
                $targetSetId = trim((string)($body['setId'] ?? ''));
                if (isset($body['newSet']) && is_array($body['newSet'])) {
                    $ns = $body['newSet'];
                    $title = trim((string)($ns['title'] ?? ''));
                    if ($title === '') {
                        $pdo->rollBack();
                        http_response_code(400);
                        echo json_encode(['error' => 'Judul kartu soal baru wajib diisi.']);
                        break;
                    }
                    $targetSetId = trim((string)($ns['id'] ?? '')) ?: generateId('set');
                    $nsMaxAttempts = array_key_exists('maxAttempts', $ns) ? max(0, min(99, (int)$ns['maxAttempts'])) : 1;
                    $pdo->prepare(
                        'INSERT INTO soal_sets (id, title, description, kelas, is_active, is_full_screen, is_score_visible, timer_mode, title_timer_seconds, default_question_timer_seconds, shuffle_questions, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                    )->execute([
                        $targetSetId,
                        $title,
                        trim((string)($ns['description'] ?? '')),
                        trim((string)($ns['kelas'] ?? '')) ?: 'Semua Kelas',
                        array_key_exists('isActive', $ns) ? ($ns['isActive'] ? 1 : 0) : 1,
                        !empty($ns['isFullScreen']) ? 1 : 0,
                        array_key_exists('isScoreVisible', $ns) ? ($ns['isScoreVisible'] ? 1 : 0) : 1,
                        ($ns['timerMode'] ?? '') === 'per_soal' ? 'per_soal' : 'per_judul',
                        max(0, (int)($ns['titleTimerSeconds'] ?? 900)),
                        max(5, (int)($ns['defaultQuestionTimerSeconds'] ?? 30)),
                        !empty($ns['shuffleQuestions']) ? 1 : 0,
                        $nsMaxAttempts,
                        $now,
                        $now,
                    ]);
                }

                if ($targetSetId === '') {
                    $pdo->rollBack();
                    http_response_code(400);
                    echo json_encode(['error' => 'Kartu soal tujuan (setId) wajib diisi.']);
                    break;
                }

                $maxStmt = $pdo->prepare('SELECT COALESCE(MAX(sort_order), 0) FROM soal_questions WHERE set_id = ?');
                $maxStmt->execute([$targetSetId]);
                $nextOrder = (int)$maxStmt->fetchColumn();

                $insQ = $pdo->prepare(
                    'INSERT INTO soal_questions (id, set_id, sort_order, is_active, question_text, question_image, options_json, correct_answer, timer_seconds, explanation, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                foreach ($rawQuestions as $item) {
                    $nextOrder++;
                    $qId = trim((string)($item['id'] ?? '')) ?: generateId('q');
                    $insQ->execute([
                        $qId,
                        $targetSetId,
                        isset($item['order']) ? (int)$item['order'] : $nextOrder,
                        array_key_exists('isActive', $item) ? ($item['isActive'] ? 1 : 0) : 1,
                        trim((string)($item['questionText'] ?? '')),
                        trim((string)($item['questionImage'] ?? '')),
                        json_encode(normalizeOptions($item['options'] ?? []), JSON_UNESCAPED_UNICODE),
                        max(0, min(3, (int)($item['correctAnswer'] ?? 0))),
                        max(0, (int)($item['timerSeconds'] ?? 30)),
                        trim((string)($item['explanation'] ?? '')),
                        $now,
                        $now,
                    ]);
                }

                $pdo->prepare('UPDATE soal_sets SET updated_at = ? WHERE id = ?')->execute([$now, $targetSetId]);
                $pdo->commit();
                http_response_code(201);
                echo json_encode(['ok' => true, 'setId' => $targetSetId, 'count' => count($rawQuestions)]);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }
            break;
        }

        case 'create_question': {
            $setId = trim((string)($body['setId'] ?? ''));
            $qText = trim((string)($body['questionText'] ?? ''));
            $qImg = trim((string)($body['questionImage'] ?? ''));
            if ($setId === '' || ($qText === '' && $qImg === '')) {
                http_response_code(400);
                echo json_encode(['error' => 'setId dan teks/gambar pertanyaan wajib diisi.']);
                break;
            }
            $maxStmt = $pdo->prepare('SELECT COALESCE(MAX(sort_order), 0) FROM soal_questions WHERE set_id = ?');
            $maxStmt->execute([$setId]);
            $nextOrder = isset($body['order']) ? (int)$body['order'] : ((int)$maxStmt->fetchColumn() + 1);
            $qId = trim((string)($body['id'] ?? '')) ?: generateId('q');

            $pdo->prepare(
                'INSERT INTO soal_questions (id, set_id, sort_order, is_active, question_text, question_image, options_json, correct_answer, timer_seconds, explanation, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )->execute([
                $qId,
                $setId,
                $nextOrder,
                array_key_exists('isActive', $body) ? ($body['isActive'] ? 1 : 0) : 1,
                $qText,
                $qImg,
                json_encode(normalizeOptions($body['options'] ?? []), JSON_UNESCAPED_UNICODE),
                max(0, min(3, (int)($body['correctAnswer'] ?? 0))),
                max(0, (int)($body['timerSeconds'] ?? 30)),
                trim((string)($body['explanation'] ?? '')),
                $now,
                $now,
            ]);
            $pdo->prepare('UPDATE soal_sets SET updated_at = ? WHERE id = ?')->execute([$now, $setId]);
            $q = $pdo->prepare('SELECT * FROM soal_questions WHERE id = ? LIMIT 1');
            $q->execute([$qId]);
            http_response_code(201);
            echo json_encode(['question' => mapQuestionRow($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'update_question': {
            $qId = trim((string)($body['id'] ?? ''));
            $q = $pdo->prepare('SELECT * FROM soal_questions WHERE id = ? LIMIT 1');
            $q->execute([$qId]);
            $row = $q->fetch();
            if (!$row) {
                http_response_code(404);
                echo json_encode(['error' => 'Soal tidak ditemukan.']);
                break;
            }
            $existing = mapQuestionRow($row);
            $pdo->prepare(
                'UPDATE soal_questions SET question_text = ?, question_image = ?, options_json = ?, correct_answer = ?, timer_seconds = ?, explanation = ?, is_active = ?, updated_at = ? WHERE id = ?'
            )->execute([
                array_key_exists('questionText', $body) ? trim((string)$body['questionText']) : $existing['questionText'],
                array_key_exists('questionImage', $body) ? trim((string)$body['questionImage']) : ($existing['questionImage'] ?? ''),
                json_encode(array_key_exists('options', $body) ? normalizeOptions($body['options']) : $existing['options'], JSON_UNESCAPED_UNICODE),
                array_key_exists('correctAnswer', $body) ? max(0, min(3, (int)$body['correctAnswer'])) : $existing['correctAnswer'],
                array_key_exists('timerSeconds', $body) ? max(0, (int)$body['timerSeconds']) : $existing['timerSeconds'],
                array_key_exists('explanation', $body) ? trim((string)$body['explanation']) : ($existing['explanation'] ?? ''),
                array_key_exists('isActive', $body) ? ($body['isActive'] ? 1 : 0) : ($existing['isActive'] ? 1 : 0),
                $now,
                $qId,
            ]);
            $pdo->prepare('UPDATE soal_sets SET updated_at = ? WHERE id = ?')->execute([$now, $existing['setId']]);
            $q->execute([$qId]);
            echo json_encode(['question' => mapQuestionRow($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'delete_question': {
            $qId = trim((string)($body['id'] ?? ''));
            $pdo->prepare('DELETE FROM soal_questions WHERE id = ?')->execute([$qId]);
            echo json_encode(['ok' => true]);
            break;
        }

        case 'get_config': {
            $key = trim((string)($body['key'] ?? ''));
            $allowedKeys = ['admin_passcode_hash', 'auth_signing_secret'];
            if (!in_array($key, $allowedKeys, true)) {
                http_response_code(400);
                echo json_encode(['error' => 'Kunci konfigurasi tidak valid.']);
                break;
            }
            $stmt = $pdo->prepare('SELECT config_value FROM soal_admin_config WHERE config_key = ? LIMIT 1');
            $stmt->execute([$key]);
            $row = $stmt->fetch();
            echo json_encode(['value' => $row ? (string)$row['config_value'] : '']);
            break;
        }

        case 'set_config': {
            $key = trim((string)($body['key'] ?? ''));
            $val = (string)($body['value'] ?? '');
            $allowedKeys = ['admin_passcode_hash', 'auth_signing_secret'];
            if (!in_array($key, $allowedKeys, true) || $val === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Kunci atau nilai konfigurasi tidak valid.']);
                break;
            }
            if (!empty($body['ignoreIfExists'])) {
                $pdo->prepare('INSERT IGNORE INTO soal_admin_config (config_key, config_value, updated_at) VALUES (?, ?, ?)')
                    ->execute([$key, $val, $now]);
                $stmt = $pdo->prepare('SELECT config_value FROM soal_admin_config WHERE config_key = ? LIMIT 1');
                $stmt->execute([$key]);
                $row = $stmt->fetch();
                echo json_encode(['value' => $row ? (string)$row['config_value'] : $val]);
            } else {
                $pdo->prepare(
                    'INSERT INTO soal_admin_config (config_key, config_value, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = VALUES(updated_at)'
                )->execute([$key, $val, $now]);
                echo json_encode(['value' => $val]);
            }
            break;
        }

        case 'students_health': {
            $sCnt = (int)$pdo->query('SELECT COUNT(*) FROM students')->fetchColumn();
            $cCnt = (int)$pdo->query('SELECT COUNT(*) FROM classes')->fetchColumn();
            echo json_encode([
                'configured' => true,
                'connected' => true,
                'database' => $dbname,
                'studentCount' => $sCnt,
                'classCount' => $cCnt,
            ]);
            break;
        }

        case 'students_list': {
            $students = array_map(
                'mapStudentRowPhp',
                $pdo->query('SELECT * FROM students ORDER BY kelas ASC, nama ASC')->fetchAll()
            );
            $classes = array_map(
                'mapClassRowPhp',
                $pdo->query('SELECT * FROM classes ORDER BY tahun_pelajaran DESC, nama_kelas ASC')->fetchAll()
            );
            echo json_encode([
                'configured' => true,
                'students' => $students,
                'classes' => $classes,
            ], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'students_login': {
            $nis = trim((string)($body['nis'] ?? ''));
            $ta = normalizeTaPhp($body['tahunPelajaran'] ?? '');
            if ($nis === '') {
                http_response_code(400);
                echo json_encode(['error' => 'NISN wajib diisi.']);
                break;
            }
            $stmt = $pdo->prepare('SELECT * FROM students WHERE nis = ? ORDER BY updated_at DESC');
            $stmt->execute([$nis]);
            $rows = $stmt->fetchAll();
            if (!$rows || count($rows) === 0) {
                http_response_code(404);
                echo json_encode(['code' => 'NOT_FOUND', 'error' => 'Akun dengan NISN atau Username tersebut tidak ditemukan.']);
                break;
            }
            $matched = null;
            foreach ($rows as $r) {
                if (normalizeTaPhp($r['tahun_pelajaran'] ?? '') === $ta) {
                    $matched = $r;
                    break;
                }
            }
            if (!$matched) {
                http_response_code(404);
                echo json_encode([
                    'code' => 'WRONG_YEAR',
                    'error' => "Akun siswa dengan NISN tersebut tidak terdaftar pada Tahun Pelajaran aktif ({$ta}).",
                ]);
                break;
            }
            echo json_encode(['student' => mapStudentRowPhp($matched)], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'students_avatar': {
            $studentId = trim((string)($body['studentId'] ?? ''));
            $avatarUrl = trim((string)($body['avatarUrl'] ?? ''));
            if ($studentId === '' || $avatarUrl === '') {
                http_response_code(400);
                echo json_encode(['error' => 'studentId dan avatarUrl wajib diisi.']);
                break;
            }
            $pdo->prepare('UPDATE students SET avatar_url = ?, updated_at = ? WHERE id = ?')
                ->execute([$avatarUrl, $now, $studentId]);
            echo json_encode(['ok' => true, 'avatarUrl' => $avatarUrl], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'students_create': {
            $nis = trim((string)($body['nis'] ?? ''));
            $nama = trim((string)($body['nama'] ?? ''));
            $kelas = trim((string)($body['kelas'] ?? ''));
            if ($nama === '' || $kelas === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Nama siswa dan kelas wajib diisi.']);
                break;
            }
            $jk = normalizeJkPhp($body['jenisKelamin'] ?? 'L');
            $ta = normalizeTaPhp($body['tahunPelajaran'] ?? '');
            $avatar = !empty($body['avatarUrl']) ? trim((string)$body['avatarUrl']) : null;
            $id = trim((string)($body['id'] ?? '')) ?: generateId('stu');

            $pdo->beginTransaction();
            try {
                $classId = upsertClassPhp($pdo, $kelas, $ta, $now);
                $pdo->prepare(
                    'INSERT INTO students (id, nis, nama, jenis_kelamin, kelas, class_id, tahun_pelajaran, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                )->execute([$id, $nis, $nama, $jk, $kelas, $classId, $ta, $avatar, $now, $now]);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            $q = $pdo->prepare('SELECT * FROM students WHERE id = ? LIMIT 1');
            $q->execute([$id]);
            http_response_code(201);
            echo json_encode(['student' => mapStudentRowPhp($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'students_update': {
            $id = trim((string)($body['id'] ?? ''));
            $q = $pdo->prepare('SELECT * FROM students WHERE id = ? LIMIT 1');
            $q->execute([$id]);
            $row = $q->fetch();
            if (!$row) {
                http_response_code(404);
                echo json_encode(['error' => 'Data siswa tidak ditemukan.']);
                break;
            }
            $existing = mapStudentRowPhp($row);
            $nis = array_key_exists('nis', $body) ? trim((string)$body['nis']) : $existing['nis'];
            $nama = array_key_exists('nama', $body) ? trim((string)$body['nama']) : $existing['nama'];
            $kelas = array_key_exists('kelas', $body) ? trim((string)$body['kelas']) : $existing['kelas'];
            if ($nama === '' || $kelas === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Nama siswa dan kelas tidak boleh kosong.']);
                break;
            }
            $jk = array_key_exists('jenisKelamin', $body) ? normalizeJkPhp($body['jenisKelamin']) : $existing['jenisKelamin'];
            $ta = array_key_exists('tahunPelajaran', $body) ? normalizeTaPhp($body['tahunPelajaran']) : $existing['tahunPelajaran'];
            $avatar = array_key_exists('avatarUrl', $body) ? (!empty($body['avatarUrl']) ? trim((string)$body['avatarUrl']) : null) : ($existing['avatarUrl'] ?? null);

            $pdo->beginTransaction();
            try {
                $classId = upsertClassPhp($pdo, $kelas, $ta, $now);
                $pdo->prepare(
                    'UPDATE students SET nis = ?, nama = ?, jenis_kelamin = ?, kelas = ?, class_id = ?, tahun_pelajaran = ?, avatar_url = ?, updated_at = ? WHERE id = ?'
                )->execute([$nis, $nama, $jk, $kelas, $classId, $ta, $avatar, $now, $id]);
                pruneEmptyClassesPhp($pdo);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            $q->execute([$id]);
            echo json_encode(['student' => mapStudentRowPhp($q->fetch())], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'students_delete': {
            $id = trim((string)($body['id'] ?? ''));
            $pdo->beginTransaction();
            try {
                $pdo->prepare('DELETE FROM students WHERE id = ?')->execute([$id]);
                pruneEmptyClassesPhp($pdo);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            echo json_encode(['ok' => true]);
            break;
        }

        case 'students_bulk_delete': {
            $ids = isset($body['ids']) && is_array($body['ids']) ? array_values(array_filter(array_map('strval', $body['ids']))) : [];
            if (count($ids) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Daftar ID siswa wajib diisi.']);
                break;
            }
            $pdo->beginTransaction();
            try {
                $placeholders = implode(', ', array_fill(0, count($ids), '?'));
                $pdo->prepare("DELETE FROM students WHERE id IN ({$placeholders})")->execute($ids);
                pruneEmptyClassesPhp($pdo);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            echo json_encode(['ok' => true, 'deleted' => count($ids)]);
            break;
        }

        case 'students_bulk_upsert': {
            $list = isset($body['students']) && is_array($body['students']) ? $body['students'] : [];
            if (count($list) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Daftar siswa tidak boleh kosong.']);
                break;
            }
            $pdo->beginTransaction();
            $processed = 0;
            try {
                $classCache = [];
                $ins = $pdo->prepare(
                    'INSERT INTO students (id, nis, nama, jenis_kelamin, kelas, class_id, tahun_pelajaran, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE nis = VALUES(nis), nama = VALUES(nama), jenis_kelamin = VALUES(jenis_kelamin), kelas = VALUES(kelas), class_id = VALUES(class_id), tahun_pelajaran = VALUES(tahun_pelajaran), avatar_url = COALESCE(VALUES(avatar_url), avatar_url), updated_at = VALUES(updated_at)'
                );
                foreach ($list as $item) {
                    if (!is_array($item)) continue;
                    $nis = trim((string)($item['nis'] ?? ''));
                    $nama = trim((string)($item['nama'] ?? ''));
                    $kelas = trim((string)($item['kelas'] ?? '')) ?: 'Umum';
                    if ($nis === '' && $nama === '') continue;
                    $jk = normalizeJkPhp($item['jenisKelamin'] ?? 'L');
                    $ta = normalizeTaPhp($item['tahunPelajaran'] ?? '');
                    $avatar = !empty($item['avatarUrl']) ? trim((string)$item['avatarUrl']) : null;
                    $id = trim((string)($item['id'] ?? '')) ?: generateId('stu');
                    $ck = $ta . '::' . $kelas;
                    if (!isset($classCache[$ck])) {
                        $classCache[$ck] = upsertClassPhp($pdo, $kelas, $ta, $now);
                    }
                    $ins->execute([$id, $nis, $nama !== '' ? $nama : $nis, $jk, $kelas, $classCache[$ck], $ta, $avatar, $now, $now]);
                    $processed++;
                }
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            $sCnt = (int)$pdo->query('SELECT COUNT(*) FROM students')->fetchColumn();
            $cCnt = (int)$pdo->query('SELECT COUNT(*) FROM classes')->fetchColumn();
            http_response_code(201);
            echo json_encode(['ok' => true, 'processed' => $processed, 'totalStudents' => $sCnt, 'totalClasses' => $cCnt]);
            break;
        }

        case 'administrasi_health': {
            echo json_encode([
                'configured' => true,
                'connected' => true,
                'database' => $dbname,
                'counts' => [
                    'jadwal' => (int)$pdo->query('SELECT COUNT(*) FROM jadwal_pelajaran')->fetchColumn(),
                    'tp' => (int)$pdo->query('SELECT COUNT(*) FROM tujuan_pembelajaran')->fetchColumn(),
                    'agenda' => (int)$pdo->query('SELECT COUNT(*) FROM agenda_harian')->fetchColumn(),
                    'absensi' => (int)$pdo->query('SELECT COUNT(*) FROM absensi_siswa')->fetchColumn(),
                    'sumatif' => (int)$pdo->query('SELECT COUNT(*) FROM nilai_sumatif')->fetchColumn(),
                    'asesmenHarian' => (int)$pdo->query('SELECT COUNT(*) FROM nilai_asesmen_harian')->fetchColumn(),
                    'rapor' => (int)$pdo->query('SELECT COUNT(*) FROM nilai_rapor')->fetchColumn(),
                ],
            ]);
            break;
        }

        case 'administrasi_list': {
            echo json_encode([
                'configured' => true,
                'jadwal' => array_map('mapJadwalRowPhp', $pdo->query('SELECT * FROM jadwal_pelajaran')->fetchAll()),
                'tp' => array_map('mapTpRowPhp', $pdo->query('SELECT * FROM tujuan_pembelajaran')->fetchAll()),
                'agenda' => array_map('mapAgendaRowPhp', $pdo->query('SELECT * FROM agenda_harian')->fetchAll()),
                'absensi' => array_map('mapAbsensiRowPhp', $pdo->query('SELECT * FROM absensi_siswa')->fetchAll()),
                'sumatif' => array_map('mapSumatifRowPhp', $pdo->query('SELECT * FROM nilai_sumatif')->fetchAll()),
                'asesmenHarian' => array_map('mapAsesmenHarianRowPhp', $pdo->query('SELECT * FROM nilai_asesmen_harian')->fetchAll()),
                'rapor' => array_map('mapRaporRowPhp', $pdo->query('SELECT * FROM nilai_rapor')->fetchAll()),
            ], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'administrasi_upsert': {
            $entity = trim((string)($body['entity'] ?? ''));
            if (!administrasiEntityTablePhp($entity)) {
                http_response_code(400);
                echo json_encode(['error' => 'Parameter entity tidak valid.']);
                break;
            }
            $item = isset($body['item']) && is_array($body['item']) ? $body['item'] : [];
            $explicitId = isset($body['id']) ? trim((string)$body['id']) : null;
            $pdo->beginTransaction();
            try {
                $saved = upsertAdministrasiPhp($pdo, $entity, $item, $explicitId ?: null, $now);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            echo json_encode(['ok' => true, 'id' => $saved['id'], 'item' => $saved['item']], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'administrasi_batch': {
            $ops = isset($body['operations']) && is_array($body['operations']) ? $body['operations'] : [];
            if (count($ops) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Daftar operasi batch tidak boleh kosong.']);
                break;
            }
            $results = [];
            $pdo->beginTransaction();
            try {
                foreach ($ops as $op) {
                    if (!is_array($op)) continue;
                    $action = strtolower(trim((string)($op['action'] ?? 'upsert')));
                    $entity = trim((string)($op['entity'] ?? ''));
                    $cfgEnt = administrasiEntityTablePhp($entity);
                    if (!$cfgEnt) {
                        throw new RuntimeException("Entitas batch tidak valid: {$entity}");
                    }
                    if ($action === 'delete') {
                        $delId = trim((string)($op['id'] ?? ''));
                        if ($delId !== '') {
                            $pdo->prepare("DELETE FROM `{$cfgEnt['table']}` WHERE id = ?")->execute([$delId]);
                            $results[] = ['entity' => $entity, 'action' => 'delete', 'id' => $delId];
                        }
                    } else {
                        $item = isset($op['item']) && is_array($op['item']) ? $op['item'] : [];
                        $explicitId = isset($op['id']) ? trim((string)$op['id']) : null;
                        $saved = upsertAdministrasiPhp($pdo, $entity, $item, $explicitId ?: null, $now);
                        $results[] = ['entity' => $entity, 'action' => 'upsert', 'id' => $saved['id'], 'item' => $saved['item']];
                    }
                }
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            echo json_encode(['ok' => true, 'results' => $results], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'administrasi_delete': {
            $entity = trim((string)($body['entity'] ?? ''));
            $id = trim((string)($body['id'] ?? ''));
            $cfgEnt = administrasiEntityTablePhp($entity);
            if (!$cfgEnt || $id === '') {
                http_response_code(400);
                echo json_encode(['error' => 'Parameter entity dan id wajib diisi.']);
                break;
            }
            $pdo->prepare("DELETE FROM `{$cfgEnt['table']}` WHERE id = ?")->execute([$id]);
            echo json_encode(['ok' => true, 'id' => $id]);
            break;
        }

        case 'administrasi_bulk': {
            $entityMap = [
                'jadwal' => $body['jadwal'] ?? [],
                'tp' => $body['tp'] ?? [],
                'agenda' => $body['agenda'] ?? [],
                'absensi' => $body['absensi'] ?? [],
                'sumatif' => $body['sumatif'] ?? [],
                'asesmen_harian' => $body['asesmenHarian'] ?? [],
                'rapor' => $body['rapor'] ?? [],
            ];
            $processed = [
                'jadwal' => 0,
                'tp' => 0,
                'agenda' => 0,
                'absensi' => 0,
                'sumatif' => 0,
                'asesmenHarian' => 0,
                'rapor' => 0,
            ];
            $pdo->beginTransaction();
            try {
                foreach ($entityMap as $ent => $list) {
                    if (!is_array($list)) continue;
                    foreach ($list as $item) {
                        if (!is_array($item)) continue;
                        $explicitId = isset($item['id']) ? trim((string)$item['id']) : null;
                        upsertAdministrasiPhp($pdo, $ent, $item, $explicitId ?: null, $now);
                        $statKey = $ent === 'asesmen_harian' ? 'asesmenHarian' : $ent;
                        $processed[$statKey]++;
                    }
                }
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            http_response_code(201);
            echo json_encode(['ok' => true, 'processed' => $processed], JSON_UNESCAPED_UNICODE);
            break;
        }

        case 'administrasi_sync_sumatif_score': {
            $ta = normalizeTaPhp($body['tahunPelajaran'] ?? '');
            $sem = normalizeSemesterPhp($body['semester'] ?? '');
            $kelas = trim((string)($body['kelas'] ?? ''));
            $tpId = trim((string)($body['tpId'] ?? ''));
            $fallbackTpKode = trim((string)($body['tpKode'] ?? ''));
            $reqKindRaw = trim((string)($body['targetKind'] ?? ''));
            $requestedKind = ($reqKindRaw === 'praktikum' || $reqKindRaw === 'sumatif') ? $reqKindRaw : null;
            $soalSetTitle = trim((string)($body['soalSetTitle'] ?? ''));
            $owRaw = trim((string)($body['overwriteMode'] ?? 'highest'));
            $overwriteMode = ($owRaw === 'latest' || $owRaw === 'fill_empty') ? $owRaw : 'highest';
            $isAdminReq = !empty($body['isAdmin']);
            $entries = isset($body['entries']) && is_array($body['entries']) ? $body['entries'] : [];

            if ($kelas === '' || ($tpId === '' && $fallbackTpKode === '') || count($entries) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Parameter kelas, TP (tpId atau tpKode), dan entries wajib diisi.']);
                break;
            }
            if (!$isAdminReq && count($entries) !== 1) {
                http_response_code(401);
                echo json_encode(['error' => 'Sesi admin MySQL belum terverifikasi untuk sinkronisasi massal.', 'code' => 'ADMIN_UNAUTHORIZED']);
                break;
            }

            $slugPart = function (string $val): string {
                return preg_replace('/[^a-zA-Z0-9_-]+/', '-', trim($val));
            };

            $pdo->beginTransaction();
            try {
                $tpRow = null;
                if ($tpId !== '') {
                    $qTp = $pdo->prepare('SELECT * FROM tujuan_pembelajaran WHERE id = ? LIMIT 1');
                    $qTp->execute([$tpId]);
                    $tpRow = $qTp->fetch();
                }
                if (!$tpRow && $fallbackTpKode !== '') {
                    $qTp2 = $pdo->prepare('SELECT * FROM tujuan_pembelajaran WHERE kode_tp = ? AND tahun_pelajaran = ? LIMIT 1');
                    $qTp2->execute([$fallbackTpKode, $ta]);
                    $tpRow = $qTp2->fetch();
                }
                if (!$tpRow && !$isAdminReq) {
                    $pdo->rollBack();
                    http_response_code(404);
                    echo json_encode(['error' => 'Tujuan Pembelajaran terkait tidak ditemukan di MySQL.']);
                    break;
                }
                $canonicalTpId = $tpRow ? trim((string)$tpRow['id']) : ($tpId !== '' ? $tpId : $fallbackTpKode);

                $tpIsSumatif = !empty($tpRow['is_sumatif']);
                $tpIsPraktikum = !empty($tpRow['is_praktikum']);

                $effectiveKind = $requestedKind;
                if ($tpIsSumatif && !$tpIsPraktikum) {
                    $effectiveKind = 'sumatif';
                } elseif ($tpIsPraktikum && !$tpIsSumatif) {
                    $effectiveKind = 'praktikum';
                } elseif ($tpIsSumatif && $tpIsPraktikum) {
                    if ($effectiveKind === null) {
                        $pdo->rollBack();
                        http_response_code(400);
                        echo json_encode(['error' => 'TP memiliki penilaian Sumatif & Praktikum. Pilih tujuan Sumatif atau Praktikum terlebih dahulu.']);
                        break;
                    }
                } elseif ($effectiveKind === null) {
                    $effectiveKind = 'sumatif';
                }

                if (!$isAdminReq && count($entries) === 1) {
                    try {
                        $totalStu = (int)$pdo->query('SELECT COUNT(*) FROM students')->fetchColumn();
                        if ($totalStu > 0) {
                            $sidCheck = trim((string)($entries[0]['studentId'] ?? ''));
                            $nisCheck = trim((string)($entries[0]['studentNis'] ?? ''));
                            $nameCheck = trim((string)($entries[0]['studentName'] ?? ''));
                            if ($nisCheck !== '') {
                                $qStu = $pdo->prepare("SELECT id, kelas FROM students WHERE id = ? OR (nis <> '' AND nis = ?) LIMIT 1");
                                $qStu->execute([$sidCheck, $nisCheck]);
                            } else {
                                $qStu = $pdo->prepare('SELECT id, kelas FROM students WHERE id = ? LIMIT 1');
                                $qStu->execute([$sidCheck]);
                            }
                            $stuRow = $qStu->fetch();
                            if (!$stuRow && $nameCheck !== '') {
                                if ($kelas !== '') {
                                    $qStuName = $pdo->prepare('SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) AND LOWER(TRIM(kelas)) = LOWER(TRIM(?)) LIMIT 1');
                                    $qStuName->execute([$nameCheck, $kelas]);
                                } else {
                                    $qStuName = $pdo->prepare('SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) LIMIT 1');
                                    $qStuName->execute([$nameCheck]);
                                }
                                $stuRow = $qStuName->fetch();
                            }
                            if (!$stuRow) {
                                $pdo->rollBack();
                                http_response_code(404);
                                echo json_encode(['error' => 'Data siswa tidak ditemukan di MySQL.']);
                                break;
                            }
                            if (!empty($stuRow['id'])) {
                                $entries[0]['studentId'] = (string)$stuRow['id'];
                            }
                            if (!empty($stuRow['kelas'])) {
                                $kelas = trim((string)$stuRow['kelas']);
                            }
                        }
                    } catch (Throwable $ignoreStuErr) {
                        // students table may not exist yet
                    }
                }

                $resolvedTpKode = trim((string)($tpRow['kode_tp'] ?? $fallbackTpKode));
                $desiredJenis = $effectiveKind === 'praktikum' ? 'Praktik' : 'Sumatif Lingkup Materi';
                $autoPrefix = $effectiveKind === 'praktikum' ? 'auto_praktik__' : 'auto_sumatif__';
                $autoId = $autoPrefix . $slugPart($ta) . '__' . $sem . '__' . $slugPart($kelas) . '__' . $slugPart($canonicalTpId);

                $qSum = $pdo->prepare('SELECT * FROM nilai_sumatif WHERE tahun_pelajaran = ? AND semester = ? AND LOWER(TRIM(kelas)) = LOWER(TRIM(?)) FOR UPDATE');
                $qSum->execute([$ta, $sem, $kelas]);
                $sumRows = $qSum->fetchAll();

                $matching = [];
                foreach ($sumRows as $r) {
                    $rJenis = (string)($r['jenis'] ?? '');
                    if ($rJenis === 'Sumatif Tengah Semester' || $rJenis === 'Sumatif Akhir Semester') {
                        continue;
                    }
                    $matchesKind = $effectiveKind === 'praktikum' ? ($rJenis === 'Praktik') : ($rJenis !== 'Praktik');
                    if (!$matchesKind) {
                        continue;
                    }
                    $rTpId = trim((string)($r['tp_id'] ?? ''));
                    $rTpKode = strtoupper(trim((string)($r['tp_kode'] ?? '')));
                    if (($rTpId !== '' && ($rTpId === $canonicalTpId || $rTpId === $tpId)) || ($resolvedTpKode !== '' && $rTpKode === strtoupper($resolvedTpKode))) {
                        $matching[] = $r;
                    }
                }

                $preferred = null;
                foreach ($matching as $m) {
                    if ((string)$m['id'] === $autoId) {
                        $preferred = $m;
                        break;
                    }
                }
                if ($preferred === null && count($matching) > 0) {
                    $preferred = $matching[0];
                }

                $existingItem = $preferred ? mapSumatifRowPhp($preferred) : null;
                $targetId = $existingItem ? (string)$existingItem['id'] : $autoId;
                $mergedScores = ($existingItem && is_array($existingItem['scores'])) ? $existingItem['scores'] : [];
                $mergedNotes = ($existingItem && is_array($existingItem['notes'])) ? $existingItem['notes'] : [];

                $updatedCount = 0;
                foreach ($entries as $ent) {
                    if (!is_array($ent)) continue;
                    $sid = trim((string)($ent['studentId'] ?? ''));
                    if ($sid === '' || !isset($ent['score']) || !is_numeric($ent['score'])) continue;
                    $cleanScore = (int)round(max(0, min(100, (float)$ent['score'])));

                    $clearedKey = '__cleared_' . $sid;
                    $clearedAt = isset($mergedNotes[$clearedKey]) ? trim((string)$mergedNotes[$clearedKey]) : '';
                    $completedAt = trim((string)($ent['completedAt'] ?? ''));
                    $forceActiveSubmit = !empty($ent['forceActiveSubmit']);
                    if (!$forceActiveSubmit && $clearedAt !== '' && ($completedAt === '' || strcmp($completedAt, $clearedAt) <= 0)) {
                        continue;
                    }

                    $hasPrev = array_key_exists($sid, $mergedScores) && $mergedScores[$sid] !== '' && $mergedScores[$sid] !== null && is_numeric($mergedScores[$sid]);
                    $prevNum = $hasPrev ? (float)$mergedScores[$sid] : null;

                    if ($overwriteMode === 'fill_empty' && $hasPrev) {
                        continue;
                    }
                    if ($overwriteMode === 'highest' && $hasPrev) {
                        $nextVal = max($prevNum, $cleanScore);
                        if ($nextVal != $prevNum) {
                            $mergedScores[$sid] = $nextVal;
                            $updatedCount++;
                        }
                    } else {
                        if (!$hasPrev || $prevNum != $cleanScore) {
                            $updatedCount++;
                        }
                        $mergedScores[$sid] = $cleanScore;
                    }
                    if (array_key_exists($clearedKey, $mergedNotes)) {
                        unset($mergedNotes[$clearedKey]);
                    }
                }

                $todayIso = gmdate('Y-m-d');
                $saved = upsertAdministrasiPhp($pdo, 'sumatif', [
                    'id' => $targetId,
                    'tahunPelajaran' => $ta,
                    'semester' => $sem,
                    'kelas' => $kelas,
                    'judul' => $existingItem['judul'] ?? ($resolvedTpKode !== '' ? $resolvedTpKode : ($soalSetTitle !== '' ? $soalSetTitle : 'Sumatif')),
                    'jenis' => $existingItem['jenis'] ?? $desiredJenis,
                    'tanggal' => $existingItem['tanggal'] ?? $todayIso,
                    'tpId' => $existingItem['tpId'] ?? $canonicalTpId,
                    'tpKode' => $existingItem['tpKode'] ?? $resolvedTpKode,
                    'bobot' => $existingItem['bobot'] ?? 1,
                    'scores' => $mergedScores,
                    'notes' => $mergedNotes,
                    'createdAt' => $existingItem['createdAt'] ?? $now,
                    'updatedAt' => $now,
                ], $targetId, $now);

                $pdo->commit();
                echo json_encode([
                    'ok' => true,
                    'id' => $saved['id'],
                    'targetKind' => $effectiveKind,
                    'updatedCount' => $updatedCount,
                    'item' => $saved['item'],
                ], JSON_UNESCAPED_UNICODE);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            break;
        }

        case 'administrasi_sync_asesmen_harian_score': {
            $agendaId = trim((string)($body['agendaId'] ?? ''));
            $ta = normalizeTaPhp($body['tahunPelajaran'] ?? '');
            $sem = normalizeSemesterPhp($body['semester'] ?? '');
            $kelas = trim((string)($body['kelas'] ?? ''));
            $tanggal = trim((string)($body['tanggal'] ?? ''));
            $materi = trim((string)($body['materi'] ?? ''));
            $tpId = trim((string)($body['tpId'] ?? ''));
            $tpKode = trim((string)($body['tpKode'] ?? ''));
            $owRaw = trim((string)($body['overwriteMode'] ?? 'highest'));
            $overwriteMode = ($owRaw === 'latest' || $owRaw === 'fill_empty') ? $owRaw : 'highest';
            $isAdminReq = !empty($body['isAdmin']);
            $entries = isset($body['entries']) && is_array($body['entries']) ? $body['entries'] : [];

            if ($agendaId === '' || count($entries) === 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Parameter agendaId dan entries wajib diisi.']);
                break;
            }
            if (!$isAdminReq && count($entries) !== 1) {
                http_response_code(401);
                echo json_encode(['error' => 'Sesi admin MySQL belum terverifikasi untuk sinkronisasi massal.', 'code' => 'ADMIN_UNAUTHORIZED']);
                break;
            }

            $pdo->beginTransaction();
            try {
                $qAg = $pdo->prepare('SELECT * FROM agenda_harian WHERE id = ? LIMIT 1');
                $qAg->execute([$agendaId]);
                $agRow = $qAg->fetch();
                if (!$agRow && !$isAdminReq) {
                    $pdo->rollBack();
                    http_response_code(404);
                    echo json_encode(['error' => 'Agenda Harian terkait tidak ditemukan di MySQL.']);
                    break;
                }

                $effectiveTa = $agRow ? normalizeTaPhp($agRow['tahun_pelajaran'] ?? '') : $ta;
                $effectiveSem = $agRow ? normalizeSemesterPhp($agRow['semester'] ?? '') : $sem;
                if (!empty($agRow['kelas'])) $kelas = trim((string)$agRow['kelas']);
                if (!empty($agRow['tanggal'])) $tanggal = trim((string)$agRow['tanggal']);
                if (!empty($agRow['materi'])) $materi = trim((string)$agRow['materi']);
                if (!empty($agRow['tp_id'])) $tpId = trim((string)$agRow['tp_id']);
                if (!empty($agRow['tp_kode'])) $tpKode = trim((string)$agRow['tp_kode']);

                if (!$isAdminReq && count($entries) === 1) {
                    try {
                        $totalStu = (int)$pdo->query('SELECT COUNT(*) FROM students')->fetchColumn();
                        if ($totalStu > 0) {
                            $sidCheck = trim((string)($entries[0]['studentId'] ?? ''));
                            $nisCheck = trim((string)($entries[0]['studentNis'] ?? ''));
                            $nameCheck = trim((string)($entries[0]['studentName'] ?? ''));
                            if ($nisCheck !== '') {
                                $qStu = $pdo->prepare("SELECT id, kelas FROM students WHERE id = ? OR (nis <> '' AND nis = ?) LIMIT 1");
                                $qStu->execute([$sidCheck, $nisCheck]);
                            } else {
                                $qStu = $pdo->prepare('SELECT id, kelas FROM students WHERE id = ? LIMIT 1');
                                $qStu->execute([$sidCheck]);
                            }
                            $stuRow = $qStu->fetch();
                            if (!$stuRow && $nameCheck !== '') {
                                if ($kelas !== '') {
                                    $qStuName = $pdo->prepare('SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) AND LOWER(TRIM(kelas)) = LOWER(TRIM(?)) LIMIT 1');
                                    $qStuName->execute([$nameCheck, $kelas]);
                                } else {
                                    $qStuName = $pdo->prepare('SELECT id, kelas FROM students WHERE LOWER(TRIM(nama)) = LOWER(TRIM(?)) LIMIT 1');
                                    $qStuName->execute([$nameCheck]);
                                }
                                $stuRow = $qStuName->fetch();
                            }
                            if (!$stuRow) {
                                $pdo->rollBack();
                                http_response_code(404);
                                echo json_encode(['error' => 'Data siswa tidak ditemukan di MySQL.']);
                                break;
                            }
                            if (!empty($stuRow['id'])) {
                                $entries[0]['studentId'] = (string)$stuRow['id'];
                            }
                            if ($kelas === '' && !empty($stuRow['kelas'])) {
                                $kelas = trim((string)$stuRow['kelas']);
                            }
                        }
                    } catch (Throwable $ignoreStuErr) {
                        // students table may not exist yet
                    }
                }

                $attendanceMode = trim((string)($agRow['attendance_mode'] ?? ''));
                $isAttendanceExempt = ($attendanceMode === 'no_attendance' || $attendanceMode === 'all_present');
                $absentMap = [];
                if (!$isAttendanceExempt) {
                    $qAbs = $pdo->prepare('SELECT entries_json FROM absensi_siswa WHERE agenda_id = ? LIMIT 1');
                    $qAbs->execute([$agendaId]);
                    $absRow = $qAbs->fetch();
                    if ($absRow) {
                        $parsedAbs = safeJsonDecodePhp($absRow['entries_json'] ?? '', []);
                        foreach ($parsedAbs as $sidKey => $stObj) {
                            $stVal = is_array($stObj) ? trim((string)($stObj['status'] ?? '')) : '';
                            if ($stVal === 'S' || $stVal === 'I' || $stVal === 'A') {
                                $absentMap[(string)$sidKey] = true;
                            }
                        }
                    } elseif ($kelas !== '' && $tanggal !== '') {
                        $qAbsDay = $pdo->prepare('SELECT entries_json FROM absensi_siswa WHERE tahun_pelajaran = ? AND semester = ? AND kelas = ? AND tanggal = ?');
                        $qAbsDay->execute([$effectiveTa, $effectiveSem, $kelas, $tanggal]);
                        foreach ($qAbsDay->fetchAll() as $dayRow) {
                            $parsedAbs = safeJsonDecodePhp($dayRow['entries_json'] ?? '', []);
                            foreach ($parsedAbs as $sidKey => $stObj) {
                                $stVal = is_array($stObj) ? trim((string)($stObj['status'] ?? '')) : '';
                                if ($stVal === 'S' || $stVal === 'I' || $stVal === 'A') {
                                    $absentMap[(string)$sidKey] = true;
                                }
                            }
                        }
                    }
                }

                $qAh = $pdo->prepare('SELECT * FROM nilai_asesmen_harian WHERE id = ? OR agenda_id = ? FOR UPDATE');
                $qAh->execute([$agendaId, $agendaId]);
                $ahRows = $qAh->fetchAll();
                $preferred = null;
                foreach ($ahRows as $r) {
                    if ((string)($r['agenda_id'] ?? '') === $agendaId) {
                        $preferred = $r;
                        break;
                    }
                }
                if ($preferred === null && count($ahRows) > 0) {
                    $preferred = $ahRows[0];
                }

                $existingItem = $preferred ? mapAsesmenHarianRowPhp($preferred) : null;
                $targetId = $existingItem ? (string)$existingItem['id'] : $agendaId;
                $mergedScores = ($existingItem && is_array($existingItem['scores'])) ? $existingItem['scores'] : [];
                $mergedNotes = ($existingItem && is_array($existingItem['notes'])) ? $existingItem['notes'] : [];

                $updatedCount = 0;
                foreach ($entries as $ent) {
                    if (!is_array($ent)) continue;
                    $sid = trim((string)($ent['studentId'] ?? ''));
                    if ($sid === '' || isset($absentMap[$sid]) || !isset($ent['score']) || !is_numeric($ent['score'])) continue;
                    $cleanScore = (int)round(max(0, min(100, (float)$ent['score'])));

                    $clearedKey = '__cleared_' . $sid;
                    $clearedAt = isset($mergedNotes[$clearedKey]) ? trim((string)$mergedNotes[$clearedKey]) : '';
                    $completedAt = trim((string)($ent['completedAt'] ?? ''));
                    $forceActiveSubmit = !empty($ent['forceActiveSubmit']);
                    if (!$forceActiveSubmit && $clearedAt !== '' && ($completedAt === '' || strcmp($completedAt, $clearedAt) <= 0)) {
                        continue;
                    }

                    $hasPrev = array_key_exists($sid, $mergedScores) && $mergedScores[$sid] !== '' && $mergedScores[$sid] !== null && is_numeric($mergedScores[$sid]);
                    $prevNum = $hasPrev ? (float)$mergedScores[$sid] : null;

                    if ($overwriteMode === 'fill_empty' && $hasPrev) {
                        continue;
                    }
                    if ($overwriteMode === 'highest' && $hasPrev) {
                        $nextVal = max($prevNum, $cleanScore);
                        if ($nextVal != $prevNum) {
                            $mergedScores[$sid] = $nextVal;
                            $updatedCount++;
                        }
                    } else {
                        if (!$hasPrev || $prevNum != $cleanScore) {
                            $updatedCount++;
                        }
                        $mergedScores[$sid] = $cleanScore;
                    }
                    if (array_key_exists($clearedKey, $mergedNotes)) {
                        unset($mergedNotes[$clearedKey]);
                    }
                }

                $todayIso = gmdate('Y-m-d');
                $saved = upsertAdministrasiPhp($pdo, 'asesmen_harian', [
                    'id' => $targetId,
                    'agendaId' => $agendaId,
                    'tahunPelajaran' => $effectiveTa,
                    'semester' => $effectiveSem,
                    'kelas' => $kelas,
                    'tanggal' => $existingItem['tanggal'] ?? ($tanggal !== '' ? $tanggal : $todayIso),
                    'materi' => $existingItem['materi'] ?? ($materi !== '' ? $materi : 'Asesmen Harian'),
                    'tpId' => $existingItem['tpId'] ?? $tpId,
                    'tpKode' => $existingItem['tpKode'] ?? $tpKode,
                    'scores' => $mergedScores,
                    'notes' => $mergedNotes,
                    'createdAt' => $existingItem['createdAt'] ?? $now,
                    'updatedAt' => $now,
                ], $targetId, $now);

                $pdo->commit();
                echo json_encode([
                    'ok' => true,
                    'id' => $saved['id'],
                    'agendaId' => $agendaId,
                    'updatedCount' => $updatedCount,
                    'item' => $saved['item'],
                ], JSON_UNESCAPED_UNICODE);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            break;
        }

        default: {
            http_response_code(404);
            echo json_encode(['error' => 'Action tidak dikenal.']);
        }
    }
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => 'Terjadi kesalahan saat memproses database soal: ' . $e->getMessage()]);
}
