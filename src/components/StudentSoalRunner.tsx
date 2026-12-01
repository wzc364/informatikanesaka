import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Clock,
  CheckCircle,
  ArrowRight,
  ArrowLeft,
  Home,
  Maximize,
  AlertTriangle,
  Eye,
  X,
  Send,
  ShieldAlert,
  ClipboardList,
  Sun,
  Moon,
} from 'lucide-react';
import { db } from '../firebase';
import {
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  addDoc,
  serverTimestamp,
  increment,
  arrayUnion,
} from 'firebase/firestore';
import { SoalOption, SoalQuestion, SoalSet } from '../types';
import {
  AgendaHarianItem,
  buildScopedAssessmentDocId,
  DEFAULT_SEMESTER,
  DEFAULT_TAHUN_PELAJARAN,
  SemesterType,
  TujuanPembelajaranItem,
} from '../administrasiTypes';
import {
  syncAsesmenHarianScoreToFirestore,
  syncAsesmenHarianScoreToMysql,
  syncSumatifScoreToFirestore,
  syncSumatifScoreToMysql,
} from '../administrasiApi';
import {
  AsesmenHarianSoalLink,
  doesSoalSetMatchStudentClass,
  resolveSumatifTargetForTp,
  SoalSetTpLink,
  SumatifTargetKind,
} from '../soalExportUtils';

