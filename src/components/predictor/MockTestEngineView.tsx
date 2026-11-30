import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Loader2,
  Play,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react';
import { EXAM_BOARDS, GRADE_LEVELS, POPULAR_SUBJECTS } from '../../data/samplePapers';
import {
  MockTestAttempt,
  MockTestConfig,
  MockTestQuestion,
  PredictedPaper,
  SavedExamPrediction,
} from '../../types/predictor';
import { ConfirmDialog } from '../ConfirmDialog';

interface MockTestEngineViewProps {
  activePrediction: SavedExamPrediction | null;
  savedPredictedPapers: PredictedPaper[];
  externalPaperToAttempt: PredictedPaper | null;
  initialFocusChapters?: string[];
  onClearExternalPaper: () => void;
  onClearFocusChapters?: () => void;
  onAttemptCompleted: (attempt: MockTestAttempt) => void;
  onToast: (msg: string, variant?: 'info' | 'error') => void;
}

function buildQuestionsFromPredictedPaper(paper: PredictedPaper): MockTestQuestion[] {
  const answerMap = new Map(paper.answerKey.map((a) => [a.questionNumber, a]));
  const items: MockTestQuestion[] = [];
  for (const section of paper.sections) {
    for (const q of section.questions) {
      const ans = answerMap.get(q.questionNumber);
      items.push({
        id: `pp-q-${q.questionNumber}`,
        questionNumber: q.questionNumber,
        questionText: q.questionText,
        type: q.type,
        marks: q.marks,
        chapter: q.chapter,
        topic: q.topic,
        options: q.options,
        correctAnswer: ans?.correctOption || ans?.modelAnswer || '',
        explanation: ans
          ? `${ans.modelAnswer}${
              ans.markingSchemePoints?.length
                ? `\n\nKey Marking Points:\n• ${ans.markingSchemePoints.join('\n• ')}`
                : ''
            }`
          : 'Refer to syllabus concept notes.',
      });
    }
  }
  return items;
}

