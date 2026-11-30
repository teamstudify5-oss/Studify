import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Compass,
  Download,
  FileText,
  Filter,
  HelpCircle,
  Layers,
  Play,
  Printer,
  Repeat,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ChapterPredictionRow,
  DifficultyLevel,
  QuestionCategoryType,
  SavedExamPrediction,
} from '../../types/predictor';
import { exportPredictionReportToPdf } from '../../services/predictorPdfExportService';

interface PredictionsAndChaptersViewProps {
  prediction: SavedExamPrediction;
  completedTopics?: string[];
  onToggleTopicCompleted?: (topicName: string) => void;
  onPracticeTopicsMock?: (chapters: string[]) => void;
  onGeneratePredictedPaper: () => void;
  onGenerateStudyPlan: () => void;
  onOpenAnalytics: () => void;
  onToast?: (msg: string, variant?: 'info' | 'error') => void;
  isBusyAction?: boolean;
}

const QUESTION_CATEGORIES: Array<'All' | QuestionCategoryType> = [
  'All',
  'MCQ',
  'Very Short Answer',
  'Short Answer',
  'Long Answer',
  'Numerical / Application',
  'Conceptual / Case-Based',
];

const DIFFICULTY_FILTERS: Array<'All' | DifficultyLevel> = ['All', 'Easy', 'Medium', 'Hard'];
const QUESTIONS_PER_PAGE = 6;

function priorityStyle(priority: string): string {
  const p = priority.toLowerCase();
  if (p === 'high') return 'bg-[var(--accent-red-bg)] text-[var(--color-red)] border-[var(--color-red)]/30';
  if (p === 'medium') return 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)] border-[var(--color-orange)]/30';
  return 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border-[var(--color-blue)]/30';
}

function confidenceStyle(confidence: string): string {
  const c = confidence.toLowerCase();
  if (c === 'high') return 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/30';
  if (c === 'medium') return 'bg-[var(--accent-teal-bg)] text-[var(--color-teal)] border-[var(--color-teal)]/30';
  return 'bg-[var(--surface-elevated)] text-[var(--text-muted)] border-[var(--border-divider)]';
}

function difficultyStyle(difficulty?: string): string {
  const d = (difficulty || 'Medium').toLowerCase();
  if (d === 'easy') return 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/30';
  if (d === 'hard') return 'bg-[var(--accent-red-bg)] text-[var(--color-red)] border-[var(--color-red)]/30';
  return 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border-[var(--color-blue)]/30';
}

