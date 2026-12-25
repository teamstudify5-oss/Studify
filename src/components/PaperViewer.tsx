import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Download,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Layers,
  AlertCircle,
  RefreshCw,
  Scissors,
} from 'lucide-react';
import { Paper } from '../types';
import {
  COMMUNITY_BUCKET,
  parseStorageBucketAndPath,
  supabaseStorage,
} from '../services/supabaseStorage';
import { PdfCanvasViewer } from './PdfCanvasViewer';

export interface ActiveSnipSurface {
  element: HTMLCanvasElement | HTMLImageElement;
  pageNumber: number;
}

interface PaperViewerProps {
  paper: Paper;
  onDownload: () => void;
  isDownloading?: boolean;
  onRequestSnip?: (surface: ActiveSnipSurface) => void;
  onPageNumberChange?: (page: number) => void;
  compact?: boolean;
}

async function resolvePreviewBlobUrl(rawTarget: string): Promise<{ url: string; isObjectUrl: boolean }> {
  if (rawTarget.startsWith('blob:') || rawTarget.startsWith('data:')) {
    return { url: rawTarget, isObjectUrl: false };
  }

  const parsed = parseStorageBucketAndPath(rawTarget, COMMUNITY_BUCKET);
  if (parsed && parsed.isSupabaseStorage) {
    const direct = await supabaseStorage.downloadStorageBlob(rawTarget, COMMUNITY_BUCKET);
    if (direct.blob && !direct.error) {
      return { url: URL.createObjectURL(direct.blob), isObjectUrl: true };
    }

    const signed = await supabaseStorage.getSignedFileUrl(rawTarget, 300, {
      defaultBucket: parsed.bucket,
    });
    if (signed) {
      return { url: signed, isObjectUrl: false };
    }

    throw direct.error || new Error('Document preview could not be loaded from private storage.');
  }

  return { url: rawTarget, isObjectUrl: false };
}

