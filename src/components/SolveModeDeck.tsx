import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Flag,
  CheckCircle2,
  BookmarkPlus,
  X,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { Paper } from '../types';
import { StudyProject } from '../types/workspace';
import { useAuth } from '../context/AuthContext';
import {
  computeRemainingSeconds,
  createInitialSolveSession,
  detectSolveSyncMode,
  OmrOption,
  OmrQuestionStatus,
  SolvePersistenceStatus,
  SolveSession,
  solveSessionService,
  SolveSyncMode,
} from '../services/solveSessionService';
import { workspaceService } from '../services/workspaceService';
import { ActiveSnipSurface, PaperViewer } from './PaperViewer';
import { ConfirmDialog } from './ConfirmDialog';

interface SolveModeDeckProps {
  paper: Paper;
  onDownload: () => void;
  isDownloading?: boolean;
  onRequestSnip?: (surface: ActiveSnipSurface) => void;
  onExitSolveMode: () => void;
  onSyncedToRevisionQueue?: (projectTitle: string, syncedCount: number, projectId: string) => void;
}

const DURATION_PRESETS = [30, 60, 90, 120, 180];
const QUESTION_PRESETS = [15, 25, 30, 40, 60, 90, 180];
const OMR_OPTIONS: OmrOption[] = ['A', 'B', 'C', 'D'];

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export const SolveModeDeck: React.FC<SolveModeDeckProps> = ({
  paper,
  onDownload,
  isDownloading = false,
  onRequestSnip,
  onExitSolveMode,
  onSyncedToRevisionQueue,
}) => {
  const { currentUser } = useAuth();
  const userScopeId = currentUser?.id || 'guest';

  const [session, setSession] = useState<SolveSession>(() =>
    createInitialSolveSession({
      paperId: paper.id,
      paperTitle: paper.title,
      subject: paper.subject,
      examBoard: paper.examBoard,
      year: paper.year,
      userScopeId,
      durationMinutes: paper.timeAllowedMinutes && paper.timeAllowedMinutes > 0 ? paper.timeAllowedMinutes : 180,
      questionCount: 40,
    })
  );
  const [remainingSec, setRemainingSec] = useState<number>(() =>
    computeRemainingSeconds(session)
  );
  const [persistenceStatus, setPersistenceStatus] = useState<SolvePersistenceStatus>('idle');
  const [syncMode, setSyncMode] = useState<SolveSyncMode>(() => detectSolveSyncMode());
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [mobilePane, setMobilePane] = useState<'paper' | 'omr'>('paper');
  const [currentPaperPage, setCurrentPaperPage] = useState<number>(1);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);

  // Sync Revisit items -> Study Project Revision Queue
  const [projects, setProjects] = useState<StudyProject[]>(() => workspaceService.getProjects());
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [isSyncingRevisits, setIsSyncingRevisits] = useState(false);
  const [revisitSyncFeedback, setRevisitSyncFeedback] = useState<string | null>(null);

  useEffect(() => {
    const refreshProjects = () => {
      const list = workspaceService.getProjects();
      setProjects(list);
      setTargetProjectId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        const linked = list.find((p) => p.paperIds.includes(paper.id));
        return (linked || list[0])?.id || '';
      });
    };
    refreshProjects();
    window.addEventListener('studify:workspace-updated', refreshProjects);
    return () => window.removeEventListener('studify:workspace-updated', refreshProjects);
  }, [paper.id]);

  // Load persisted solve session for (paper.id, userScopeId)
  useEffect(() => {
    let active = true;
    setSessionNotice(null);
    setSaveError(null);

    const hydrate = async () => {
      const loaded = await solveSessionService.getSession(paper.id, userScopeId);
      if (!active) return;

      if (loaded.quarantinedNotice) {
        setSessionNotice(loaded.quarantinedNotice);
      }

      if (loaded.session) {
        setSession(loaded.session);
        setRemainingSec(computeRemainingSeconds(loaded.session));
        setMobilePane(loaded.session.lastActiveTab === 'omr' ? 'omr' : 'paper');
        setPersistenceStatus('saved_local');
      } else {
        const fresh = createInitialSolveSession({
          paperId: paper.id,
          paperTitle: paper.title,
          subject: paper.subject,
          examBoard: paper.examBoard,
          year: paper.year,
          userScopeId,
          durationMinutes: paper.timeAllowedMinutes && paper.timeAllowedMinutes > 0 ? paper.timeAllowedMinutes : 180,
          questionCount: 40,
        });
        setSession(fresh);
        setRemainingSec(computeRemainingSeconds(fresh));
        setPersistenceStatus('idle');
      }
      setSyncMode(detectSolveSyncMode());
    };

    void hydrate();
    return () => {
      active = false;
    };
  }, [paper.id, paper.title, paper.subject, paper.examBoard, paper.year, paper.timeAllowedMinutes, userScopeId]);

  // Cross-tab updates
  useEffect(() => {
    const unsub = solveSessionService.subscribeCrossTabUpdates((payload) => {
      if (payload.paperId === paper.id && payload.scopeId === userScopeId) {
        void solveSessionService.getSession(paper.id, userScopeId).then((res) => {
          if (res.session) {
            setSession(res.session);
            setRemainingSec(computeRemainingSeconds(res.session));
          }
        });
      }
    });
    return unsub;
  }, [paper.id, userScopeId]);

  // Wall-clock countdown interval (immune to browser throttling drift)
  useEffect(() => {
    setRemainingSec(computeRemainingSeconds(session));
    if (session.isPaused || session.isEnded) return;
    const id = window.setInterval(() => {
      setRemainingSec(computeRemainingSeconds(session));
    }, 500);
    return () => window.clearInterval(id);
  }, [session]);

  const persistSession = useCallback(async (next: SolveSession) => {
    setSession(next);
    setRemainingSec(computeRemainingSeconds(next));
    setPersistenceStatus('saving');
    setSaveError(null);
    const res = await solveSessionService.saveSession(next);
    setSyncMode(res.syncMode);
    setPersistenceStatus(res.status);
    if (res.status === 'save_failed' && res.error) {
      setSaveError(res.error);
    } else if (res.session) {
      setSession(res.session);
    }
  }, []);

  const handleTogglePause = () => {
    if (session.isEnded) return;
    const now = Date.now();
    if (session.isPaused) {
      const rem = Math.max(0, session.remainingSecAtPause ?? session.durationMinutes * 60);
      void persistSession({
        ...session,
        isPaused: false,
        deadlineMs: now + rem * 1000,
        remainingSecAtPause: null,
      });
    } else {
      const rem = computeRemainingSeconds(session, now);
      void persistSession({
        ...session,
        isPaused: true,
        deadlineMs: null,
        remainingSecAtPause: rem,
      });
    }
  };

  const handleConfirmReset = async () => {
    setIsResetConfirmOpen(false);
    const fresh = createInitialSolveSession({
      paperId: paper.id,
      paperTitle: paper.title,
      subject: paper.subject,
      examBoard: paper.examBoard,
      year: paper.year,
      userScopeId,
      durationMinutes: session.durationMinutes,
      questionCount: session.questionCount,
      linkedProjectId: targetProjectId || undefined,
    });
    setRevisitSyncFeedback(null);
    await persistSession(fresh);
  };

  const handleEndSession = () => {
    const rem = computeRemainingSeconds(session);
    void persistSession({
      ...session,
      isEnded: true,
      isPaused: true,
      deadlineMs: null,
      remainingSecAtPause: rem,
      endedAt: new Date().toISOString(),
    });
  };

  const handleDurationChange = (minutes: number) => {
    const now = Date.now();
    const fresh = {
      ...session,
      durationMinutes: minutes,
      startedAtMs: now,
      deadlineMs: session.isPaused || session.isEnded ? null : now + minutes * 60 * 1000,
      remainingSecAtPause: session.isPaused ? minutes * 60 : null,
      isEnded: false,
    };
    void persistSession(fresh);
  };

  const handleQuestionCountChange = (count: number) => {
    void persistSession({
      ...session,
      questionCount: count,
    });
  };

  const handleSelectOption = (qNum: number, opt: OmrOption) => {
    if (session.isEnded) return;
    const prev = session.omrEntries[qNum] || { updatedAt: new Date().toISOString() };
    const nextOpt = prev.selectedOption === opt ? undefined : opt;
    const nextStatus: OmrQuestionStatus | undefined =
      nextOpt && !prev.status ? 'solved' : !nextOpt && prev.status === 'solved' ? undefined : prev.status;

    const nextEntries = { ...session.omrEntries };
    if (!nextOpt && !nextStatus) {
      delete nextEntries[qNum];
    } else {
      nextEntries[qNum] = {
        selectedOption: nextOpt,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
    }

    void persistSession({
      ...session,
      omrEntries: nextEntries,
    });
  };

  const handleToggleQuestionStatus = (qNum: number, status: OmrQuestionStatus) => {
    if (session.isEnded) return;
    const prev = session.omrEntries[qNum] || { updatedAt: new Date().toISOString() };
    const nextStatus = prev.status === status ? undefined : status;
    const nextEntries = { ...session.omrEntries };
    if (!prev.selectedOption && !nextStatus) {
      delete nextEntries[qNum];
    } else {
      nextEntries[qNum] = {
        selectedOption: prev.selectedOption,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
    }
    void persistSession({
      ...session,
      omrEntries: nextEntries,
    });
  };

  const stats = useMemo(() => {
    let solved = 0;
    let guess = 0;
    let revisit = 0;
    const revisitQuestions: number[] = [];

    for (let q = 1; q <= session.questionCount; q += 1) {
      const entry = session.omrEntries[q];
      if (!entry) continue;
      if (entry.status === 'revisit') {
        revisit += 1;
        revisitQuestions.push(q);
      } else if (entry.status === 'guess') {
        guess += 1;
      } else if (entry.status === 'solved' || entry.selectedOption) {
        solved += 1;
      }
    }

    const attempted = solved + guess + revisit;
    const unanswered = Math.max(0, session.questionCount - attempted);
    return { solved, guess, revisit, unanswered, revisitQuestions };
  }, [session.omrEntries, session.questionCount]);

  const handleSyncRevisits = async () => {
    if (stats.revisitQuestions.length === 0 || isSyncingRevisits) return;
    setIsSyncingRevisits(true);
    setRevisitSyncFeedback(null);

    try {
      let resolvedProjectId = targetProjectId;
      let resolvedProjectTitle = projects.find((p) => p.id === resolvedProjectId)?.title || '';

      if (!resolvedProjectId) {
        const created = await workspaceService.createProjectAsync({
          title: `${paper.subject || 'Exam'} Revision`,
          subject: paper.subject || '',
          examBoard: paper.examBoard || '',
          color: 'cyan',
          description: 'Created from Solve Mode revisit sync.',
        });
        if (created.error || !created.project) {
          throw created.error || new Error('Could not create a Study Project for revision items.');
        }
        resolvedProjectId = created.project.id;
        resolvedProjectTitle = created.project.title;
        setTargetProjectId(resolvedProjectId);
        setProjects(workspaceService.getProjects());
      }

      const safePage = Number.isInteger(currentPaperPage) && currentPaperPage >= 1 && currentPaperPage <= 5000
        ? currentPaperPage
        : 1;

      const entries = stats.revisitQuestions.map((qNum) => {
        const entry = session.omrEntries[qNum];
        const chosenText = entry?.selectedOption ? `Marked option ${entry.selectedOption}` : 'Unanswered';
        return {
          questionNumber: qNum,
          questionLabel: `Q${qNum}`,
          pageNumber: safePage,
          note: `Solve Mode revisit · ${chosenText}`,
        };
      });

      const res = await workspaceService.syncOmrRevisitItemsAsync(
        resolvedProjectId,
        { id: paper.id, title: paper.title },
        entries
      );

      if (res.error) {
        throw res.error;
      }

      setRevisitSyncFeedback(`Synced ${res.syncedCount} revisit question${res.syncedCount === 1 ? '' : 's'} to "${resolvedProjectTitle}".`);
      onSyncedToRevisionQueue?.(resolvedProjectTitle, res.syncedCount, resolvedProjectId);
    } catch (err: any) {
      setRevisitSyncFeedback(err?.message || 'Could not sync revisit questions.');
    } finally {
      setIsSyncingRevisits(false);
    }
  };

  const persistenceLabel =
    persistenceStatus === 'saving'
      ? 'Saving...'
      : persistenceStatus === 'save_failed'
      ? 'Save failed'
      : persistenceStatus === 'saved_local'
      ? 'Saved locally'
      : 'Ready';

  return (
    <div className="space-y-4">
      {/* Top Solve Mode Control Bar */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-3.5 sm:p-4 shadow-[var(--shadow-card)] space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-[var(--text-primary)]">Split-Screen Solve Mode</span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
              <span className="font-medium text-[var(--color-blue)]">Manual Self-Tracking (No Auto-Grading)</span>
              {syncMode === 'single_tab' && (
                <>
                  <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                  <span className="text-[11px] text-[var(--text-muted)]">Single-tab local mode</span>
                </>
              )}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
              <span className="truncate max-w-md">{paper.title}</span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
              <span className={persistenceStatus === 'save_failed' ? 'text-[var(--color-red)] font-medium' : 'text-[var(--text-muted)]'}>
                {persistenceLabel}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Timer Readout */}
            <div
              className={`px-3 py-1.5 rounded-lg border font-mono tabular-nums text-sm font-bold flex items-center gap-2 ${
                remainingSec === 0 && !session.isEnded
                  ? 'bg-[var(--accent-red-bg)] border-[var(--color-red)]/35 text-[var(--color-red)]'
                  : session.isPaused
                  ? 'bg-[var(--accent-orange-bg)] border-[var(--color-orange)]/30 text-[var(--color-orange)]'
                  : 'bg-[var(--surface-elevated)] border-[var(--border-divider)] text-[var(--text-primary)]'
              }`}
              aria-live="off"
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{formatCountdown(remainingSec)}</span>
            </div>

            {!session.isEnded && (
              <button
                type="button"
                onClick={handleTogglePause}
                className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {session.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span>{session.isPaused ? 'Resume' : 'Pause'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsResetConfirmOpen(true)}
              className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>

            {!session.isEnded && (
              <button
                type="button"
                onClick={handleEndSession}
                className="btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>End Session</span>
              </button>
            )}

            <button
              type="button"
              onClick={onExitSolveMode}
              className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit</span>
            </button>
          </div>
        </div>

        {/* Duration & Question Count Settings Row */}
        <div className="pt-2.5 border-t border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span>Timer:</span>
              <select
                value={session.durationMinutes}
                onChange={(e) => handleDurationChange(Number(e.target.value))}
                className="px-2 py-1 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] font-mono tabular-nums text-xs"
              >
                {DURATION_PRESETS.map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span>Questions:</span>
              <select
                value={session.questionCount}
                onChange={(e) => handleQuestionCountChange(Number(e.target.value))}
                className="px-2 py-1 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] font-mono tabular-nums text-xs"
              >
                {QUESTION_PRESETS.map((q) => (
                  <option key={q} value={q}>
                    {q} Qs
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
            <span className="text-[var(--color-green)] font-semibold">{stats.solved} Solved</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--color-orange)] font-semibold">{stats.guess} Guess</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--color-red)] font-semibold">{stats.revisit} Revisit</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--text-muted)]">{stats.unanswered} Blank</span>
          </div>
        </div>

        {(sessionNotice || saveError) && (
          <div className="p-2.5 rounded-lg bg-[var(--accent-orange-bg)] border border-[var(--color-orange)]/30 text-[var(--color-orange)] text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{saveError || sessionNotice}</span>
          </div>
        )}
      </div>

      {/* Session Ended Summary */}
      {session.isEnded && (
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-4 sm:p-5 space-y-3 shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Practice Session Ended — Self-Tracked Summary
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Sync any questions marked Revisit into a Study Project before starting a new attempt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleConfirmReset()}
              className="btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Start Fresh Attempt
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
            <div className="p-3 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-[var(--text-secondary)]">Solved</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[var(--color-green)]">{stats.solved}</div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-[var(--text-secondary)]">Guess</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[var(--color-orange)]">{stats.guess}</div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-[var(--text-secondary)]">Revisit</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[var(--color-red)]">{stats.revisit}</div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-[var(--text-secondary)]">Unanswered</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[var(--text-primary)]">{stats.unanswered}</div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Pane Switcher */}
      <div className="lg:hidden flex gap-2 p-1 rounded-xl bg-[var(--surface-main)] border border-[var(--border-divider)]">
        <button
          type="button"
          onClick={() => {
            setMobilePane('paper');
            void persistSession({ ...session, lastActiveTab: 'paper' });
          }}
          className={`flex-1 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
            mobilePane === 'paper'
              ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          Question Paper
        </button>
        <button
          type="button"
          onClick={() => {
            setMobilePane('omr');
            void persistSession({ ...session, lastActiveTab: 'omr' });
          }}
          className={`flex-1 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
            mobilePane === 'omr'
              ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          Manual OMR Sheet ({stats.revisit} Revisit)
        </button>
      </div>

      {/* Main Split-Screen Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Paper Preview + Snipper */}
        <div className={`lg:col-span-7 ${mobilePane === 'paper' ? 'block' : 'hidden lg:block'}`}>
          <PaperViewer
            paper={paper}
            onDownload={onDownload}
            isDownloading={isDownloading}
            onRequestSnip={onRequestSnip}
            onPageNumberChange={setCurrentPaperPage}
          />
        </div>

        {/* Right: Manual Digital OMR Sheet */}
        <div
          className={`lg:col-span-5 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-4 space-y-3 shadow-[var(--shadow-card)] ${
            mobilePane === 'omr' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-divider)]">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Manual Digital OMR</h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Tap A–D to record choices and flag questions for revisit.
              </p>
            </div>
          </div>

          {/* Sync Revisit Controls */}
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Flag className="w-3.5 h-3.5 text-[var(--color-red)]" />
                <span>Revisit Queue Sync</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-[var(--text-secondary)]">
                {stats.revisit} marked
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={targetProjectId}
                onChange={(e) => setTargetProjectId(e.target.value)}
                aria-label="Target study project for revisit items"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)]"
              >
                {projects.length === 0 ? (
                  <option value="">Create new "{paper.subject || 'Exam'} Revision" project</option>
                ) : (
                  projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.title}
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                disabled={stats.revisitQuestions.length === 0 || isSyncingRevisits}
                onClick={handleSyncRevisits}
                className="btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>
                  {isSyncingRevisits
                    ? 'Syncing...'
                    : `Sync Revisit (${stats.revisitQuestions.length})`}
                </span>
              </button>
            </div>

            {revisitSyncFeedback && (
              <div className="text-[11px] text-[var(--color-green)] font-medium">
                {revisitSyncFeedback}
              </div>
            )}
          </div>

          {/* Question Rows */}
          <div className="max-h-[64vh] overflow-y-auto pr-1 divide-y divide-[var(--border-divider)]">
            {Array.from({ length: session.questionCount }, (_, idx) => {
              const qNum = idx + 1;
              const entry = session.omrEntries[qNum];
              const selectedOpt = entry?.selectedOption;
              const qStatus = entry?.status;

              return (
                <div
                  key={qNum}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-9 font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                      Q{qNum}
                    </span>

                    <div className="flex items-center gap-1">
                      {OMR_OPTIONS.map((opt) => {
                        const active = selectedOpt === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            disabled={session.isEnded}
                            onClick={() => handleSelectOption(qNum, opt)}
                            aria-label={`Question ${qNum} option ${opt}`}
                            aria-pressed={active}
                            className={`w-7 h-7 rounded-full font-mono text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? 'bg-[var(--solid-blue)] text-white'
                                : 'bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={session.isEnded}
                      onClick={() => handleToggleQuestionStatus(qNum, 'solved')}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        qStatus === 'solved'
                          ? 'bg-[var(--accent-green-bg)] text-[var(--color-green)] font-semibold'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]'
                      }`}
                    >
                      Solved
                    </button>
                    <button
                      type="button"
                      disabled={session.isEnded}
                      onClick={() => handleToggleQuestionStatus(qNum, 'guess')}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        qStatus === 'guess'
                          ? 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)] font-semibold'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]'
                      }`}
                    >
                      Guess
                    </button>
                    <button
                      type="button"
                      disabled={session.isEnded}
                      onClick={() => handleToggleQuestionStatus(qNum, 'revisit')}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        qStatus === 'revisit'
                          ? 'bg-[var(--accent-red-bg)] text-[var(--color-red)] font-semibold'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]'
                      }`}
                    >
                      Revisit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={isResetConfirmOpen}
        title="Reset Solve Session"
        description="Reset the countdown timer and clear all OMR responses and status markers for this paper?"
        confirmLabel="Reset Session"
        tone="primary"
        onConfirm={handleConfirmReset}
        onCancel={() => setIsResetConfirmOpen(false)}
      />
    </div>
  );
};
