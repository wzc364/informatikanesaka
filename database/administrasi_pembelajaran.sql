-- ============================================================================
-- Skema Database MySQL: Kelola Administrasi Pembelajaran
-- Database: nesj8697_digilab
-- Mencakup 7 tabel utama:
--   1. jadwal_pelajaran
--   2. tujuan_pembelajaran
--   3. agenda_harian
--   4. absensi_siswa
--   5. nilai_sumatif
--   6. nilai_asesmen_harian
--   7. nilai_rapor
-- ============================================================================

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