export const PredictionsAndChaptersView: React.FC<PredictionsAndChaptersViewProps> = ({
  prediction,
  completedTopics = [],
  onToggleTopicCompleted,
  onPracticeTopicsMock,
  onGeneratePredictedPaper,
  onGenerateStudyPlan,
  onOpenAnalytics,
  onToast,
  isBusyAction = false,
}) => {
  const [subView, setSubView] = useState<'overview' | 'chapters' | 'questions' | 'repeated'>('overview');
  const [categoryFilter, setCategoryFilter] = useState<'All' | QuestionCategoryType>('All');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | DifficultyLevel>('All');
  const [questionPage, setQuestionPage] = useState(1);
  const [chapterQuery, setChapterQuery] = useState('');
  const [selectedChapter, setSelectedChapter] = useState<ChapterPredictionRow | null>(null);
  const [revealedHints, setRevealedHints] = useState<Record<string, boolean>>({});

  const { analysis, predictions, config } = prediction;

  const filteredChapters = (predictions.highPriorityChapters || []).filter((ch) =>
    !chapterQuery.trim() ||
    ch.chapter.toLowerCase().includes(chapterQuery.toLowerCase()) ||
    ch.keySubtopics.some((s) => s.toLowerCase().includes(chapterQuery.toLowerCase()))
  );

  const filteredQuestions = useMemo(() => {
    return (predictions.predictedQuestions || []).filter((q) => {
      const catOk = categoryFilter === 'All' || q.category === categoryFilter;
      const diff = q.difficulty || 'Medium';
      const diffOk = difficultyFilter === 'All' || diff === difficultyFilter;
      return catOk && diffOk;
    });
  }, [predictions.predictedQuestions, categoryFilter, difficultyFilter]);

  const totalQuestionPages = Math.max(1, Math.ceil(filteredQuestions.length / QUESTIONS_PER_PAGE));
  const safeQuestionPage = Math.min(questionPage, totalQuestionPages);
  const paginatedQuestions = filteredQuestions.slice(
    (safeQuestionPage - 1) * QUESTIONS_PER_PAGE,
    safeQuestionPage * QUESTIONS_PER_PAGE
  );

  const computedDifficultyBreakdown = useMemo(() => {
    if (predictions.difficultyBreakdown) return predictions.difficultyBreakdown;
    const qs = predictions.predictedQuestions || [];
    return {
      Easy: qs.filter((q) => (q.difficulty || 'Medium') === 'Easy').length,
      Medium: qs.filter((q) => (q.difficulty || 'Medium') === 'Medium').length,
      Hard: qs.filter((q) => (q.difficulty || 'Medium') === 'Hard').length,
    };
  }, [predictions.difficultyBreakdown, predictions.predictedQuestions]);

  const completedSet = useMemo(
    () => new Set(completedTopics.map((t) => t.toLowerCase())),
    [completedTopics]
  );
  const importantTopicsList = predictions.importantTopics || [];
  const revisedTopicsCount = importantTopicsList.filter((t) =>
    completedSet.has(t.topic.toLowerCase())
  ).length;
  const revisionPercent =
    importantTopicsList.length > 0
      ? Math.round((revisedTopicsCount / importantTopicsList.length) * 100)
      : 0;
  const unrevisedPriorityChapters = Array.from(
    new Set(
      importantTopicsList
        .filter((t) => !completedSet.has(t.topic.toLowerCase()))
        .map((t) => t.chapter)
    )
  ).slice(0, 3);

  const handleDownloadReportPdf = () => {
    try {
      exportPredictionReportToPdf(prediction);
      onToast?.('Downloaded AI Exam Prediction Report PDF');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not export prediction report PDF.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Evidence & Action Strip */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--color-blue)]">{config.examBoard}</span>
              <span>·</span>
              <span>{config.grade}</span>
              <span>·</span>
              <span className="font-semibold text-[var(--text-primary)]">{config.subject}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{config.totalMarks} Marks</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-[var(--text-primary)]">{prediction.title}</h2>
          </div>

          <div className="print:hidden flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusyAction}
              onClick={onGeneratePredictedPaper}
              className="btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Generate Predicted Paper</span>
            </button>
            <button
              type="button"
              disabled={isBusyAction}
              onClick={onGenerateStudyPlan}
              className="btn-success px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Build Study Plan</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadReportPdf}
              className="btn-charcoal px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Report PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="btn-outline px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={onOpenAnalytics}
              className="btn-outline px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
            >
              View Full Analytics
            </button>
          </div>
        </div>

        {/* Evidence Coverage Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-[var(--border-subtle)] text-xs">
          <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-[11px] text-[var(--text-muted)]">PYQs Matched</div>
            <div className="text-base font-bold text-[var(--text-primary)] tabular-nums">
              {analysis.totalLibraryPapersForFilter}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-[11px] text-[var(--text-muted)]">Questions Parsed</div>
            <div className="text-base font-bold text-[var(--color-blue)] tabular-nums">
              {analysis.totalQuestionsAnalyzed}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-[11px] text-[var(--text-muted)]">Years Covered</div>
            <div className="text-base font-bold text-[var(--color-green)] tabular-nums">
              {analysis.yearsCovered.length > 0
                ? `${analysis.yearsCovered[0]}–${analysis.yearsCovered[analysis.yearsCovered.length - 1]}`
                : 'Syllabus Only'}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-[11px] text-[var(--text-muted)]">High-Priority Chapters</div>
            <div className="text-base font-bold text-[var(--color-purple)] tabular-nums">
              {(predictions.highPriorityChapters || []).filter((c) => c.revisionPriority === 'High').length}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
            <div className="text-[11px] text-[var(--text-muted)]">Predicted Questions</div>
            <div className="text-base font-bold text-[var(--color-orange)] tabular-nums">
              {(predictions.predictedQuestions || []).length}
            </div>
          </div>
        </div>

        {/* Summary & Honest Disclaimer */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-1">
            <div className="font-semibold text-[var(--text-primary)]">Executive Analysis</div>
            <p className="text-[var(--text-secondary)] leading-relaxed">{predictions.executiveSummary}</p>
            <p className="text-[11px] text-[var(--color-teal)] font-medium pt-1">
              {predictions.patternComparisonInsight || analysis.olderVsNewerSummary}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[var(--accent-yellow-bg)] border border-[var(--color-yellow)]/30 space-y-1">
            <div className="font-semibold text-[var(--color-yellow)] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Evidence Coverage & Practice Disclaimer</span>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">{predictions.evidenceCoverageNote}</p>
            <p className="text-[11px] text-[var(--text-secondary)] font-medium pt-1">
              {predictions.disclaimer ||
                'These topics and questions are evidence-based practice predictions derived from historical PYQ patterns—never guaranteed exam questions.'}
            </p>
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'overview', label: 'Important Topics & Formats', icon: Award },
          { id: 'chapters', label: 'Chapter-Wise Dashboard', icon: Layers },
          { id: 'questions', label: 'Predicted Questions', icon: HelpCircle },
          { id: 'repeated', label: 'Repeated Themes & Concepts', icon: Repeat },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubView(tab.id as typeof subView)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'btn-primary'
                  : 'btn-outline'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBVIEW 1: IMPORTANT TOPICS & EXPECTED FORMATS */}
      {subView === 'overview' && (
        <div className="space-y-6">
          {/* Smart Revision Recommendations & Personalised Progress */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Compass className="w-4 h-4 text-[var(--color-green)]" />
                  <span>Smart Revision Recommendations — What to Revise First</span>
                </h3>
                <span className="text-[11px] font-semibold text-[var(--color-green)]">
                  Prioritized Action Plan
                </span>
              </div>

              {!predictions.smartRecommendations || predictions.smartRecommendations.length === 0 ? (
                <div className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs text-[var(--text-secondary)]">
                  Focus first on your highest-weightage chapters below, then verify mastery with a timed chapter mock test.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {predictions.smartRecommendations.map((rec, idx) => (
                    <div
                      key={`${rec.chapter}-${idx}`}
                      className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[var(--color-blue)] truncate">
                            {rec.chapter}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${priorityStyle(rec.urgency)}`}>
                            {rec.urgency} Urgency
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[var(--text-primary)]">{rec.title}</div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">{rec.reason}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[var(--border-subtle)]">
                        {onPracticeTopicsMock && (
                          <button
                            type="button"
                            onClick={() => onPracticeTopicsMock([rec.chapter])}
                            className="btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            <span>Practice Mock</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const matched = (predictions.highPriorityChapters || []).find(
                              (c) =>
                                c.chapter.toLowerCase().includes(rec.chapter.toLowerCase()) ||
                                rec.chapter.toLowerCase().includes(c.chapter.toLowerCase())
                            );
                            if (matched) setSelectedChapter(matched);
                            setSubView('chapters');
                          }}
                          className="btn-outline px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          View Chapter
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Personalised Topic Revision Tracker */}
            <div className="lg:col-span-4 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    Personalised Revision Tracker
                  </h3>
                  <span className="font-mono text-xs font-bold text-[var(--color-green)] tabular-nums">
                    {revisionPercent}%
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Mark predicted topics as revised below to track completion and get targeted practice recommendations.
                </p>
                <div className="h-2.5 rounded-full bg-[var(--surface-elevated)] border border-[var(--border-divider)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--solid-green)] transition-all duration-300"
                    style={{ width: `${revisionPercent}%` }}
                  />
                </div>
                <div className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                  {revisedTopicsCount} of {importantTopicsList.length} predicted topics revised
                </div>
              </div>

              {onPracticeTopicsMock && unrevisedPriorityChapters.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2">
                  <div className="text-[11px] font-semibold text-[var(--text-primary)]">
                    Next Practice Focus:
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {unrevisedPriorityChapters.join(', ')}
                  </div>
                  <button
                    type="button"
                    onClick={() => onPracticeTopicsMock(unrevisedPriorityChapters)}
                    className="w-full btn-success py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Practice Unrevised Chapters</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Expected Formats Summary */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">Expected Paper Format & Blueprint</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(predictions.expectedFormatsSummary || []).map((fmt, idx) => (
                <div
                  key={`${fmt.format}-${idx}`}
                  className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)]">{fmt.format}</span>
                    <span className="text-[11px] font-mono font-semibold text-[var(--color-blue)] tabular-nums">
                      ~{fmt.estimatedCount} Qs · {fmt.estimatedMarks}M
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">{fmt.trendNote}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Important Topics Grid */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Most Important Predicted Topics ({importantTopicsList.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {importantTopicsList.map((topic, idx) => {
                const isDone = completedSet.has(topic.topic.toLowerCase());
                return (
                  <div
                    key={topic.id || idx}
                    className={`bg-[var(--surface-main)] border rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-3 transition-colors ${
                      isDone ? 'border-[var(--color-green)]/45' : 'border-[var(--border-divider)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[var(--color-purple)]">{topic.chapter}</div>
                        <h4 className="text-sm font-bold text-[var(--text-primary)] mt-0.5">{topic.topic}</h4>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${priorityStyle(topic.priority)}`}>
                          {topic.priority} Priority
                        </span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${confidenceStyle(topic.confidence)}`}>
                          {topic.confidence} Conf.
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{topic.rationale}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          Est. {topic.estimatedMarks} Marks
                        </span>
                        {topic.yearsAppeared && topic.yearsAppeared.length > 0 && (
                          <>
                            <span>·</span>
                            <span>Years: {topic.yearsAppeared.join(', ')}</span>
                          </>
                        )}
                        {topic.expectedFormats && topic.expectedFormats.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-[var(--color-blue)]">{topic.expectedFormats.join(', ')}</span>
                          </>
                        )}
                      </div>

                      {onToggleTopicCompleted && (
                        <button
                          type="button"
                          onClick={() => onToggleTopicCompleted(topic.topic)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                            isDone
                              ? 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/35'
                              : 'btn-outline'
                          }`}
                        >
                          {isDone ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Circle className="w-3.5 h-3.5" />
                          )}
                          <span>{isDone ? 'Revised' : 'Mark Revised'}</span>
                        </button>
                      )}
                    </div>

                    {topic.supportingPaperRefs && topic.supportingPaperRefs.length > 0 && (
                      <div className="text-[11px] text-[var(--text-muted)]">
                        <span className="font-semibold text-[var(--text-secondary)]">Supporting PYQs: </span>
                        {topic.supportingPaperRefs.join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: INTERACTIVE CHAPTER-WISE PREDICTION DASHBOARD */}
      {subView === 'chapters' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className={`${selectedChapter ? 'lg:col-span-7' : 'lg:col-span-12'} bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  Chapter-Wise Prediction Matrix
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Click any chapter row to drill down into subtopics, supporting PYQs, and chapter-specific predicted questions.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={chapterQuery}
                  onChange={(e) => setChapterQuery(e.target.value)}
                  placeholder="Filter chapters or subtopics..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-divider)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                    <th className="py-2.5 px-3">Chapter</th>
                    <th className="py-2.5 px-3 text-right">Hist. Qs</th>
                    <th className="py-2.5 px-3">Frequency</th>
                    <th className="py-2.5 px-3 text-right">Importance</th>
                    <th className="py-2.5 px-3 text-right">Est. Marks</th>
                    <th className="py-2.5 px-3">Priority</th>
                    <th className="py-2.5 px-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredChapters.map((ch) => {
                    const isSelected = selectedChapter?.chapter === ch.chapter;
                    return (
                      <tr
                        key={ch.chapter}
                        onClick={() => setSelectedChapter(ch)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent-blue-bg)]'
                            : 'hover:bg-[var(--surface-elevated)]'
                        }`}
                      >
                        <td className="py-3 px-3">
                          <div className="font-semibold text-[var(--text-primary)]">{ch.chapter}</div>
                          <div className="text-[11px] text-[var(--text-muted)] line-clamp-1">
                            {ch.keySubtopics.slice(0, 3).join(', ')}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[var(--text-primary)]">
                          {ch.historicalQuestionCount}
                        </td>
                        <td className="py-3 px-3 text-[var(--text-secondary)]">
                          {ch.historicalFrequencyLabel}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[var(--color-blue)]">
                          {ch.estimatedImportancePercent}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[var(--text-primary)]">
                          ~{ch.estimatedMarksShare}M
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${priorityStyle(ch.revisionPriority)}`}>
                            {ch.revisionPriority}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right">
                          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] inline" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {selectedChapter && (
            <div className="lg:col-span-5 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4 h-fit">
              <div className="flex items-start justify-between gap-2 border-b border-[var(--border-divider)] pb-3">
                <div>
                  <span className="text-[11px] font-semibold text-[var(--color-blue)]">Chapter Deep Dive</span>
                  <h4 className="text-base font-bold text-[var(--text-primary)]">{selectedChapter.chapter}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedChapter(null)}
                  className="btn-outline p-1.5 rounded-lg cursor-pointer"
                  aria-label="Close chapter detail"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                  <div className="font-bold text-[var(--text-primary)] tabular-nums">{selectedChapter.historicalQuestionCount}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Historical Qs</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                  <div className="font-bold text-[var(--color-blue)] tabular-nums">{selectedChapter.estimatedImportancePercent}%</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Est. Importance</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                  <div className="font-bold text-[var(--color-green)] tabular-nums">~{selectedChapter.estimatedMarksShare}M</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Est. Marks</div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--text-primary)]">Key Subtopics to Revise</div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedChapter.keySubtopics.map((sub) => (
                    <span
                      key={sub}
                      className="px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[11px] text-[var(--text-secondary)]"
                    >
                      {sub}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-xs font-semibold text-[var(--text-primary)]">Pattern Shift & Evidence</div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {selectedChapter.patternShiftNote}
                </p>
                {selectedChapter.supportingPaperRefs.length > 0 && (
                  <p className="text-[11px] text-[var(--text-muted)] pt-1">
                    Supporting PYQs: {selectedChapter.supportingPaperRefs.join(', ')}
                  </p>
                )}
              </div>

              {/* Questions belonging to this chapter */}
              <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Predicted Questions for {selectedChapter.chapter}
                </div>
                {(predictions.predictedQuestions || [])
                  .filter((q) =>
                    q.chapter.toLowerCase().includes(selectedChapter.chapter.toLowerCase()) ||
                    selectedChapter.chapter.toLowerCase().includes(q.chapter.toLowerCase())
                  )
                  .slice(0, 5)
                  .map((q) => (
                    <div
                      key={q.id}
                      className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-[var(--color-blue)]">{q.category}</span>
                        <span className="font-mono text-[var(--text-muted)]">{q.marks} Marks</span>
                      </div>
                      <div className="text-xs text-[var(--text-primary)] font-medium">{q.questionText}</div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 3: CATEGORIZED PREDICTED QUESTIONS WITH DIFFICULTY & PAGINATION */}
      {subView === 'questions' && (
        <div className="space-y-4">
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-[var(--text-muted)] ml-1" />
              {QUESTION_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(cat);
                    setQuestionPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    categoryFilter === cat
                      ? 'btn-primary'
                      : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-1">Difficulty:</span>
                {DIFFICULTY_FILTERS.map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => {
                      setDifficultyFilter(diff);
                      setQuestionPage(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                      difficultyFilter === diff
                        ? 'btn-charcoal'
                        : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-[11px] font-mono text-[var(--text-secondary)] tabular-nums">
                <span className="text-[var(--color-green)]">Easy: {computedDifficultyBreakdown.Easy}</span>
                <span>·</span>
                <span className="text-[var(--color-blue)]">Medium: {computedDifficultyBreakdown.Medium}</span>
                <span>·</span>
                <span className="text-[var(--color-red)]">Hard: {computedDifficultyBreakdown.Hard}</span>
              </div>
            </div>
          </div>

          {paginatedQuestions.length === 0 ? (
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 text-center text-xs text-[var(--text-muted)]">
              No predicted questions match the selected category and difficulty filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {paginatedQuestions.map((q, idx) => {
                const showHint = Boolean(revealedHints[q.id]);
                const qDifficulty = q.difficulty || 'Medium';
                return (
                  <div
                    key={q.id || idx}
                    className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold">
                          {q.category}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">{q.chapter}</span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-secondary)]">{q.topic}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-mono font-bold text-[var(--text-primary)] tabular-nums mr-1">
                          {q.marks} Mark{q.marks > 1 ? 's' : ''}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${difficultyStyle(qDifficulty)}`}>
                          {qDifficulty}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${priorityStyle(q.priority)}`}>
                          {q.priority}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${confidenceStyle(q.confidence)}`}>
                          {q.confidence} Conf.
                        </span>
                      </div>
                    </div>

                    <p className="text-sm font-medium text-[var(--text-primary)] leading-relaxed">
                      {q.questionText}
                    </p>

                    {q.options && q.options.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {q.options.map((opt, optIdx) => (
                          <div
                            key={optIdx}
                            className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs text-[var(--text-secondary)]"
                          >
                            {opt}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs space-y-1.5">
                      <div className="text-[var(--text-secondary)]">
                        <strong className="text-[var(--text-primary)]">Selection Rationale: </strong>
                        {q.rationale}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                        {q.yearsAppeared && q.yearsAppeared.length > 0 && (
                          <span>Observed Years: {q.yearsAppeared.join(', ')}</span>
                        )}
                        {q.supportingPaperRefs && q.supportingPaperRefs.length > 0 && (
                          <span>Evidence: {q.supportingPaperRefs.join(' · ')}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedHints((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                        }
                        className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                      >
                        {showHint ? 'Hide Key Solution Points' : 'Show Key Solution Points'}
                      </button>
                    </div>

                    {showHint && (
                      <div className="p-3 rounded-xl bg-[var(--accent-green-bg)] border border-[var(--color-green)]/25 text-xs text-[var(--text-primary)] leading-relaxed">
                        <strong className="text-[var(--color-green)]">Expected Answer Outline: </strong>
                        {q.hintOrKeyPoints}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Controls */}
          {totalQuestionPages > 1 && (
            <div className="flex items-center justify-between bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl px-4 py-3 text-xs">
              <span className="text-[var(--text-muted)] font-mono tabular-nums">
                Showing {(safeQuestionPage - 1) * QUESTIONS_PER_PAGE + 1}–
                {Math.min(safeQuestionPage * QUESTIONS_PER_PAGE, filteredQuestions.length)} of {filteredQuestions.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeQuestionPage <= 1}
                  onClick={() => setQuestionPage((p) => Math.max(1, p - 1))}
                  className="btn-outline px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  Page {safeQuestionPage} of {totalQuestionPages}
                </span>
                <button
                  type="button"
                  disabled={safeQuestionPage >= totalQuestionPages}
                  onClick={() => setQuestionPage((p) => Math.min(totalQuestionPages, p + 1))}
                  className="btn-outline px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 4: FREQUENTLY REPEATED QUESTIONS & CONCEPTS */}
      {subView === 'repeated' && (
        <div className="space-y-4">
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Repeat className="w-4 h-4 text-[var(--color-teal)]" />
                <span>Frequently Repeated Questions & Concept Patterns</span>
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Themes and concepts that recur across analyzed historical PYQs and uploaded exam papers.
              </p>
            </div>

            {(predictions.frequentlyRepeatedQuestions || []).length === 0 ? (
              <div className="p-6 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-center text-xs text-[var(--text-muted)]">
                No multi-year repeated themes could be confirmed from the currently matched PYQ set.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(predictions.frequentlyRepeatedQuestions || []).map((item, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[var(--color-teal)]">{item.chapter}</div>
                        <h4 className="text-sm font-bold text-[var(--text-primary)] mt-0.5">{item.questionTheme}</h4>
                      </div>
                      <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${priorityStyle(item.priority)}`}>
                        {item.occurrences}x Seen
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">Expected Variation: </strong>
                      {item.expectedVariation}
                    </p>
                    <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)] space-y-0.5">
                      {item.yearsAppeared.length > 0 && (
                        <div>Years: {item.yearsAppeared.join(', ')}</div>
                      )}
                      {item.supportingPaperRefs.length > 0 && (
                        <div>Papers: {item.supportingPaperRefs.join(' · ')}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