export const PaperViewer: React.FC<PaperViewerProps> = ({
  paper,
  onDownload,
  isDownloading = false,
  onRequestSnip,
  onPageNumberChange,
  compact = false,
}) => {
  const [resolvedImageUrls, setResolvedImageUrls] = useState<string[]>([]);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [currentImagePageIndex, setCurrentImagePageIndex] = useState<number>(0);
  const [currentPdfPage, setCurrentPdfPage] = useState<number>(1);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeImgRef = useRef<HTMLImageElement | null>(null);

  const rawImageTargets: string[] =
    paper.imagePaths && paper.imagePaths.length > 0
      ? paper.imagePaths.filter(Boolean)
      : paper.imageUrls && paper.imageUrls.length > 0
      ? paper.imageUrls.filter(Boolean)
      : paper.isImageBased && (paper.filePath || paper.fileUrl)
      ? [paper.filePath || paper.fileUrl!]
      : [];

  const isImagePaper =
    paper.isImageBased ||
    rawImageTargets.length > 0 ||
    /\.(png|jpe?g|webp|gif|svg)(\?|#|$)/i.test(paper.fileName || paper.fileUrl || paper.filePath || '');

  const primaryPdfTarget = !isImagePaper ? paper.filePath || paper.fileUrl || null : null;
  const serializedImagesKey = rawImageTargets.join('|');

  useEffect(() => {
    setCurrentImagePageIndex(0);
    setCurrentPdfPage(1);
    activeCanvasRef.current = null;
    activeImgRef.current = null;
  }, [paper.id]);

  useEffect(() => {
    let active = true;
    const createdObjectUrls: string[] = [];

    const loadPreview = async () => {
      setPreviewError(null);

      if (isImagePaper && rawImageTargets.length > 0) {
        setLoadingPreview(true);
        try {
          const settled = await Promise.all(
            rawImageTargets.map(async (target) => {
              const res = await resolvePreviewBlobUrl(target);
              if (res.isObjectUrl) createdObjectUrls.push(res.url);
              return res.url;
            })
          );
          if (active) {
            setResolvedImageUrls(settled);
            setLoadingPreview(false);
          } else {
            createdObjectUrls.forEach((u) => URL.revokeObjectURL(u));
          }
        } catch (err: any) {
          createdObjectUrls.forEach((u) => URL.revokeObjectURL(u));
          if (active) {
            setResolvedImageUrls([]);
            setPreviewError(err?.message || 'Unable to load paper images.');
            setLoadingPreview(false);
          }
        }
        return;
      }

      setResolvedImageUrls([]);
      setLoadingPreview(false);
    };

    void loadPreview();

    return () => {
      active = false;
      createdObjectUrls.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore revoke failure
        }
      });
    };
  }, [paper.id, isImagePaper, serializedImagesKey, reloadNonce]);

  const handleRetryPreview = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const handlePdfCanvasRendered = useCallback((canvas: HTMLCanvasElement, pageNum: number) => {
    activeCanvasRef.current = canvas;
    setCurrentPdfPage(pageNum);
  }, []);

  const handlePdfPageChange = useCallback(
    (page: number) => {
      setCurrentPdfPage(page);
      onPageNumberChange?.(page);
    },
    [onPageNumberChange]
  );

  const handleTriggerSnip = () => {
    if (!onRequestSnip) return;
    if (isImagePaper && activeImgRef.current) {
      onRequestSnip({
        element: activeImgRef.current,
        pageNumber: currentImagePageIndex + 1,
      });
      return;
    }
    if (!isImagePaper && activeCanvasRef.current && activeCanvasRef.current.width > 0) {
      onRequestSnip({
        element: activeCanvasRef.current,
        pageNumber: currentPdfPage,
      });
    }
  };

  const sections = paper.sections || [];
  const hasStructuredTextQuestions =
    !isImagePaper &&
    Array.isArray(sections) &&
    sections.some((s) => Array.isArray(s.questions) && s.questions.length > 0);
  const currentImageUrl =
    resolvedImageUrls.length > 0 ? resolvedImageUrls[currentImagePageIndex] || resolvedImageUrls[0] : null;

  const canSnipCurrentView =
    Boolean(onRequestSnip) &&
    !hasStructuredTextQuestions &&
    ((isImagePaper && Boolean(currentImageUrl) && !loadingPreview && !previewError) ||
      (!isImagePaper && Boolean(primaryPdfTarget)));

  const hasMarks = typeof paper.totalMarks === 'number' && paper.totalMarks > 0;
  const hasDuration = typeof paper.timeAllowedMinutes === 'number' && paper.timeAllowedMinutes > 0;

  const fallbackDownloadLabel = isDownloading
    ? 'Preparing Download...'
    : isImagePaper
    ? rawImageTargets.length > 1
      ? 'Download All Pages (.zip)'
      : 'Download Photo'
    : 'Download PDF';

  return (
    <div className="border border-[var(--border-divider)] rounded-2xl bg-[var(--surface-main)] overflow-hidden shadow-[var(--shadow-card)]">
      {/* Top Toolbar */}
      <div className="border-b border-[var(--border-divider)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-[var(--surface-elevated)]">
        <div className="text-[var(--text-primary)] truncate font-mono text-[11px] flex items-center gap-2 min-w-0">
          {isImagePaper ? (
            <Layers className="w-3.5 h-3.5 text-[var(--color-blue)] shrink-0" />
          ) : (
            <BookOpen className="w-3.5 h-3.5 text-[var(--color-blue)] shrink-0" />
          )}
          <span className="truncate">{paper.fileName || `${paper.subject}_${paper.year}`}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isImagePaper && rawImageTargets.length > 1 && (
            <span className="font-mono text-[11px] text-[var(--text-secondary)] font-medium tabular-nums">
              Page {currentImagePageIndex + 1} of {rawImageTargets.length}
            </span>
          )}
          {canSnipCurrentView && (
            <button
              type="button"
              onClick={handleTriggerSnip}
              className="btn-outline px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              title="Crop a question from this page into your Revision Queue"
            >
              <Scissors className="w-3.5 h-3.5 text-[var(--color-blue)]" />
              <span>Snip Question</span>
            </button>
          )}
        </div>
      </div>

      {/* Reading Canvas */}
      <div className={`${compact ? 'p-2.5 sm:p-4' : 'p-4 sm:p-6'} overflow-x-auto flex justify-center bg-[var(--surface-secondary)] min-h-[420px]`}>
        <div className="w-full max-w-[860px] space-y-5">
          {hasStructuredTextQuestions ? (
            <div className="space-y-4">
              <div className="border border-[var(--border-divider)] rounded-xl p-5 bg-[var(--surface-main)] text-center space-y-2 shadow-[var(--shadow-card)]">
                <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                  {paper.examBoard} — {paper.grade}
                </h2>
                <div className="text-xs text-[var(--text-secondary)]">
                  {paper.subject} · Year {paper.year} {paper.eventName ? `· ${paper.eventName}` : ''}
                </div>
                {(hasMarks || hasDuration) && (
                  <div className="text-xs text-[var(--text-secondary)] flex justify-between font-mono tabular-nums border-t border-[var(--border-divider)] pt-2 px-1">
                    <span>{hasDuration ? `Duration: ${paper.timeAllowedMinutes! / 60} Hours` : ''}</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {hasMarks ? `Total Marks: ${paper.totalMarks}` : ''}
                    </span>
                  </div>
                )}
              </div>

              {sections.map((section) => (
                <div key={section.id} className="space-y-3">
                  <div className="border-b border-[var(--border-divider)] pb-1.5 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-xs uppercase tracking-wider text-[var(--text-primary)]">
                        {section.name} — {section.title}
                      </h3>
                      {section.instructions && (
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{section.instructions}</p>
                      )}
                    </div>
                    {section.totalMarks && (
                      <span className="font-mono text-xs text-[var(--color-green)] font-semibold">
                        {section.totalMarks} Marks
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {section.questions.map((q) => (
                      <div
                        key={q.id}
                        className="p-4 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl space-y-2 shadow-[var(--shadow-card)]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 flex-1">
                            <span className="font-mono text-xs text-[var(--color-blue)] font-bold shrink-0">
                              Q{q.number}.
                            </span>
                            <p className="text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed whitespace-pre-line">
                              {q.text}
                            </p>
                          </div>
                          {q.marks && (
                            <span className="font-mono text-xs text-[var(--text-secondary)] bg-[var(--surface-secondary)] px-2 py-0.5 rounded-md border border-[var(--border-divider)] shrink-0 font-semibold">
                              [{q.marks}M]
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : isImagePaper ? (
            <div className="space-y-4">
              {rawImageTargets.length > 1 && (
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface-main)] border border-[var(--border-divider)] text-xs shadow-[var(--shadow-card)]">
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.max(0, currentImagePageIndex - 1);
                      setCurrentImagePageIndex(next);
                      onPageNumberChange?.(next + 1);
                    }}
                    disabled={currentImagePageIndex === 0}
                    className="btn-outline px-3 py-1.5 rounded-lg disabled:opacity-30 flex items-center gap-1 cursor-pointer font-medium"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Previous Page</span>
                  </button>

                  <div className="flex items-center gap-1.5 overflow-x-auto max-w-[220px] sm:max-w-md py-1">
                    {rawImageTargets.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setCurrentImagePageIndex(idx);
                          onPageNumberChange?.(idx + 1);
                        }}
                        className={`w-7 h-7 rounded-lg font-mono text-xs font-semibold shrink-0 cursor-pointer ${
                          currentImagePageIndex === idx
                            ? 'btn-primary'
                            : 'btn-outline'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(rawImageTargets.length - 1, currentImagePageIndex + 1);
                      setCurrentImagePageIndex(next);
                      onPageNumberChange?.(next + 1);
                    }}
                    disabled={currentImagePageIndex === rawImageTargets.length - 1}
                    className="btn-outline px-3 py-1.5 rounded-lg disabled:opacity-30 flex items-center gap-1 cursor-pointer font-medium"
                  >
                    <span>Next Page</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="border border-[var(--border-divider)] rounded-2xl overflow-hidden bg-[var(--surface-main)] p-2 sm:p-4 flex flex-col items-center shadow-[var(--shadow-card)]">
                {loadingPreview ? (
                  <div className="py-20 text-center text-xs text-[var(--text-secondary)] space-y-3">
                    <div className="w-5 h-5 border-2 border-[var(--text-secondary)] border-t-transparent rounded-full animate-spin mx-auto" />
                    <p>Loading private document photograph...</p>
                  </div>
                ) : previewError ? (
                  <div className="py-16 text-center text-xs text-[var(--color-red)] space-y-3">
                    <AlertCircle className="w-6 h-6 mx-auto" />
                    <p>{previewError}</p>
                    <button
                      type="button"
                      onClick={handleRetryPreview}
                      className="btn-outline px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Preview</span>
                    </button>
                  </div>
                ) : currentImageUrl ? (
                  <img
                    ref={activeImgRef}
                    src={currentImageUrl}
                    crossOrigin="anonymous"
                    alt={`${paper.title} - Page ${currentImagePageIndex + 1}`}
                    className="w-full h-auto rounded-xl object-contain max-h-[85vh] shadow-sm select-none"
                  />
                ) : (
                  <div className="py-20 text-center text-xs text-[var(--text-secondary)]">
                    No preview photograph available.
                  </div>
                )}
              </div>

              {resolvedImageUrls.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-2 pt-1">
                  {resolvedImageUrls.map((url, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setCurrentImagePageIndex(idx);
                        onPageNumberChange?.(idx + 1);
                      }}
                      className={`relative rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer transition-all ${
                        currentImagePageIndex === idx
                          ? 'border-[var(--accent-blue)] ring-2 ring-[var(--accent-blue)]/30 scale-105'
                          : 'border-[var(--border-divider)] hover:border-[var(--text-muted)] opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={url}
                        alt={`Page thumbnail ${idx + 1}`}
                        className="w-14 h-18 object-cover bg-[var(--surface-elevated)]"
                      />
                      <span className="absolute bottom-0 inset-x-0 bg-black/70 text-white font-mono text-[9px] text-center py-0.5">
                        P.{idx + 1}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : primaryPdfTarget ? (
            <PdfCanvasViewer
              pdfSource={primaryPdfTarget}
              title={paper.title}
              pageNumber={currentPdfPage}
              onPageChange={handlePdfPageChange}
              onCanvasRendered={handlePdfCanvasRendered}
              onDownloadFallback={onDownload}
              isDownloading={isDownloading}
              compact={compact}
            />
          ) : (
            <div className="py-12 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-divider)] rounded-xl bg-[var(--surface-main)] p-8 space-y-3 shadow-[var(--shadow-card)]">
              <p>{previewError || `Document: ${paper.fileName}`}</p>
              <button
                type="button"
                onClick={onDownload}
                disabled={isDownloading}
                className="btn-primary px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {fallbackDownloadLabel}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