export const MockTestEngineView: React.FC<MockTestEngineViewProps> = ({
  activePrediction,
  savedPredictedPapers,
  externalPaperToAttempt,
  initialFocusChapters,
  onClearExternalPaper,
  onClearFocusChapters,
  onAttemptCompleted,
  onToast,
}) => {
  const [stage, setStage] = useState<'setup' | 'running' | 'result'>('setup');
  const [config, setConfig] = useState<MockTestConfig>({
    subject: activePrediction?.config.subject || 'Physics',
    examBoard: activePrediction?.config.examBoard || 'CBSE',
    grade: activePrediction?.config.grade || 'Class 12',
    chapters: activePrediction?.config.selectedChapters || [],
    difficulty: 'Balanced',
    totalMarks: 25,
    durationMinutes: 35,
  });
  const [chapterInput, setChapterInput] = useState('');
  const [isStarting, setIsStarting] = useState(false);
  const [isGrading, setIsGrading] = useState(false);

  // Live exam state
  const [questions, setQuestions] = useState<MockTestQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [markedForReview, setMarkedForReview] = useState<Record<string, boolean>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [initialDurationSeconds, setInitialDurationSeconds] = useState(0);
  const [activePaperId, setActivePaperId] = useState<string | undefined>(undefined);
  const [isSubmitConfirmOpen, setIsSubmitConfirmOpen] = useState(false);

  // Result state
  const [completedAttempt, setCompletedAttempt] = useState<MockTestAttempt | null>(null);

  // Sync subject defaults if prediction changes while in setup
  useEffect(() => {
    if (stage === 'setup' && activePrediction) {
      setConfig((prev) => ({
        ...prev,
        subject: activePrediction.config.subject,
        examBoard: activePrediction.config.examBoard,
        grade: activePrediction.config.grade,
      }));
    }
  }, [activePrediction, stage]);

  // Apply targeted focus chapters when launched from Smart Recommendations or Revision Tracker
  useEffect(() => {
    if (initialFocusChapters && initialFocusChapters.length > 0) {
      setStage('setup');
      setConfig((prev) => ({
        ...prev,
        chapters: Array.from(new Set(initialFocusChapters)),
      }));
      onClearFocusChapters?.();
    }
  }, [initialFocusChapters, onClearFocusChapters]);

  // Launch directly when user clicks "Attempt as Mock Exam" from a Predicted Paper
  useEffect(() => {
    if (externalPaperToAttempt) {
      const converted = buildQuestionsFromPredictedPaper(externalPaperToAttempt);
      if (converted.length > 0) {
        const secs = Math.max(5, externalPaperToAttempt.durationMinutes) * 60;
        setConfig({
          subject: externalPaperToAttempt.config.subject,
          examBoard: externalPaperToAttempt.config.examBoard,
          grade: externalPaperToAttempt.config.grade,
          chapters: externalPaperToAttempt.config.selectedChapters || [],
          difficulty: 'Balanced',
          totalMarks: externalPaperToAttempt.totalMarks,
          durationMinutes: externalPaperToAttempt.durationMinutes,
          sourcePredictedPaperId: externalPaperToAttempt.id,
        });
        setQuestions(converted);
        setAnswers({});
        setMarkedForReview({});
        setCurrentIdx(0);
        setSecondsLeft(secs);
        setInitialDurationSeconds(secs);
        setActivePaperId(externalPaperToAttempt.id);
        setCompletedAttempt(null);
        setStage('running');
      }
      onClearExternalPaper();
    }
  }, [externalPaperToAttempt, onClearExternalPaper]);

  // Countdown timer
  useEffect(() => {
    if (stage !== 'running' || isGrading) return;
    if (secondsLeft <= 0) {
      handleFinalizeSubmit();
      return;
    }
    const timer = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, secondsLeft, isGrading]);

  const formatTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleStartCustomMock = async () => {
    if (!config.subject.trim()) {
      onToast('Please enter a subject first.', 'error');
      return;
    }

    setIsStarting(true);
    try {
      const resp = await fetch('/api/predictor/generate-mock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: config.subject,
          examBoard: config.examBoard,
          grade: config.grade,
          chapters: config.chapters,
          difficulty: config.difficulty,
          totalMarks: config.totalMarks,
          durationMinutes: config.durationMinutes,
          predictionContext: activePrediction
            ? {
                importantTopics: activePrediction.predictions.importantTopics?.slice(0, 6),
                highPriorityChapters: activePrediction.predictions.highPriorityChapters?.slice(0, 6),
              }
            : undefined,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Could not generate mock examination.');
      }

      const qs: MockTestQuestion[] = Array.isArray(data.questions) ? data.questions : [];
      if (qs.length === 0) {
        throw new Error('Mock generator returned zero questions.');
      }

      const secs = Math.max(5, config.durationMinutes) * 60;
      setQuestions(qs);
      setAnswers({});
      setMarkedForReview({});
      setCurrentIdx(0);
      setSecondsLeft(secs);
      setInitialDurationSeconds(secs);
      setActivePaperId(undefined);
      setCompletedAttempt(null);
      setStage('running');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start mock test.', 'error');
    } finally {
      setIsStarting(false);
    }
  };

  const handleFinalizeSubmit = async () => {
    setIsSubmitConfirmOpen(false);
    if (isGrading || questions.length === 0) return;

    setIsGrading(true);
    try {
      const resp = await fetch('/api/predictor/grade-mock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: config.subject,
          questions,
          answers,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.evaluation) {
        throw new Error(data.error || 'Failed to grade mock test.');
      }

      const elapsedSeconds = Math.max(1, initialDurationSeconds - secondsLeft);
      const nowIso = new Date().toISOString();
      const attempt: MockTestAttempt = {
        id: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        predictedPaperId: activePaperId,
        subject: config.subject,
        config,
        questions,
        answers,
        score: data.evaluation.totalScore,
        maxScore: data.evaluation.maxScore,
        evaluation: data.evaluation,
        durationSeconds: elapsedSeconds,
        completedAt: nowIso,
        createdAt: nowIso,
      };

      setCompletedAttempt(attempt);
      setStage('result');
      onAttemptCompleted(attempt);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error grading test.', 'error');
    } finally {
      setIsGrading(false);
    }
  };

  // STAGE 1: SETUP
  if (stage === 'setup') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="border-b border-[var(--border-divider)] pb-4">
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Target className="w-4 h-4 text-[var(--color-orange)]" />
              <span>Configure Personalized Mock Test</span>
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Launch a timed exam with live question palette, review flagging, auto-grading, and weak-topic diagnostics.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Subject</label>
              <input
                type="text"
                list="mock-subjects"
                value={config.subject}
                onChange={(e) => setConfig({ ...config, subject: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
              <datalist id="mock-subjects">
                {POPULAR_SUBJECTS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Exam Board</label>
              <select
                value={config.examBoard}
                onChange={(e) => setConfig({ ...config, examBoard: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)]"
              >
                {EXAM_BOARDS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Class / Level</label>
              <select
                value={config.grade}
                onChange={(e) => setConfig({ ...config, grade: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)]"
              >
                {GRADE_LEVELS.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Difficulty</label>
              <select
                value={config.difficulty}
                onChange={(e) => setConfig({ ...config, difficulty: e.target.value as MockTestConfig['difficulty'] })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)]"
              >
                <option value="Easy">Easy (Concept Check)</option>
                <option value="Balanced">Balanced (Board Standard)</option>
                <option value="Hard">Hard (High Order & Numericals)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Total Marks</label>
              <input
                type="number"
                min={10}
                max={120}
                value={config.totalMarks}
                onChange={(e) => setConfig({ ...config, totalMarks: Math.max(10, Number(e.target.value) || 25) })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm font-mono text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Duration (Minutes)</label>
              <input
                type="number"
                min={5}
                max={240}
                value={config.durationMinutes}
                onChange={(e) => setConfig({ ...config, durationMinutes: Math.max(5, Number(e.target.value) || 35) })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm font-mono text-[var(--text-primary)]"
              />
            </div>
          </div>

          {/* Chapters */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[var(--text-secondary)]">
              Focus Chapters (optional)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={chapterInput}
                onChange={(e) => setChapterInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const v = chapterInput.trim();
                    if (v && !config.chapters.includes(v)) {
                      setConfig({ ...config, chapters: [...config.chapters, v] });
                    }
                    setChapterInput('');
                  }
                }}
                placeholder="Type chapter name and press Enter"
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                onClick={() => {
                  const v = chapterInput.trim();
                  if (v && !config.chapters.includes(v)) {
                    setConfig({ ...config, chapters: [...config.chapters, v] });
                  }
                  setChapterInput('');
                }}
                className="btn-charcoal px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
            {config.chapters.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {config.chapters.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() =>
                      setConfig({ ...config, chapters: config.chapters.filter((c) => c !== ch) })
                    }
                    className="px-2.5 py-1 rounded-lg bg-[var(--accent-blue-bg)] text-[var(--color-blue)] text-xs font-medium cursor-pointer"
                  >
                    {ch} ×
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={isStarting}
            onClick={handleStartCustomMock}
            className="w-full py-3 btn-primary rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Preparing Mock Examination...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>Start Timed Mock Test</span>
              </>
            )}
          </button>
        </div>

        {/* Right 5 Cols: Attempt From Saved Predicted Paper */}
        <div className="lg:col-span-5 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4 h-fit">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Or Attempt a Saved Predicted Paper
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Take any of your generated AI Predicted Papers under full timed examination conditions.
            </p>
          </div>

          {savedPredictedPapers.length === 0 ? (
            <div className="p-5 rounded-xl bg-[var(--surface-elevated)] border border-dashed border-[var(--border-divider)] text-center text-xs text-[var(--text-muted)]">
              No predicted papers generated yet. Create one in the Predicted Paper tab or launch a custom mock test on the left.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {savedPredictedPapers.map((p) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text-primary)] truncate">{p.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                      {p.totalMarks} Marks · {p.durationMinutes} Mins · {p.config.subject}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const qs = buildQuestionsFromPredictedPaper(p);
                      if (qs.length === 0) return;
                      const secs = Math.max(5, p.durationMinutes) * 60;
                      setConfig({
                        subject: p.config.subject,
                        examBoard: p.config.examBoard,
                        grade: p.config.grade,
                        chapters: p.config.selectedChapters || [],
                        difficulty: 'Balanced',
                        totalMarks: p.totalMarks,
                        durationMinutes: p.durationMinutes,
                        sourcePredictedPaperId: p.id,
                      });
                      setQuestions(qs);
                      setAnswers({});
                      setMarkedForReview({});
                      setCurrentIdx(0);
                      setSecondsLeft(secs);
                      setInitialDurationSeconds(secs);
                      setActivePaperId(p.id);
                      setCompletedAttempt(null);
                      setStage('running');
                    }}
                    className="btn-success px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer shrink-0"
                  >
                    Start
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // STAGE 2: LIVE RUNNING EXAM
  if (stage === 'running') {
    const activeQ = questions[currentIdx];
    const answeredCount = questions.filter((q) => (answers[q.id] || '').trim().length > 0).length;

    return (
      <div className="space-y-5">
        {/* Sticky Exam Header */}
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[var(--color-blue)]">
              {config.examBoard} · {config.grade} · {config.subject}
            </div>
            <div className="text-sm font-bold text-[var(--text-primary)]">
              Question {currentIdx + 1} of {questions.length} ({answeredCount} Answered)
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`px-3.5 py-2 rounded-xl border font-mono text-sm font-bold flex items-center gap-2 tabular-nums ${
                secondsLeft < 120
                  ? 'bg-[var(--accent-red-bg)] text-[var(--color-red)] border-[var(--color-red)]/40'
                  : 'bg-[var(--surface-elevated)] text-[var(--text-primary)] border-[var(--border-divider)]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{formatTimer(secondsLeft)}</span>
            </div>

            <button
              type="button"
              disabled={isGrading}
              onClick={() => setIsSubmitConfirmOpen(true)}
              className="btn-success px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {isGrading ? 'Grading...' : 'Submit Test'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Question Workspace */}
          <div className="lg:col-span-8 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
            {activeQ && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="px-2.5 py-0.5 rounded bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold">
                      {activeQ.type}
                    </span>
                    <span className="text-[var(--text-muted)]">{activeQ.chapter}</span>
                  </div>
                  <span className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
                    {activeQ.marks} Mark{activeQ.marks > 1 ? 's' : ''}
                  </span>
                </div>

                <div className="text-base font-medium text-[var(--text-primary)] leading-relaxed">
                  <span className="font-bold mr-2 tabular-nums">Q{activeQ.questionNumber}.</span>
                  {activeQ.questionText}
                </div>

                {activeQ.options && activeQ.options.length > 0 ? (
                  <div className="space-y-2.5">
                    {activeQ.options.map((opt, oIdx) => {
                      const selected = answers[activeQ.id] === opt;
                      return (
                        <button
                          key={oIdx}
                          type="button"
                          onClick={() => setAnswers((prev) => ({ ...prev, [activeQ.id]: opt }))}
                          className={`w-full text-left p-3.5 rounded-xl border text-sm transition-colors cursor-pointer flex items-center gap-3 ${
                            selected
                              ? 'bg-[var(--accent-blue-bg)] border-[var(--color-blue)] text-[var(--text-primary)] font-semibold'
                              : 'bg-[var(--surface-elevated)] border-[var(--border-divider)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-full border shrink-0 flex items-center justify-center ${
                              selected
                                ? 'border-[var(--color-blue)] bg-[var(--solid-blue)]'
                                : 'border-[var(--border-hover)]'
                            }`}
                          >
                            {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                      Your Answer (numerical value or stepwise response)
                    </label>
                    <textarea
                      rows={6}
                      value={answers[activeQ.id] || ''}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [activeQ.id]: e.target.value }))}
                      placeholder="Write your final answer and key steps here..."
                      className="w-full p-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
                    />
                  </div>
                )}

                {/* Navigation Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setMarkedForReview((prev) => ({
                          ...prev,
                          [activeQ.id]: !prev[activeQ.id],
                        }))
                      }
                      className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
                        markedForReview[activeQ.id]
                          ? 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)] border-[var(--color-orange)]/40'
                          : 'btn-outline'
                      }`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{markedForReview[activeQ.id] ? 'Marked for Review' : 'Mark for Review'}</span>
                    </button>

                    {answers[activeQ.id] && (
                      <button
                        type="button"
                        onClick={() => {
                          setAnswers((prev) => {
                            const next = { ...prev };
                            delete next[activeQ.id];
                            return next;
                          });
                        }}
                        className="btn-outline px-3 py-2 rounded-xl text-xs font-medium cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                      className="btn-outline px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Previous</span>
                    </button>

                    <button
                      type="button"
                      disabled={currentIdx >= questions.length - 1}
                      onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                      className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Question Palette */}
          <div className="lg:col-span-4 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4 h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              Question Palette
            </h3>

            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIdx;
                const isAnswered = Boolean((answers[q.id] || '').trim());
                const isFlagged = Boolean(markedForReview[q.id]);

                let style = 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] border-[var(--border-divider)]';
                if (isFlagged) {
                  style = 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)] border-[var(--color-orange)]/40';
                } else if (isAnswered) {
                  style = 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/40';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    className={`h-9 rounded-lg border text-xs font-mono font-bold cursor-pointer transition-all tabular-nums ${style} ${
                      isCurrent ? 'ring-2 ring-[var(--color-blue)]' : ''
                    }`}
                  >
                    {q.questionNumber}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded bg-[var(--accent-green-bg)] border border-[var(--color-green)]/50 inline-block" />
                <span>Answered ({answeredCount})</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded bg-[var(--accent-orange-bg)] border border-[var(--color-orange)]/50 inline-block" />
                <span>Marked for Review ({Object.values(markedForReview).filter(Boolean).length})</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded bg-[var(--surface-elevated)] border border-[var(--border-divider)] inline-block" />
                <span>Unvisited / Unanswered ({questions.length - answeredCount})</span>
              </div>
            </div>
          </div>
        </div>

        <ConfirmDialog
          isOpen={isSubmitConfirmOpen}
          title="Submit Mock Examination?"
          description={`You have answered ${answeredCount} out of ${questions.length} questions. Submit now to evaluate your score and weak topics?`}
          confirmLabel="Submit & Grade"
          busyLabel="Grading..."
          tone="primary"
          isBusy={isGrading}
          onConfirm={handleFinalizeSubmit}
          onCancel={() => setIsSubmitConfirmOpen(false)}
        />
      </div>
    );
  }

  // STAGE 3: RESULT & WEAK TOPIC REPORT
  if (!completedAttempt) return null;
  const { evaluation } = completedAttempt;

  return (
    <div className="space-y-6">
      {/* Score Overview */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-[var(--color-green)]">Mock Exam Result</span>
            <h2 className="text-xl font-bold text-[var(--text-primary)] mt-0.5">
              {completedAttempt.subject} · {completedAttempt.config.examBoard}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setStage('setup')}
            className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Take Another Mock Test</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
          <div className="p-3 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30">
            <div className="text-xl font-bold text-[var(--color-blue)] font-mono tabular-nums">
              {evaluation.totalScore} / {evaluation.maxScore}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">Total Score</div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-xl font-bold text-[var(--color-green)] font-mono tabular-nums">
              {evaluation.accuracyPercent}%
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Accuracy</div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-xl font-bold text-[var(--color-green)] font-mono tabular-nums">
              {evaluation.correctCount}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Correct</div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-xl font-bold text-[var(--color-red)] font-mono tabular-nums">
              {evaluation.incorrectCount}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Incorrect</div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-xl font-bold text-[var(--text-primary)] font-mono tabular-nums">
              {Math.round(completedAttempt.durationSeconds / 60)}m
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Time Spent</div>
          </div>
        </div>
      </div>

      {/* Chapter Performance & Weak Topic Recommendations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Award className="w-4 h-4 text-[var(--color-blue)]" />
            <span>Chapter-Wise Performance</span>
          </h3>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={evaluation.chapterBreakdown}
                margin={{ top: 10, right: 12, left: -12, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="chapter" tick={{ fill: 'var(--text-muted)', fontSize: 10 }} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} domain={[0, 100]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--surface-main)',
                    borderColor: 'var(--border-divider)',
                    borderRadius: '12px',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="accuracyPercent" name="Accuracy %" fill="#188038" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            Weak Topics & Study Recommendations
          </h3>

          {evaluation.weakTopics.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[var(--color-red)]">Topics Needing Revision:</div>
              <div className="flex flex-wrap gap-1.5">
                {evaluation.weakTopics.map((topic) => (
                  <span
                    key={topic}
                    className="px-2.5 py-1 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] border border-[var(--color-red)]/30 text-xs font-medium"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Actionable Recommendations:</div>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              {evaluation.recommendations.map((rec, i) => (
                <li key={i} className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                  {rec}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Question-by-Question Detailed Explanations */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <h3 className="text-sm font-bold text-[var(--text-primary)]">
          Question-by-Question Explanations
        </h3>
        <div className="space-y-3">
          {completedAttempt.questions.map((q) => {
            const ev = evaluation.questionEvaluations.find((e) => e.questionId === q.id);
            const studentAns = completedAttempt.answers[q.id] || 'Not answered';
            const passed = Boolean(ev?.isCorrect);
            return (
              <div
                key={q.id}
                className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    {passed ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--color-green)] shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[var(--color-red)] shrink-0" />
                    )}
                    <span>Q{q.questionNumber}. {q.questionText}</span>
                  </div>
                  <span className="font-mono font-bold shrink-0 tabular-nums">
                    {ev?.awardedMarks ?? 0} / {q.marks}M
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div className="p-2.5 rounded-lg bg-[var(--surface-main)] border border-[var(--border-subtle)]">
                    <span className="text-[10px] uppercase text-[var(--text-muted)] block">Your Response</span>
                    <span className="text-[var(--text-primary)]">{studentAns}</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--surface-main)] border border-[var(--border-subtle)]">
                    <span className="text-[10px] uppercase text-[var(--color-green)] block">Expected Answer</span>
                    <span className="text-[var(--text-primary)]">{q.correctAnswer}</span>
                  </div>
                </div>

                {ev?.feedback && (
                  <div className="text-[11px] font-medium text-[var(--color-blue)]">
                    Evaluation: {ev.feedback}
                  </div>
                )}

                <div className="text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
                  <strong>Explanation: </strong>
                  {q.explanation}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