interface StudentSoalRunnerProps {
  soalSet: SoalSet;
  questions: SoalQuestion[];
  currentStudent: any;
  isAdminPreview?: boolean;
  activeTahunPelajaran?: string;
  activeSemester?: SemesterType;
  soalSetTpLink?: SoalSetTpLink;
  tpList?: TujuanPembelajaranItem[];
  asesmenHarianSoalLinks?: Record<string, AsesmenHarianSoalLink>;
  agendaList?: AgendaHarianItem[];
  administrasiConnected?: boolean;
  onSumatifSynced?: () => void;
  onExit: () => void;
  onFirestoreError?: (error: unknown, op: 'write' | 'delete', path: string) => void;
  isDarkMode?: boolean;
  onToggleDarkMode?: () => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

const getFullscreenElement = () =>
  document.fullscreenElement || (document as any).webkitFullscreenElement || null;

const requestBrowserFullscreen = async () => {
  const el = document.documentElement as any;
  if (el?.requestFullscreen) {
    return el.requestFullscreen();
  }
  if (el?.webkitRequestFullscreen) {
    return el.webkitRequestFullscreen();
  }
};

const formatClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

export default function StudentSoalRunner({
  soalSet,
  questions,
  currentStudent,
  isAdminPreview = false,
  activeTahunPelajaran = DEFAULT_TAHUN_PELAJARAN,
  activeSemester = DEFAULT_SEMESTER,
  soalSetTpLink,
  tpList,
  asesmenHarianSoalLinks,
  agendaList,
  administrasiConnected = false,
  onSumatifSynced,
  onExit,
  onFirestoreError,
  isDarkMode = false,
  onToggleDarkMode,
}: StudentSoalRunnerProps) {
  // Order all questions & optionally shuffle once per session
  const [orderedQuestions] = useState<SoalQuestion[]>(() => {
    const sorted = [...questions].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const shuffledOpts = sorted.map(q => {
      const opts = [...q.options];
      const correctOpt = opts[q.correctAnswer];
      if (soalSet.shuffleOptions && !isAdminPreview) {
        for (let i = opts.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [opts[i], opts[j]] = [opts[j], opts[i]];
        }
      }
      const newCorrectIndex = opts.findIndex(o => o === correctOpt);
      return {
        ...q,
        options: opts as [SoalOption, SoalOption, SoalOption, SoalOption],
        correctAnswer: (newCorrectIndex >= 0 ? newCorrectIndex : 0) as 0 | 1 | 2 | 3,
      };
    });

    if (soalSet.shuffleQuestions && !isAdminPreview) {
      const copy = [...shuffledOpts];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy as SoalQuestion[];
    }
    return shuffledOpts as SoalQuestion[];
  });

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [isCompleted, setIsCompleted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [finalResult, setFinalResult] = useState<{
    score: number;
    correctCount: number;
    wrongCount: number;
    durationSeconds: number;
    syncedTpKode?: string;
    syncedKind?: SumatifTargetKind;
    syncedAsesmenMateriList?: string[];
    syncWarning?: string;
  } | null>(null);

  const [startTime] = useState<number>(() => Date.now());
  const [isFullscreenActive, setIsFullscreenActive] = useState<boolean>(() => !!getFullscreenElement());
  const [isEnteringFullscreen, setIsEnteringFullscreen] = useState<boolean>(
    () => !isAdminPreview && Boolean(soalSet.isFullScreen) && !getFullscreenElement()
  );
  const hasEnteredFullscreenRef = useRef<boolean>(!!getFullscreenElement());
  const [localCheatingAttempts, setLocalCheatingAttempts] = useState(0);
  const [localCheatingDetails, setLocalCheatingDetails] = useState<string[]>([]);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  const isPerSoal = soalSet.timerMode === 'per_soal';
  const [titleTimeLeft, setTitleTimeLeft] = useState<number>(() =>
    !isPerSoal && soalSet.titleTimerSeconds > 0 ? soalSet.titleTimerSeconds : 0
  );

  const getQuestionDuration = (q: SoalQuestion | undefined) => {
    if (!q) return soalSet.defaultQuestionTimerSeconds || 30;
    return q.timerSeconds > 0 ? q.timerSeconds : (soalSet.defaultQuestionTimerSeconds || 30);
  };

  const [questionTimeLeft, setQuestionTimeLeft] = useState<number>(() =>
    isPerSoal && orderedQuestions[0] ? getQuestionDuration(orderedQuestions[0]) : 0
  );

  const hasSubmittedRef = useRef(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const cheatingAttemptsRef = useRef(localCheatingAttempts);
  cheatingAttemptsRef.current = localCheatingAttempts;
  const cheatingDetailsRef = useRef(localCheatingDetails);
  cheatingDetailsRef.current = localCheatingDetails;

  const currentQuestion = orderedQuestions[currentIndex];
  const sessionCourseId = `soal_${soalSet.id}`;

  // Calculate live score
  const liveScore = useMemo(() => {
    if (orderedQuestions.length === 0) return 0;
    let correct = 0;
    orderedQuestions.forEach(q => {
      if (answers[q.id] === q.correctAnswer) correct++;
    });
    return Math.round((correct / orderedQuestions.length) * 100);
  }, [answers, orderedQuestions]);

  // 1. Sync active_sessions (reuses existing monitoring infrastructure!)
  useEffect(() => {
    if (isAdminPreview || !currentStudent || isCompleted) return;

    const sessionRef = doc(db, 'active_sessions', `${currentStudent.id}_${sessionCourseId}`);
    const pingSession = async () => {
      try {
        await setDoc(
          sessionRef,
          {
            studentId: currentStudent.id,
            studentName: currentStudent.nama,
            courseId: sessionCourseId,
            courseTitle: soalSet.title,
            status: 'working',
            currentScore: liveScore,
            kelas: currentStudent.kelas,
            lastActive: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        console.error('Error pinging soal session:', err);
      }
    };

    pingSession();
    const interval = setInterval(pingSession, 25000);
    return () => clearInterval(interval);
  }, [isAdminPreview, currentStudent, isCompleted, sessionCourseId, soalSet.title, liveScore]);

  // 2. Immediate fullscreen entry + anti-cheating listener (matches Kelola Materi monitoring!)
  useEffect(() => {
    if (isAdminPreview || !soalSet.isFullScreen || isCompleted) {
      setIsEnteringFullscreen(false);
      return;
    }
    if (getFullscreenElement()) {
      hasEnteredFullscreenRef.current = true;
      setIsFullscreenActive(true);
      setIsEnteringFullscreen(false);
      return;
    }
    let cancelled = false;
    requestBrowserFullscreen()
      .then(() => {
        if (!cancelled && getFullscreenElement()) {
          hasEnteredFullscreenRef.current = true;
          setIsFullscreenActive(true);
          setIsEnteringFullscreen(false);
        }
      })
      .catch(() => {});
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setIsEnteringFullscreen(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAdminPreview, soalSet.isFullScreen, isCompleted]);

  useEffect(() => {
    if (isAdminPreview || !currentStudent || !soalSet.isFullScreen || isCompleted) return;
    let active = true;

    const logCheating = async (desc: string) => {
      if (!active) return;
      setLocalCheatingAttempts(prev => prev + 1);
      const entry = JSON.stringify({
        type: 'violation',
        time: new Date().toISOString(),
        desc,
      });
      setLocalCheatingDetails(prev => [...prev, entry]);
      try {
        const sessionRef = doc(db, 'active_sessions', `${currentStudent.id}_${sessionCourseId}`);
        await setDoc(
          sessionRef,
          {
            studentId: currentStudent.id,
            studentName: currentStudent.nama,
            courseId: sessionCourseId,
            courseTitle: soalSet.title,
            kelas: currentStudent.kelas,
            status: 'working',
            cheatingAttempts: increment(1),
            cheatingDetails: arrayUnion(entry),
            lastActive: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        console.error('Error logging soal cheating:', err);
      }
    };

    const handleFullscreenChange = () => {
      const isFull = !!getFullscreenElement();
      const wasFull = hasEnteredFullscreenRef.current;
      if (isFull) {
        hasEnteredFullscreenRef.current = true;
        setIsEnteringFullscreen(false);
      }
      setIsFullscreenActive(isFull);
      if (wasFull && !isFull && !hasSubmittedRef.current) {
        logCheating('Keluar dari layar penuh');
      }
    };

    const handleBlur = () => {
      if (hasEnteredFullscreenRef.current && !hasSubmittedRef.current) {
        logCheating('Membuka tab/jendela lain');
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
    window.addEventListener('blur', handleBlur);
    return () => {
      active = false;
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
      window.removeEventListener('blur', handleBlur);
    };
  }, [isAdminPreview, currentStudent, soalSet.isFullScreen, soalSet.title, sessionCourseId, isCompleted]);

  const handleExit = () => {
    if (getFullscreenElement()) {
      (document.exitFullscreen?.() || (document as any).webkitExitFullscreen?.())?.catch?.(() => {});
    }
    onExit();
  };

  // 3. Submit handler
  const submitExam = async () => {
    if (hasSubmittedRef.current || isSubmitting) return;
    hasSubmittedRef.current = true;
    setIsSubmitting(true);
    setShowSubmitConfirm(false);

    const latestAnswers = answersRef.current;
    let correctCount = 0;
    orderedQuestions.forEach(q => {
      if (latestAnswers[q.id] === q.correctAnswer) correctCount++;
    });
    const total = orderedQuestions.length || 1;
    const score = Math.round((correctCount / total) * 100);
    const wrongCount = orderedQuestions.length - correctCount;
    const durationSeconds = Math.max(1, Math.floor((Date.now() - startTime) / 1000));
    const completedAtIso = new Date().toISOString();

    let syncedTpKode: string | undefined;
    let syncedKind: SumatifTargetKind | undefined;
    const syncedAsesmenMateriList: string[] = [];
    const syncWarnings: string[] = [];
    let anyScoreSynced = false;

    if (!isAdminPreview && currentStudent) {
      try {
        const assessmentId = buildScopedAssessmentDocId(
          currentStudent.id,
          sessionCourseId,
          activeTahunPelajaran,
          activeSemester
        );
        const assessmentRef = doc(db, 'assessments', assessmentId);
        let nextAttemptCount = 1;
        try {
          const existingSnap = await getDoc(assessmentRef);
          if (existingSnap.exists()) {
            const prevCount = Math.max(1, Number((existingSnap.data() as any)?.attemptCount || 1));
            nextAttemptCount = prevCount + 1;
          }
        } catch {
          // ignore read failure and fall back to 1
        }

        await setDoc(assessmentRef, {
          studentId: currentStudent.id,
          studentNis: currentStudent.nis || '',
          studentName: currentStudent.nama,
          studentKelas: currentStudent.kelas,
          courseId: sessionCourseId,
          courseTitle: soalSet.title,
          tahunPelajaran: activeTahunPelajaran,
          semester: activeSemester,
          isSoal: true,
          attemptCount: nextAttemptCount,
          score,
          wrongAnswers: wrongCount,
          durationSeconds,
          cheatingAttempts: cheatingAttemptsRef.current,
          cheatingDetails: cheatingDetailsRef.current,
          completedAt: completedAtIso,
        });

        await deleteDoc(doc(db, 'active_sessions', `${currentStudent.id}_${sessionCourseId}`)).catch(() => {});

        await addDoc(collection(db, 'notifications'), {
          type: 'course_completion',
          studentId: currentStudent.id,
          studentName: currentStudent.nama,
          courseId: sessionCourseId,
          courseTitle: soalSet.title,
          score,
          timestamp: completedAtIso,
        });
      } catch (err) {
        onFirestoreError?.(err, 'write', 'assessments');
      }

      const isSumatifSet =
        soalSetTpLink?.soalType === 'sumatif' || soalSet.soalType === 'sumatif';
      const linkedTpId = (soalSetTpLink?.tpId || '').trim();
      const linkedTpKode = (soalSetTpLink?.tpKode || '').trim();
      const studentKelas = String(currentStudent.student_management?.kelas || currentStudent.kelas || '').trim();

      if (isSumatifSet) {
        if (!(linkedTpId || linkedTpKode)) {
          syncWarnings.push(
            'Paket soal Sumatif ini belum ditautkan ke Tujuan Pembelajaran (TP). Nilai tersimpan di Hasil Asesmen.'
          );
        } else if (studentKelas) {
        const foundTp = tpList?.find(
          (t) =>
            (linkedTpId && t.id === linkedTpId) ||
            (linkedTpKode && t.kodeTp?.trim().toUpperCase() === linkedTpKode.toUpperCase())
        );

        let canSyncSumatif = true;
        let resolvedTpId = foundTp?.id || linkedTpId;
        let resolvedTpKode = foundTp?.kodeTp || linkedTpKode;
        let resolvedTargetKind: SumatifTargetKind | undefined = soalSetTpLink?.sumatifTargetKind;

        if (foundTp) {
          const target = resolveSumatifTargetForTp(foundTp, soalSetTpLink?.sumatifTargetKind);
          if (target.requiresChoice || !target.resolvedKind) {
            canSyncSumatif = false;
            syncWarnings.push(
              `TP ${foundTp.kodeTp} memiliki penilaian Sumatif & Praktikum, namun guru belum memilih target pengiriman di Kelola Soal.`
            );
          } else {
            resolvedTargetKind = target.resolvedKind;
            resolvedTpKode = target.tpKode || resolvedTpKode;
          }
        }

        if (canSyncSumatif) {
          const sumatifPayload = {
            tahunPelajaran: activeTahunPelajaran,
            semester: activeSemester,
            kelas: studentKelas,
            tpId: resolvedTpId,
            tpKode: resolvedTpKode,
            ...(resolvedTargetKind ? { targetKind: resolvedTargetKind } : {}),
            soalSetTitle: soalSet.title,
            overwriteMode: 'highest' as const,
            entries: [
              {
                studentId: currentStudent.id,
                studentNis: currentStudent.nis || '',
                studentName: currentStudent.nama || '',
                score,
                completedAt: completedAtIso,
                forceActiveSubmit: true,
              },
            ],
          };
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const syncRes = administrasiConnected
                ? await syncSumatifScoreToMysql(sumatifPayload)
                : await syncSumatifScoreToFirestore(db, sumatifPayload);
              syncedTpKode = resolvedTpKode;
              syncedKind = syncRes?.targetKind || resolvedTargetKind;
              anyScoreSynced = true;
              break;
            } catch (syncErr: any) {
              if (attempt === 0) {
                await new Promise((r) => setTimeout(r, 700));
              } else {
                const rawMsg = String(syncErr?.message || '');
                if (rawMsg.toLowerCase().includes('action tidak dikenal')) {
                  syncWarnings.push(
                    'Jembatan PHP MySQL (soal_api.php) belum diperbarui untuk sinkronisasi otomatis. Nilai tetap aman tersimpan & akan disinkronkan oleh guru.'
                  );
                } else {
                  syncWarnings.push(
                    `Nilai sumatif tersimpan, namun kirim otomatis ke Administrasi tertunda (${rawMsg || 'gangguan koneksi'}).`
                  );
                }
                console.warn('Auto-sync nilai sumatif TP gagal (akan disinkronkan otomatis di panel admin):', syncErr);
              }
            }
          }
        }
        }
      }

      const matchingAhLinks = Object.values(asesmenHarianSoalLinks || {}).filter((link) => {
        if (!link?.isActive || link.setId !== soalSet.id) return false;
        const linkTa = link.tahunPelajaran || DEFAULT_TAHUN_PELAJARAN;
        const linkSem = link.semester || DEFAULT_SEMESTER;
        if (linkTa !== activeTahunPelajaran || linkSem !== activeSemester) return false;
        if (!link.kelas) return true;
        return doesSoalSetMatchStudentClass(link.kelas, studentKelas);
      });

      for (const link of matchingAhLinks) {
        const matchedAgenda = agendaList?.find((ag) => ag.id === link.agendaId);
        const targetKelas = String(matchedAgenda?.kelas || link.kelas || studentKelas).trim();
        if (!targetKelas) continue;
        const ahPayload = {
          tahunPelajaran: activeTahunPelajaran,
          semester: activeSemester,
          kelas: targetKelas,
          agendaId: link.agendaId,
          tanggal: matchedAgenda?.tanggal || '',
          materi: matchedAgenda?.materi || '',
          tpId: matchedAgenda?.tpId || '',
          tpKode: matchedAgenda?.tpKode || '',
          overwriteMode: 'highest' as const,
          entries: [
            {
              studentId: currentStudent.id,
              studentNis: currentStudent.nis || '',
              studentName: currentStudent.nama || '',
              score,
              completedAt: completedAtIso,
              forceActiveSubmit: true,
            },
          ],
        };
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const ahRes = administrasiConnected
              ? await syncAsesmenHarianScoreToMysql(ahPayload)
              : await syncAsesmenHarianScoreToFirestore(db, ahPayload);
            if (ahRes?.ok) {
              const labelMateri = matchedAgenda?.materi || link.setTitle || soalSet.title;
              if (!syncedAsesmenMateriList.includes(labelMateri)) {
                syncedAsesmenMateriList.push(labelMateri);
              }
            }
            anyScoreSynced = true;
            break;
          } catch (ahErr: any) {
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 700));
            } else {
              const rawMsg = String(ahErr?.message || '');
              if (rawMsg.toLowerCase().includes('action tidak dikenal')) {
                syncWarnings.push(
                  'Jembatan PHP MySQL (soal_api.php) belum diperbarui untuk sinkronisasi otomatis Asesmen Harian.'
                );
              } else {
                syncWarnings.push(
                  `Kirim otomatis Asesmen Harian tertunda (${rawMsg || 'gangguan koneksi'}).`
                );
              }
              console.warn('Auto-sync nilai Asesmen Harian gagal (akan disinkronkan otomatis di panel admin):', ahErr);
            }
          }
        }
      }

      if (anyScoreSynced) {
        onSumatifSynced?.();
      }
    }

    setFinalResult({
      score,
      correctCount,
      wrongCount,
      durationSeconds,
      syncedTpKode,
      syncedKind,
      syncedAsesmenMateriList,
      ...(syncWarnings.length > 0 ? { syncWarning: syncWarnings.join(' ') } : {}),
    });
    setIsCompleted(true);
    setIsSubmitting(false);
  };

  // 4A. Timer Per Judul
  useEffect(() => {
    if (isPerSoal || soalSet.titleTimerSeconds <= 0 || isCompleted) return;
    const timer = setInterval(() => {
      setTitleTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          submitExam();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPerSoal, soalSet.titleTimerSeconds, isCompleted]);

  // 4B. Timer Per Soal
  useEffect(() => {
    if (!isPerSoal || isCompleted || !currentQuestion) return;
    const dur = getQuestionDuration(currentQuestion);
    setQuestionTimeLeft(dur);

    const timer = setInterval(() => {
      setQuestionTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          if (currentIndex < orderedQuestions.length - 1) {
            setCurrentIndex(i => i + 1);
          } else {
            submitExam();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isPerSoal, currentIndex, isCompleted, currentQuestion?.id]);

  // Empty guard
  if (orderedQuestions.length === 0) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6 font-sans transition-colors">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 max-w-md w-full text-center shadow-sm space-y-4">
          <div className="w-14 h-14 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center mx-auto">
            <ClipboardList size={28} />
          </div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">Belum Ada Soal Aktif</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Kartu soal "{soalSet.title}" belum memiliki butir soal yang diaktifkan.
          </p>
          <button
            onClick={handleExit}
            className="w-full py-3 bg-brand hover:bg-brand-hover text-white rounded-xl font-bold text-sm transition-colors cursor-pointer"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  // Completion screen
  if (isCompleted && finalResult) {
    const canSeeScore = true;
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 md:p-8 font-sans transition-colors">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-md text-center">
          <div className="bg-emerald-600 px-8 py-9 text-white">
            <div className="w-16 h-16 bg-white/15 border border-white/25 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <CheckCircle size={34} className="text-white" />
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight mb-1">
              {isAdminPreview ? 'Pratinjau Selesai!' : 'Jawaban Terkirim!'}
            </h2>
            <p className="text-emerald-50 text-sm font-medium">{soalSet.title}</p>
          </div>

          <div className="p-6 md:p-8 space-y-6">
            {canSeeScore ? (
              <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-3">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Skor Akhir</p>
                <p
                  className={`text-6xl font-black font-mono tabular-nums ${
                    finalResult.score >= 80
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : finalResult.score >= 60
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {finalResult.score}
                </p>
                <div className="flex items-center justify-center gap-4 text-xs font-bold pt-3 border-t border-slate-200 dark:border-slate-700 tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400">Benar: {finalResult.correctCount}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="text-rose-700 dark:text-rose-400">Salah: {finalResult.wrongCount}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="text-slate-600 dark:text-slate-300 font-mono">{formatClock(finalResult.durationSeconds)}</span>
                </div>
              </div>
            ) : (
              <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-2xl p-6 space-y-2">
                <Eye size={26} className="text-brand dark:text-blue-400 mx-auto" />
                <p className="font-extrabold text-slate-900 dark:text-white">Jawaban Anda Sudah Disimpan</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Guru menyembunyikan skor sementara pada paket soal ini. Nilai telah dikirim ke sistem guru.
                </p>
              </div>
            )}

            {finalResult.syncedKind && (
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                Nilai otomatis tercatat ke {finalResult.syncedKind === 'praktikum' ? 'Praktikum TP' : 'Sumatif TP'}
                {finalResult.syncedTpKode ? ` (${finalResult.syncedTpKode})` : ''}.
              </div>
            )}

            {finalResult.syncedAsesmenMateriList && finalResult.syncedAsesmenMateriList.length > 0 && (
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                Nilai otomatis tercatat ke Asesmen Harian ({finalResult.syncedAsesmenMateriList.join(', ')}).
              </div>
            )}

            {finalResult.syncWarning && (
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-4 py-2.5 text-xs font-bold text-amber-800 dark:text-amber-200">
                {finalResult.syncWarning}
              </div>
            )}

            <button
              onClick={handleExit}
              className="w-full py-3.5 bg-brand hover:bg-brand-hover text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Home size={18} />
              <span>{isAdminPreview ? 'Kembali ke Kelola Soal' : 'Kembali ke Dashboard'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const answeredCount = Object.keys(answers).length;
  const maxQDuration = getQuestionDuration(currentQuestion);
  const qTimeRatio = isPerSoal && maxQDuration > 0 ? Math.max(0, Math.min(100, (questionTimeLeft / maxQDuration) * 100)) : 100;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors">
      {/* Fullscreen Anti-Cheating Guard Overlay */}
      {!isAdminPreview && soalSet.isFullScreen && !isFullscreenActive && !isEnteringFullscreen && !isCompleted && (
        <div className="fixed inset-0 bg-slate-900 z-[999] flex flex-col items-center justify-center p-6 text-center">
          <div className="w-20 h-20 bg-white/10 rounded-2xl flex items-center justify-center mb-6 border border-white/15">
            <Maximize size={40} className="text-white" />
          </div>
          <h2 className="text-2xl md:text-3xl font-extrabold text-white mb-3">Wajib Layar Penuh</h2>
          <p className="text-slate-300 max-w-md mb-8 leading-relaxed text-sm">
            Guru mewajibkan soal ini dikerjakan dalam mode layar penuh (Fullscreen).
            <br />
            <br />
            <strong>Peringatan!</strong> Keluar dari layar penuh atau membuka tab lain saat ujian berlangsung akan langsung tercatat di sistem pemantauan guru.
          </p>
          <button
            onClick={() => requestBrowserFullscreen().catch(console.error)}
            className="px-7 py-3.5 bg-brand hover:bg-brand-hover text-white rounded-xl font-bold shadow-lg transition-colors cursor-pointer"
          >
            Masuk Layar Penuh Sekarang
          </button>
        </div>
      )}

      {/* Header */}
      <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 md:px-8 h-16 sticky top-0 z-20 flex items-center justify-between gap-4 transition-colors">
        <div className="min-w-0 flex items-center gap-3">
          {(isAdminPreview || !soalSet.isFullScreen) && (
            <button
              onClick={() => {
                if (!isAdminPreview && currentStudent) {
                  deleteDoc(doc(db, 'active_sessions', `${currentStudent.id}_${sessionCourseId}`)).catch(() => {});
                }
                handleExit();
              }}
              className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl transition-colors shrink-0 cursor-pointer"
              title="Keluar"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-semibold">
              {isAdminPreview && (
                <span className="text-amber-700 dark:text-amber-400 font-bold">Mode Pratinjau Admin</span>
              )}
              {!isAdminPreview && soalSet.isFullScreen && (
                <span className="text-rose-700 dark:text-rose-400 font-bold inline-flex items-center gap-1">
                  <ShieldAlert size={12} />
                  Layar Penuh Terpantau
                </span>
              )}
            </div>
            <h1 className="font-extrabold text-slate-900 dark:text-white text-sm md:text-base truncate">{soalSet.title}</h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
          {/* Timer Badge */}
          {isPerSoal ? (
            <div
              className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 font-mono font-bold text-xs md:text-sm ${
                questionTimeLeft <= 5
                  ? 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                  : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
              }`}
            >
              <Clock size={14} />
              <span>{questionTimeLeft}s</span>
            </div>
          ) : soalSet.titleTimerSeconds > 0 ? (
            <div
              className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 font-mono font-bold text-xs md:text-sm ${
                titleTimeLeft <= 60
                  ? 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                  : 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-brand dark:text-blue-300'
              }`}
            >
              <Clock size={14} />
              <span>{formatClock(titleTimeLeft)}</span>
            </div>
          ) : (
            <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hidden sm:flex items-center gap-1.5">
              <Clock size={14} />
              <span>Tanpa Batas</span>
            </div>
          )}

          {/* Question Counter */}
          <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-extrabold text-slate-800 dark:text-slate-100 font-mono">
            {currentIndex + 1} / {orderedQuestions.length}
          </div>

          {onToggleDarkMode && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              title={isDarkMode ? 'Mode Terang' : 'Mode Gelap'}
              aria-label={isDarkMode ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 transition-colors cursor-pointer"
            >
              {isDarkMode ? <Sun size={16} className="text-amber-400" /> : <Moon size={16} />}
            </button>
          )}
        </div>
      </header>

      {/* Per-question timer progress bar */}
      {isPerSoal && (
        <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800">
          <div
            className={`h-full transition-all duration-1000 ease-linear ${
              questionTimeLeft <= 5 ? 'bg-red-500' : 'bg-amber-500'
            }`}
            style={{ width: `${qTimeRatio}%` }}
          />
        </div>
      )}

      {/* Main Question Body */}
      <main className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-4xl mx-auto space-y-5">
          {/* Palette Nomor Soal (Hanya di mode per_judul supaya tidak loncat waktu di mode per_soal) */}
          {!isPerSoal && orderedQuestions.length > 1 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex items-center gap-2 flex-wrap shadow-2xs tabular-nums">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400 mr-1">
                Navigasi ({answeredCount}/{orderedQuestions.length}):
              </span>
              {orderedQuestions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const isAnswered = answers[q.id] !== undefined;
                return (
                  <button
                    key={q.id}
                    onClick={() => setCurrentIndex(idx)}
                    className={`w-8 h-8 rounded-lg font-mono font-bold text-xs transition-all cursor-pointer ${
                      isCurrent
                        ? 'bg-brand text-white ring-2 ring-brand/25'
                        : isAnswered
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          )}

          {/* Card Soal Aktif */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 md:p-8 shadow-2xs space-y-6">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="px-3 py-1 bg-slate-900 dark:bg-slate-800 text-white rounded-lg text-xs font-bold font-mono tabular-nums">
                Pertanyaan #{currentIndex + 1}
              </span>
              {isPerSoal && (
                <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                  Mode Per Soal · Lanjut otomatis saat waktu habis
                </span>
              )}
            </div>

            {/* Gambar Soal jika ada */}
            {currentQuestion.questionImage && (
              <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3 flex flex-col items-center">
                <img
                  src={currentQuestion.questionImage}
                  alt={`Gambar Soal ${currentIndex + 1}`}
                  onClick={() => setLightboxImg(currentQuestion.questionImage || null)}
                  className="max-h-72 w-auto object-contain rounded-lg cursor-zoom-in"
                />
                <span className="text-[11px] font-medium text-slate-400 mt-1.5">Klik gambar untuk memperbesar</span>
              </div>
            )}

            {/* Teks Soal */}
            {currentQuestion.questionText && (
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white leading-relaxed whitespace-pre-wrap">
                {currentQuestion.questionText}
              </h2>
            )}

            {/* Opsi Jawaban */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
              {currentQuestion.options.map((opt, optIdx) => {
                if (!opt?.text?.trim() && !opt?.image?.trim()) return null;
                const isSelected = answers[currentQuestion.id] === optIdx;
                return (
                  <button
                    key={optIdx}
                    type="button"
                    onClick={() =>
                      setAnswers(prev => ({
                        ...prev,
                        [currentQuestion.id]: optIdx,
                      }))
                    }
                    className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 group cursor-pointer active:scale-[0.99] ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/60 border-brand ring-2 ring-brand/20'
                        : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-brand/50 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-brand text-white'
                          : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 group-hover:bg-blue-100 dark:group-hover:bg-blue-900/50 group-hover:text-brand dark:group-hover:text-blue-300'
                      }`}
                    >
                      {OPTION_LABELS[optIdx]}
                    </span>

                    <div className="flex-1 min-w-0 space-y-2">
                      {opt.text && (
                        <p className={`text-sm md:text-base font-semibold break-words ${isSelected ? 'text-blue-950 dark:text-blue-100' : 'text-slate-800 dark:text-slate-200'}`}>
                          {opt.text}
                        </p>
                      )}
                      {opt.image && (
                        <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 w-fit">
                          <img
                            src={opt.image}
                            alt={`Opsi ${OPTION_LABELS[optIdx]}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setLightboxImg(opt.image || null);
                            }}
                            className="max-h-36 w-auto object-contain rounded cursor-zoom-in"
                          />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Footer Navigation */}
            <div className="pt-5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
              {!isPerSoal ? (
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex(i => Math.max(0, i - 1))}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs md:text-sm disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <ArrowLeft size={16} />
                  Sebelumnya
                </button>
              ) : (
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  Soal {currentIndex + 1} dari {orderedQuestions.length}
                </div>
              )}

              {currentIndex < orderedQuestions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIndex(i => i + 1)}
                  className="px-5 py-2.5 bg-brand hover:bg-brand-hover text-white rounded-xl font-bold text-xs md:text-sm flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span>Soal Berikutnya</span>
                  <ArrowRight size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowSubmitConfirm(true)}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs md:text-sm flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Send size={16} />
                  <span>{isSubmitting ? 'Mengirim...' : 'Kumpulkan Jawaban'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Modal Konfirmasi Kumpulkan */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-xl space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-400 rounded-xl flex items-center justify-center shrink-0">
                <Send size={20} />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">Kumpulkan Jawaban?</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-medium mt-1">
                  Anda telah menjawab{' '}
                  <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                    {answeredCount} dari {orderedQuestions.length}
                  </span>{' '}
                  soal.
                  {answeredCount < orderedQuestions.length && (
                    <span className="text-amber-700 dark:text-amber-400 font-bold block mt-1.5">
                      <AlertTriangle size={12} className="inline mr-1" />
                      Masih ada {orderedQuestions.length - answeredCount} soal yang belum dipilih.
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={submitExam}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs cursor-pointer"
              >
                {isSubmitting ? 'Mengirim...' : 'Ya, Kumpulkan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Image */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-[140] flex items-center justify-center p-4 cursor-zoom-out"
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setLightboxImg(null)}
              className="absolute -top-3 -right-3 w-9 h-9 bg-white text-slate-900 rounded-full shadow-lg flex items-center justify-center font-black"
            >
              <X size={18} />
            </button>
            <img
              src={lightboxImg}
              alt="Perbesar Gambar"
              className="max-w-full max-h-[85vh] rounded-2xl object-contain bg-white p-2 shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
