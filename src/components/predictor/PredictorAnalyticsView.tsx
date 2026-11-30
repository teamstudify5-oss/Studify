import React, { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { AlertCircle, Award, BarChart3, Download, Info, Play, Printer, TrendingUp } from 'lucide-react';
import { MockTestAttempt, SavedExamPrediction } from '../../types/predictor';
import { exportPredictionReportToPdf } from '../../services/predictorPdfExportService';

interface PredictorAnalyticsViewProps {
  prediction: SavedExamPrediction;
  mockAttempts?: MockTestAttempt[];
  onStartMockTest?: () => void;
  onToast?: (msg: string, variant?: 'info' | 'error') => void;
}

const CHART_COLORS = [
  '#0B57D0',
  '#188038',
  '#FF8A00',
  '#9334E6',
  '#12B5CB',
  '#EA4335',
  '#5C6BC0',
];

export const PredictorAnalyticsView: React.FC<PredictorAnalyticsViewProps> = ({
  prediction,
  mockAttempts = [],
  onStartMockTest,
  onToast,
}) => {
  const { analysis, predictions } = prediction;

  const hasHistoricalQuestions = analysis.totalQuestionsAnalyzed > 0;
  const hasChapterStats = analysis.chapterStats.length > 0;
  const hasYearTrends = analysis.yearTrends.length > 0;
  const hasQuestionTypes = analysis.questionTypeDistribution.length > 0;

  const hasPatternBreakdownByYear = useMemo(
    () =>
      analysis.yearTrends.some(
        (y) => y.mcqCount > 0 || y.subjectiveCount > 0 || y.numericalCount > 0 || y.caseStudyCount > 0
      ),
    [analysis.yearTrends]
  );

  const difficultyChartData = useMemo(() => {
    const bd = predictions.difficultyBreakdown || {
      Easy: (predictions.predictedQuestions || []).filter((q) => q.difficulty === 'Easy').length,
      Medium: (predictions.predictedQuestions || []).filter((q) => (q.difficulty || 'Medium') === 'Medium').length,
      Hard: (predictions.predictedQuestions || []).filter((q) => q.difficulty === 'Hard').length,
    };
    return [
      { level: 'Easy', count: bd.Easy, fill: '#188038' },
      { level: 'Medium', count: bd.Medium, fill: '#0B57D0' },
      { level: 'Hard', count: bd.Hard, fill: '#EA4335' },
    ];
  }, [predictions.difficultyBreakdown, predictions.predictedQuestions]);

  const mockSummary = useMemo(() => {
    if (mockAttempts.length === 0) return null;
    const avgAccuracy = Math.round(
      mockAttempts.reduce((sum, m) => sum + (m.evaluation?.accuracyPercent ?? 0), 0) / mockAttempts.length
    );
    const bestAccuracy = Math.max(...mockAttempts.map((m) => m.evaluation?.accuracyPercent ?? 0));

    const weakTopicCounts = new Map<string, number>();
    const strongChapterCounts = new Map<string, number>();
    for (const m of mockAttempts) {
      for (const wt of m.evaluation?.weakTopics || []) {
        weakTopicCounts.set(wt, (weakTopicCounts.get(wt) || 0) + 1);
      }
      for (const ch of m.evaluation?.chapterBreakdown || []) {
        if (ch.status === 'Strong') {
          strongChapterCounts.set(ch.chapter, (strongChapterCounts.get(ch.chapter) || 0) + 1);
        }
      }
    }

    const recurringWeakTopics = Array.from(weakTopicCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([t]) => t);

    const strongChapters = Array.from(strongChapterCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([c]) => c);

    return {
      totalAttempts: mockAttempts.length,
      avgAccuracy,
      bestAccuracy,
      latestScore: `${mockAttempts[0].score}/${mockAttempts[0].maxScore}`,
      recurringWeakTopics,
      strongChapters,
    };
  }, [mockAttempts]);

  const handleDownloadPdf = () => {
    try {
      exportPredictionReportToPdf(prediction);
      onToast?.('Downloaded AI Exam Prediction Report PDF');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not export prediction report PDF.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Clarity Banner distinguishing Actual Historical vs AI Estimates */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
              Exam Trend, Pattern & Performance Analytics
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Factual statistics extracted directly from STUDIFY historical PYQs are separated cleanly from AI-projected weightage estimates.
            </p>
          </div>
        </div>
        <div className="print:hidden flex flex-wrap items-center gap-2 text-xs shrink-0">
          <span className="px-2.5 py-1 rounded-lg bg-[var(--accent-green-bg)] text-[var(--color-green)] font-semibold border border-[var(--color-green)]/25">
            Actual PYQ Data
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-[var(--accent-purple-bg)] text-[var(--color-purple)] font-semibold border border-[var(--color-purple)]/25">
            AI Estimate
          </span>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="btn-charcoal px-3 py-1.5 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Report PDF</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-outline px-3 py-1.5 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {analysis.insufficientDataReason && (
        <div className="p-4 rounded-2xl bg-[var(--accent-yellow-bg)] border border-[var(--color-yellow)]/35 text-xs text-[var(--text-primary)] flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-[var(--color-yellow)] shrink-0 mt-0.5" />
          <div>
            <strong className="text-[var(--color-yellow)]">Historical Coverage Notice: </strong>
            <span className="text-[var(--text-secondary)]">{analysis.insufficientDataReason}</span>
          </div>
        </div>
      )}

      {/* SECTION A: ACTUAL HISTORICAL PYQ STATISTICS */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-[var(--solid-green)] inline-block" />
            <span>Actual Historical PYQ Data ({analysis.totalLibraryPapersForFilter} papers · {analysis.totalQuestionsAnalyzed} questions)</span>
          </h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Chapter Historical Frequency */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                Historical Chapter Appearance Frequency
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                ACTUAL DATA
              </span>
            </div>

            {!hasChapterStats ? (
              <div className="h-64 flex items-center justify-center text-center text-xs text-[var(--text-muted)] bg-[var(--surface-elevated)] rounded-xl p-4">
                No historical chapter metadata or parsed questions found in the matched PYQ filter yet.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={analysis.chapterStats.slice(0, 8)}
                    margin={{ top: 10, right: 12, left: -12, bottom: 20 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis
                      dataKey="chapter"
                      tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
                      interval={0}
                      angle={-18}
                      textAnchor="end"
                      height={50}
                    />
                    <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface-main)',
                        borderColor: 'var(--border-divider)',
                        borderRadius: '12px',
                        color: 'var(--text-primary)',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey={hasHistoricalQuestions ? 'historicalQuestionCount' : 'papersAppearedCount'}
                      name={hasHistoricalQuestions ? 'Questions Observed' : 'Papers Appeared'}
                      fill="#0B57D0"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Year-Wise Trend */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                Year-Wise Exam Papers & Question Volume
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                ACTUAL DATA
              </span>
            </div>

            {!hasYearTrends ? (
              <div className="h-64 flex items-center justify-center text-center text-xs text-[var(--text-muted)] bg-[var(--surface-elevated)] rounded-xl p-4">
                No multi-year historical papers available for this selection yet.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={analysis.yearTrends}
                    margin={{ top: 10, right: 12, left: -12, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis dataKey="year" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                    <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface-main)',
                        borderColor: 'var(--border-divider)',
                        borderRadius: '12px',
                        color: 'var(--text-primary)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="paperCount"
                      name="Papers"
                      stroke="#188038"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="totalQuestionsAnalyzed"
                      name="Questions Extracted"
                      stroke="#0B57D0"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Question Pattern Shift Across Years */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                Question Pattern Detection Across Years
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                PATTERN SHIFT
              </span>
            </div>

            {!hasPatternBreakdownByYear ? (
              <div className="h-64 flex items-center justify-center text-center text-xs text-[var(--text-muted)] bg-[var(--surface-elevated)] rounded-xl p-4">
                Multi-year question-format shift requires parsed questions across historical papers.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={analysis.yearTrends}
                    margin={{ top: 10, right: 12, left: -12, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis dataKey="year" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                    <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface-main)',
                        borderColor: 'var(--border-divider)',
                        borderRadius: '12px',
                        color: 'var(--text-primary)',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="mcqCount" name="MCQ" stackId="fmt" fill="#0B57D0" />
                    <Bar dataKey="subjectiveCount" name="Subjective" stackId="fmt" fill="#188038" />
                    <Bar dataKey="numericalCount" name="Numerical" stackId="fmt" fill="#FF8A00" />
                    <Bar dataKey="caseStudyCount" name="Case-Based" stackId="fmt" fill="#9334E6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Question Type Distribution */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                Observed Historical Question Types
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                ACTUAL DATA
              </span>
            </div>

            {!hasQuestionTypes ? (
              <div className="h-64 flex items-center justify-center text-center text-xs text-[var(--text-muted)] bg-[var(--surface-elevated)] rounded-xl p-4">
                Question-type distribution requires parsed question text from structured PYQs or scanned PDFs.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analysis.questionTypeDistribution}
                      dataKey="count"
                      nameKey="type"
                      cx="50%"
                      cy="50%"
                      outerRadius={80}
                      label={({ name, percent }) => `${name} (${Math.round((percent || 0) * 100)}%)`}
                    >
                      {analysis.questionTypeDistribution.map((entry, idx) => (
                        <Cell key={entry.type} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface-main)',
                        borderColor: 'var(--border-divider)',
                        borderRadius: '12px',
                        color: 'var(--text-primary)',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Repeated Concepts Table */}
          <div className="lg:col-span-2 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                Top Recurring Topics in Library PYQs
              </h4>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                ACTUAL DATA
              </span>
            </div>

            {analysis.repeatedConceptSignals.length === 0 ? (
              <div className="h-44 flex items-center justify-center text-center text-xs text-[var(--text-muted)] bg-[var(--surface-elevated)] rounded-xl p-4">
                No repeated concept tags detected across matched PYQs yet.
              </div>
            ) : (
              <div className="overflow-y-auto max-h-64">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-divider)] text-[10px] text-[var(--text-muted)] uppercase">
                      <th className="py-2 pr-2">Topic / Concept</th>
                      <th className="py-2 px-2 text-right">Papers</th>
                      <th className="py-2 pl-2">Years</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {analysis.repeatedConceptSignals.map((sig) => (
                      <tr key={sig.concept}>
                        <td className="py-2 pr-2 font-medium text-[var(--text-primary)]">{sig.concept}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[var(--color-blue)] font-semibold">
                          {sig.occurrences}
                        </td>
                        <td className="py-2 pl-2 text-[11px] text-[var(--text-muted)]">
                          {sig.years.length > 0 ? sig.years.join(', ') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION B: AI ESTIMATED MARKS & DIFFICULTY WEIGHTAGE */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[var(--color-purple)]" />
            <span>AI Estimated Marks, Difficulty & Topic Importance</span>
          </h3>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-purple-bg)] text-[var(--color-purple)]">
            AI ESTIMATE
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
              Estimated Chapter Marks Weightage ({prediction.config.totalMarks}M Target)
            </h4>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={(predictions.aiEstimatedMarksDistribution || []).slice(0, 8)}
                  layout="vertical"
                  margin={{ top: 5, right: 16, left: 10, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis type="number" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="chapter"
                    width={120}
                    tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface-main)',
                      borderColor: 'var(--border-divider)',
                      borderRadius: '12px',
                      color: 'var(--text-primary)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="estimatedMarks" name="Est. Marks" fill="#9334E6" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-3 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
              Predicted Difficulty Split
            </h4>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={difficultyChartData}
                  margin={{ top: 10, right: 8, left: -16, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="level" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                  <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface-main)',
                      borderColor: 'var(--border-divider)',
                      borderRadius: '12px',
                      color: 'var(--text-primary)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Questions" radius={[6, 6, 0, 0]}>
                    {difficultyChartData.map((entry) => (
                      <Cell key={entry.level} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-3 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Info className="w-4 h-4 text-[var(--color-purple)]" />
              <span>Estimation Basis</span>
            </h4>
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {(predictions.aiEstimatedMarksDistribution || []).map((row) => (
                <div
                  key={row.chapter}
                  className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)]">{row.chapter}</span>
                    <span className="font-mono font-bold text-[var(--color-purple)] tabular-nums">
                      ~{row.estimatedMarks}M
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">{row.basis}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* SECTION C: MOCK TEST PERFORMANCE SUMMARY */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Award className="w-4 h-4 text-[var(--color-orange)]" />
              <span>Mock Test Performance & Weak-Topic Analysis</span>
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Aggregated accuracy, recurring weak topics, and strong chapters across your completed mock attempts.
            </p>
          </div>
          {onStartMockTest && (
            <button
              type="button"
              onClick={onStartMockTest}
              className="btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Take Mock Test</span>
            </button>
          )}
        </div>

        {!mockSummary ? (
          <div className="p-5 rounded-xl bg-[var(--surface-elevated)] border border-dashed border-[var(--border-divider)] text-center text-xs text-[var(--text-muted)]">
            No mock test attempts recorded yet. Complete a timed mock test to see accuracy trends, weak chapters, and improvement targets here.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                <div className="text-[11px] text-[var(--text-muted)]">Tests Taken</div>
                <div className="text-lg font-bold font-mono text-[var(--text-primary)] tabular-nums">
                  {mockSummary.totalAttempts}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                <div className="text-[11px] text-[var(--text-muted)]">Average Accuracy</div>
                <div className="text-lg font-bold font-mono text-[var(--color-blue)] tabular-nums">
                  {mockSummary.avgAccuracy}%
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                <div className="text-[11px] text-[var(--text-muted)]">Best Accuracy</div>
                <div className="text-lg font-bold font-mono text-[var(--color-green)] tabular-nums">
                  {mockSummary.bestAccuracy}%
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
                <div className="text-[11px] text-[var(--text-muted)]">Latest Score</div>
                <div className="text-lg font-bold font-mono text-[var(--color-orange)] tabular-nums">
                  {mockSummary.latestScore}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2">
                <div className="font-semibold text-[var(--color-red)]">Topics Needing Further Revision</div>
                {mockSummary.recurringWeakTopics.length === 0 ? (
                  <div className="text-[var(--text-muted)]">No weak topics flagged across completed mocks.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {mockSummary.recurringWeakTopics.map((topic) => (
                      <span
                        key={topic}
                        className="px-2.5 py-1 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] border border-[var(--color-red)]/30 font-medium"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2">
                <div className="font-semibold text-[var(--color-green)]">Strongest Chapters</div>
                {mockSummary.strongChapters.length === 0 ? (
                  <div className="text-[var(--text-muted)]">Score ≥75% on chapter questions to unlock strong chapter badges.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {mockSummary.strongChapters.map((ch) => (
                      <span
                        key={ch}
                        className="px-2.5 py-1 rounded-lg bg-[var(--accent-green-bg)] text-[var(--color-green)] border border-[var(--color-green)]/30 font-medium"
                      >
                        {ch}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
