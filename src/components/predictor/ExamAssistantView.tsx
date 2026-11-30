import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Bot,
  FileText,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import {
  AssistantMessage,
  MockTestAttempt,
  SavedExamPrediction,
  UploadedStudyMaterial,
} from '../../types/predictor';

interface ExamAssistantViewProps {
  activePrediction: SavedExamPrediction | null;
  materials: UploadedStudyMaterial[];
  mockAttempts: MockTestAttempt[];
  libraryStats: {
    totalPapers: number;
    totalSubjects: number;
    subjects: Array<{ subject: string; paperCount: number }>;
  };
  onToast: (msg: string, variant?: 'info' | 'error') => void;
}

const STARTER_PROMPTS = [
  'What chapters should I revise first based on my PYQs?',
  'Summarize key topics from my uploaded materials',
  'Which repeated question patterns appear most often?',
  'Create a 3-point revision strategy for my weak mock topics',
];

export const ExamAssistantView: React.FC<ExamAssistantViewProps> = ({
  activePrediction,
  materials,
  mockAttempts,
  libraryStats,
  onToast,
}) => {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const includedMaterials = useMemo(
    () => materials.filter((m) => m.included && m.extractionStatus === 'extracted'),
    [materials]
  );

  const buildRequestContext = () => {
    const predictionContext = activePrediction
      ? {
          title: activePrediction.title,
          config: {
            examBoard: activePrediction.config.examBoard,
            grade: activePrediction.config.grade,
            subject: activePrediction.config.subject,
            examType: activePrediction.config.examType,
            targetExamDate: activePrediction.config.targetExamDate,
            totalMarks: activePrediction.config.totalMarks,
          },
          executiveSummary: activePrediction.predictions.executiveSummary,
          patternComparisonInsight: activePrediction.predictions.patternComparisonInsight,
          completedTopics: activePrediction.completedTopics || [],
          highPriorityChapters: (activePrediction.predictions.highPriorityChapters || [])
            .slice(0, 8)
            .map((ch) => ({
              chapter: ch.chapter,
              revisionPriority: ch.revisionPriority,
              estimatedImportancePercent: ch.estimatedImportancePercent,
              estimatedMarksShare: ch.estimatedMarksShare,
              keySubtopics: ch.keySubtopics.slice(0, 5),
              supportingPaperRefs: ch.supportingPaperRefs.slice(0, 3),
            })),
          importantTopics: (activePrediction.predictions.importantTopics || [])
            .slice(0, 10)
            .map((t) => ({
              topic: t.topic,
              chapter: t.chapter,
              priority: t.priority,
              estimatedMarks: t.estimatedMarks,
              rationale: t.rationale,
              supportingPaperRefs: t.supportingPaperRefs.slice(0, 3),
            })),
          frequentlyRepeatedQuestions: (
            activePrediction.predictions.frequentlyRepeatedQuestions || []
          ).slice(0, 8),
        }
      : undefined;

    const uploadedMaterials = includedMaterials.slice(0, 6).map((m) => ({
      fileName: m.fileName,
      summary: m.summary,
      topicsDetected: m.topicsDetected,
      extractedText: m.extractedText.slice(0, 2200),
    }));

    const librarySummary = {
      totalPapers: libraryStats.totalPapers,
      totalSubjects: libraryStats.totalSubjects,
      topSubjects: libraryStats.subjects.slice(0, 6),
    };

    const recentMockSummary = mockAttempts.slice(0, 4).map((m) => ({
      subject: m.subject,
      examBoard: m.config.examBoard,
      score: m.score,
      maxScore: m.maxScore,
      accuracyPercent: m.evaluation?.accuracyPercent ?? 0,
      weakTopics: m.evaluation?.weakTopics || [],
      completedAt: m.completedAt,
    }));

    return {
      predictionContext,
      uploadedMaterials,
      librarySummary,
      recentMockSummary,
    };
  };

  const handleSend = async (rawQuestion?: string) => {
    const questionText = (rawQuestion ?? input).trim();
    if (!questionText || isSending) return;

    const userMsg: AssistantMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: questionText,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!rawQuestion) setInput('');
    setIsSending(true);

    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 50);

    try {
      const ctx = buildRequestContext();
      const resp = await fetch('/api/predictor/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: questionText,
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          ...ctx,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.answer) {
        throw new Error(data.error || 'Exam Assistant could not generate a response.');
      }

      const assistantMsg: AssistantMessage = {
        id: `msg-a-${Date.now()}`,
        role: 'assistant',
        content: String(data.answer),
        citations: Array.isArray(data.citations) ? data.citations.map(String) : [],
        followUpSuggestions: Array.isArray(data.followUpSuggestions)
          ? data.followUpSuggestions.map(String)
          : [],
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 60);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Assistant request failed.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Grounded Context Header */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                AI Exam Assistant
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Ask questions about your active PYQ predictions, repeated exam patterns, uploaded materials, or mock test weak spots.
              </p>
            </div>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="btn-outline px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Chat</span>
            </button>
          )}
        </div>

        {/* Active Context Signals Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-[var(--color-blue)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] text-[var(--text-muted)]">Active Prediction</div>
              <div className="font-semibold text-[var(--text-primary)] truncate">
                {activePrediction
                  ? `${activePrediction.config.subject} (${activePrediction.config.examBoard})`
                  : 'General PYQ Context'}
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-[var(--color-green)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] text-[var(--text-muted)]">Uploaded Materials</div>
              <div className="font-semibold text-[var(--text-primary)] tabular-nums">
                {includedMaterials.length} document{includedMaterials.length === 1 ? '' : 's'} attached
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-[var(--color-purple)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] text-[var(--text-muted)]">Repository & Mocks</div>
              <div className="font-semibold text-[var(--text-primary)] tabular-nums">
                {libraryStats.totalPapers} PYQs · {mockAttempts.length} Mock{mockAttempts.length === 1 ? '' : 's'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Chat Workspace */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl shadow-[var(--shadow-card)] flex flex-col overflow-hidden">
        <div className="p-4 sm:p-5 space-y-4 min-h-[340px] max-h-[540px] overflow-y-auto">
          {messages.length === 0 ? (
            <div className="py-8 text-center space-y-5 max-w-2xl mx-auto">
              <div className="w-11 h-11 rounded-2xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center mx-auto">
                <Bot className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  Start a Study Conversation Grounded in Your Data
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Choose a starter prompt below or type your own question about chapters, weightage, uploaded notes, or mock test performance.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isSending}
                    onClick={() => handleSend(prompt)}
                    className="p-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-secondary)] border border-[var(--border-divider)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer disabled:opacity-50 text-left"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex items-start gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isUser && (
                      <div className="w-8 h-8 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center shrink-0 mt-0.5">
                        <Bot className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      className={`max-w-[85%] sm:max-w-[78%] rounded-2xl p-3.5 sm:p-4 text-xs sm:text-sm space-y-2.5 ${
                        isUser
                          ? 'bg-[var(--solid-blue)] text-white'
                          : 'bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                      {!isUser && msg.citations && msg.citations.length > 0 && (
                        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                            Referenced Evidence & Sources
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.citations.map((cite, idx) => (
                              <span
                                key={`${cite}-${idx}`}
                                className="px-2 py-0.5 rounded-md bg-[var(--accent-green-bg)] text-[var(--color-green)] border border-[var(--color-green)]/25 text-[11px] font-medium"
                              >
                                {cite}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {!isUser && msg.followUpSuggestions && msg.followUpSuggestions.length > 0 && (
                        <div className="pt-1.5 flex flex-wrap gap-1.5">
                          {msg.followUpSuggestions.map((sug, idx) => (
                            <button
                              key={`${sug}-${idx}`}
                              type="button"
                              disabled={isSending}
                              onClick={() => handleSend(sug)}
                              className="px-2.5 py-1 rounded-lg bg-[var(--surface-main)] hover:bg-[var(--accent-blue-bg)] border border-[var(--border-divider)] text-[11px] font-medium text-[var(--color-blue)] transition-colors cursor-pointer disabled:opacity-50 text-left"
                            >
                              {sug}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {isUser && (
                      <div className="w-8 h-8 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 mt-0.5">
                        <User className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                );
              })}

              {isSending && (
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center shrink-0">
                    <Loader2 className="w-4 h-4 animate-spin" />
                  </div>
                  <div className="rounded-2xl px-4 py-3 bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs text-[var(--text-secondary)]">
                    Analyzing your PYQ predictions and study materials...
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input Composer */}
        <div className="p-3.5 sm:p-4 border-t border-[var(--border-divider)] bg-[var(--surface-elevated)] space-y-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                activePrediction
                  ? `Ask anything about ${activePrediction.config.subject} predictions, PYQs, or study priorities...`
                  : 'Ask anything about PYQ trends, uploaded study files, or exam revision...'
              }
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs sm:text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
            />
            <button
              type="submit"
              disabled={!input.trim() || isSending}
              className="btn-primary px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>Ask</span>
            </button>
          </form>

          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-yellow)] shrink-0" />
            <span>
              Guidance is strictly for evidence-based study preparation from analyzed PYQs and uploaded files, not a guarantee of exam appearance.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
