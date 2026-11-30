import React, { useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Play,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { PredictedPaper } from '../../types/predictor';
import { exportPredictedPaperToPdf } from '../../services/predictorPdfExportService';

interface PredictedPaperViewProps {
  paper: PredictedPaper | null;
  isGenerating: boolean;
  isSaved: boolean;
  onGenerateNew: (variantSeed?: number) => void;
  onSavePaper: (paper: PredictedPaper) => void;
  onAttemptAsMock: (paper: PredictedPaper) => void;
  onToast: (msg: string, variant?: 'info' | 'error') => void;
}

export const PredictedPaperView: React.FC<PredictedPaperViewProps> = ({
  paper,
  isGenerating,
  isSaved,
  onGenerateNew,
  onSavePaper,
  onAttemptAsMock,
  onToast,
}) => {
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [variantCounter, setVariantCounter] = useState(2);

  if (!paper && !isGenerating) {
    return (
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 text-center shadow-[var(--shadow-card)] space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center mx-auto">
          <FileText className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-base font-bold text-[var(--text-primary)]">
            AI Predicted Question Paper Generator
          </h3>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Generate a full-length, board-formatted practice question paper matching your exact marks blueprint along with a separate step-by-step Answer Key & Marking Scheme.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onGenerateNew(1)}
          className="btn-primary px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <FileText className="w-4 h-4" />
          <span>Generate Predicted Question Paper</span>
        </button>
      </div>
    );
  }

  if (isGenerating) {
    return (
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-10 text-center shadow-[var(--shadow-card)] space-y-3">
        <Loader2 className="w-8 h-8 text-[var(--color-blue)] animate-spin mx-auto" />
        <h3 className="text-sm font-bold text-[var(--text-primary)]">
          Composing Predicted Question Paper & Marking Scheme...
        </h3>
        <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
          Balancing sections, aligning total marks, and drafting step-by-step answer key solutions.
        </p>
      </div>
    );
  }

  if (!paper) return null;

  const handleDownloadPdf = () => {
    try {
      exportPredictedPaperToPdf(paper, true);
      onToast('Downloaded predicted paper PDF with answer key');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not export PDF.', 'error');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-5">
      {/* Toolbar (hidden during print) */}
      <div className="print:hidden bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25">
            AI Practice Prediction
          </span>
          <span className="text-[var(--text-muted)] font-mono tabular-nums">
            {paper.totalMarks} Marks · {paper.durationMinutes} Mins
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const nextSeed = variantCounter;
              setVariantCounter((v) => v + 1);
              onGenerateNew(nextSeed);
            }}
            className="btn-outline px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Generate Another</span>
          </button>

          <button
            type="button"
            onClick={() => onSavePaper(paper)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              isSaved ? 'btn-outline text-[var(--color-green)]' : 'btn-charcoal'
            }`}
          >
            {isSaved ? <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-green)]" /> : <BookmarkCheck className="w-3.5 h-3.5" />}
            <span>{isSaved ? 'Saved' : 'Save Paper'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            className="btn-success px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download PDF</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="btn-outline px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>

          <button
            type="button"
            onClick={() => onAttemptAsMock(paper)}
            className="btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Attempt as Mock Exam</span>
          </button>
        </div>
      </div>

      {/* Practice Paper Sheet */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-6 sm:p-8 shadow-[var(--shadow-card)] space-y-6">
        {/* Practice Watermark / Disclaimer Banner */}
        <div className="p-3 rounded-xl bg-[var(--accent-yellow-bg)] border border-[var(--color-yellow)]/35 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-[var(--color-yellow)] shrink-0 mt-0.5" />
          <div>
            <strong className="text-[var(--color-yellow)]">AI Practice Prediction — Not an Official Exam Paper: </strong>
            <span className="text-[var(--text-secondary)]">
              {paper.disclaimer ||
                'Questions are generated from historical PYQ patterns for structured revision and practice only.'}
            </span>
          </div>
        </div>

        {/* Paper Title Header */}
        <div className="text-center border-b border-[var(--border-divider)] pb-5 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--color-blue)]">
            {paper.config.examBoard} · {paper.config.grade} · {paper.config.examType} ({paper.config.academicYear})
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)]">{paper.title}</h2>
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs font-mono font-semibold text-[var(--text-secondary)] pt-1 tabular-nums">
            <span>Maximum Marks: {paper.totalMarks}</span>
            <span>·</span>
            <span>Time Allowed: {paper.durationMinutes} Minutes</span>
            <span>·</span>
            <span>Subject: {paper.config.subject}</span>
          </div>
        </div>

        {/* General Instructions */}
        {paper.generalInstructions && paper.generalInstructions.length > 0 && (
          <div className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              General Instructions
            </h3>
            <ol className="list-decimal list-inside space-y-1 text-xs text-[var(--text-secondary)]">
              {paper.generalInstructions.map((inst, i) => (
                <li key={i}>{inst}</li>
              ))}
            </ol>
          </div>
        )}

        {/* Sections */}
        <div className="space-y-6">
          {paper.sections.map((section, sIdx) => (
            <div key={`${section.name}-${sIdx}`} className="space-y-4">
              <div className="px-4 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">{section.name}</h3>
                  {section.instructions && (
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{section.instructions}</p>
                  )}
                </div>
                <span className="text-xs font-mono font-bold text-[var(--color-blue)] tabular-nums">
                  {section.totalSectionMarks} Marks
                </span>
              </div>

              <div className="space-y-4 pl-1">
                {section.questions.map((q) => (
                  <div
                    key={q.questionNumber}
                    className="pb-4 border-b border-[var(--border-subtle)] last:border-b-0 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-sm text-[var(--text-primary)] leading-relaxed">
                        <span className="font-bold mr-1.5 tabular-nums">Q{q.questionNumber}.</span>
                        <span>{q.questionText}</span>
                      </div>
                      <span className="text-xs font-mono font-semibold text-[var(--text-muted)] shrink-0 tabular-nums">
                        [{q.marks}M]
                      </span>
                    </div>

                    {q.options && q.options.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-6 pt-1">
                        {q.options.map((opt, oIdx) => (
                          <div
                            key={oIdx}
                            className="px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs text-[var(--text-secondary)]"
                          >
                            {opt}
                          </div>
                        ))}
                      </div>
                    )}

                    {q.internalChoiceText && (
                      <div className="pl-6 pt-1 text-xs text-[var(--text-secondary)] italic">
                        <strong className="not-italic text-[var(--color-orange)] mr-1.5">OR</strong>
                        {q.internalChoiceText}
                      </div>
                    )}

                    <div className="pl-6 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>{q.chapter} · {q.topic} · {q.type}</span>
                      {q.difficulty && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-divider)] font-medium text-[var(--text-secondary)]">
                          {q.difficulty}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Toggleable Answer Key & Solutions */}
        <div className="pt-4 border-t border-[var(--border-divider)] space-y-4">
          <div className="print:hidden flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Answer Key & Marking Scheme Solutions
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Toggle solutions when checking your practice attempt or review stepwise points.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAnswerKey((prev) => !prev)}
              className="btn-outline px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              {showAnswerKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showAnswerKey ? 'Hide Answer Key' : 'View Answer Key & Solutions'}</span>
            </button>
          </div>

          {showAnswerKey && (
            <div className="space-y-3 pt-2">
              {paper.answerKey.map((ans) => (
                <div
                  key={ans.questionNumber}
                  className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--color-green)]">
                      Q{ans.questionNumber} {ans.correctOption ? `— Option: ${ans.correctOption}` : ''}
                    </span>
                    <span className="font-mono text-[var(--text-muted)] tabular-nums">{ans.marks} Marks</span>
                  </div>
                  <p className="text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                    {ans.modelAnswer}
                  </p>
                  {ans.markingSchemePoints && ans.markingSchemePoints.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] text-[var(--text-secondary)] space-y-0.5 pt-1">
                      {ans.markingSchemePoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
