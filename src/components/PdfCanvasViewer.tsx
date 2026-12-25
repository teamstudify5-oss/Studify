import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  AlertCircle,
  RefreshCw,
  Download,
} from 'lucide-react';
import {
  COMMUNITY_BUCKET,
  parseStorageBucketAndPath,
  supabaseStorage,
} from '../services/supabaseStorage';

if (pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface PdfCanvasViewerProps {
  pdfSource: string | Uint8Array | Blob | null;
  title?: string;
  pageNumber?: number;
  onPageChange?: (page: number, totalPages: number) => void;
  onCanvasRendered?: (canvas: HTMLCanvasElement, pageNumber: number) => void;
  onDownloadFallback?: () => void;
  isDownloading?: boolean;
  compact?: boolean;
  maxHeightClass?: string;
  defaultBucket?: string;
}

async function resolvePdfBytes(
  source: string | Uint8Array | Blob,
  defaultBucket: string
): Promise<Uint8Array> {
  if (source instanceof Uint8Array) {
    return source;
  }
  if (source instanceof Blob) {
    return new Uint8Array(await source.arrayBuffer());
  }

  const parsed = parseStorageBucketAndPath(source, defaultBucket);
  if (parsed && parsed.isSupabaseStorage) {
    const dl = await supabaseStorage.downloadStorageBlob(source, defaultBucket);
    if (dl.blob && !dl.error) {
      return new Uint8Array(await dl.blob.arrayBuffer());
    }
    const signedUrl = await supabaseStorage.getSignedFileUrl(source, 300, {
      defaultBucket: parsed.bucket,
    });
    if (signedUrl) {
      const resp = await fetch(signedUrl);
      if (resp.ok) {
        return new Uint8Array(await resp.arrayBuffer());
      }
    }
    throw dl.error || new Error('Could not retrieve PDF from private storage.');
  }

  const response = await fetch(source);
  if (!response.ok) {
    throw new Error(`Failed to load PDF (HTTP ${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfSource,
  title = 'Question Paper',
  pageNumber: controlledPage,
  onPageChange,
  onCanvasRendered,
  onDownloadFallback,
  isDownloading = false,
  compact = false,
  maxHeightClass = 'max-h-[76vh]',
  defaultBucket = COMMUNITY_BUCKET,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const [numPages, setNumPages] = useState<number>(0);
  const [internalPage, setInternalPage] = useState<number>(1);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [isLoadingDoc, setIsLoadingDoc] = useState<boolean>(false);
  const [isRenderingPage, setIsRenderingPage] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(760);

  const currentPage = controlledPage ?? internalPage;

  const setPage = useCallback(
    (next: number, total: number) => {
      const clamped = Math.max(1, Math.min(Math.max(1, total), next));
      if (controlledPage === undefined) {
        setInternalPage(clamped);
      }
      onPageChange?.(clamped, total);
    },
    [controlledPage, onPageChange]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (el.clientWidth > 120) {
      setContainerWidth(Math.floor(el.clientWidth));
    }
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 120) {
        setContainerWidth(Math.floor(w));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let active = true;

    const cleanupDoc = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        try {
          pdfDocRef.current.cleanup();
        } catch {
          // ignore
        }
        pdfDocRef.current = null;
      }
      if (loadingTaskRef.current) {
        try {
          await loadingTaskRef.current.destroy();
        } catch {
          // ignore
        }
        loadingTaskRef.current = null;
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
    };

    if (!pdfSource) {
      void cleanupDoc();
      setNumPages(0);
      setLoadError(null);
      return;
    }

    const loadDocument = async () => {
      await cleanupDoc();
      if (!active) return;

      setIsLoadingDoc(true);
      setLoadError(null);
      setNumPages(0);

      try {
        const bytes = await resolvePdfBytes(pdfSource, defaultBucket);
        if (!active) return;

        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        loadingTaskRef.current = loadingTask;
        const doc = await loadingTask.promise;
        if (!active) {
          try {
            doc.cleanup();
          } catch {
            // ignore
          }
          await loadingTask.destroy().catch(() => undefined);
          if (loadingTaskRef.current === loadingTask) {
            loadingTaskRef.current = null;
          }
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setPage(1, doc.numPages);
      } catch (err: any) {
        if (active) {
          setLoadError(err?.message || 'Unable to render this PDF document in browser preview.');
        }
      } finally {
        if (active) {
          setIsLoadingDoc(false);
        }
      }
    };

    void loadDocument();

    return () => {
      active = false;
      void cleanupDoc();
    };
  }, [pdfSource, defaultBucket, reloadNonce]);

  useEffect(() => {
    let active = true;
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || numPages === 0 || isLoadingDoc) return;

    const pageToRender = Math.max(1, Math.min(numPages, currentPage));

    const renderCurrentPage = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }

      setIsRenderingPage(true);
      let pdfPage: pdfjsLib.PDFPageProxy | null = null;
      try {
        pdfPage = await doc.getPage(pageToRender);
        if (!active) {
          pdfPage.cleanup();
          return;
        }

        const baseViewport = pdfPage.getViewport({ scale: 1 });
        const targetCssWidth = Math.max(260, Math.min(containerWidth - 16, 1100));
        const fitScale = targetCssWidth / Math.max(1, baseViewport.width);
        const cssScale = fitScale * zoomScale;
        const cssViewport = pdfPage.getViewport({ scale: cssScale });

        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const maxPixelScale = Math.min(dpr, 1920 / Math.max(1, cssViewport.width));
        const outputScale = Math.max(1, maxPixelScale);

        canvas.width = Math.max(1, Math.floor(cssViewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(cssViewport.height * outputScale));
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable.');

        ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0);
        const task = pdfPage.render({
          canvasContext: ctx,
          viewport: cssViewport,
          canvas,
        });
        renderTaskRef.current = task;
        await task.promise;
        if (!active) return;

        renderTaskRef.current = null;
        onCanvasRendered?.(canvas, pageToRender);
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException' && active) {
          setLoadError(err?.message || 'Failed to render PDF page.');
        }
      } finally {
        if (pdfPage) {
          try {
            pdfPage.cleanup();
          } catch {
            // ignore
          }
        }
        if (active) {
          setIsRenderingPage(false);
        }
      }
    };

    void renderCurrentPage();

    return () => {
      active = false;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [currentPage, numPages, zoomScale, containerWidth, isLoadingDoc, onCanvasRendered]);

  return (
    <div ref={containerRef} className="w-full space-y-2.5">
      {/* Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-divider)] bg-[var(--surface-main)] ${
          compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
        } text-xs shadow-xs`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPage(currentPage - 1, numPages)}
            disabled={currentPage <= 1 || numPages === 0}
            className="btn-outline px-2 py-1 rounded-lg disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
            aria-label="Previous PDF page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            {!compact && <span className="hidden sm:inline">Prev</span>}
          </button>
          <span className="font-mono text-[11px] font-medium text-[var(--text-primary)] tabular-nums px-1.5">
            {numPages > 0 ? `Page ${currentPage} / ${numPages}` : 'PDF'}
          </span>
          <button
            type="button"
            onClick={() => setPage(currentPage + 1, numPages)}
            disabled={currentPage >= numPages || numPages === 0}
            className="btn-outline px-2 py-1 rounded-lg disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer"
            aria-label="Next PDF page"
          >
            {!compact && <span className="hidden sm:inline">Next</span>}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
            disabled={zoomScale <= 0.75}
            className="btn-outline p-1.5 rounded-lg disabled:opacity-35 cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] text-[var(--text-secondary)] w-11 text-center tabular-nums">
            {Math.round(zoomScale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
            disabled={zoomScale >= 2}
            className="btn-outline p-1.5 rounded-lg disabled:opacity-35 cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Page Surface */}
      <div
        className={`relative border border-[var(--border-divider)] rounded-xl bg-[var(--surface-main)] overflow-auto ${maxHeightClass} flex justify-center p-2 sm:p-3 shadow-[var(--shadow-card)]`}
      >
        {isLoadingDoc ? (
          <div className="py-16 text-center text-xs text-[var(--text-secondary)] space-y-2.5">
            <div className="w-5 h-5 border-2 border-[var(--text-secondary)] border-t-transparent rounded-full animate-spin mx-auto" />
            <p>Rendering PDF pages locally...</p>
          </div>
        ) : loadError ? (
          <div className="py-12 px-4 text-center space-y-3 max-w-md">
            <AlertCircle className="w-6 h-6 text-[var(--color-red)] mx-auto" />
            <p className="text-xs text-[var(--color-red)]">{loadError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Preview</span>
              </button>
              {onDownloadFallback && (
                <button
                  type="button"
                  onClick={onDownloadFallback}
                  disabled={isDownloading}
                  className="btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isDownloading ? 'Preparing...' : 'Download PDF'}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="relative inline-block">
            <canvas
              ref={canvasRef}
              aria-label={`${title} — Page ${currentPage}`}
              className="block rounded-lg bg-white shadow-xs max-w-full h-auto"
            />
            {isRenderingPage && (
              <div className="absolute inset-0 bg-[var(--surface-main)]/60 flex items-center justify-center rounded-lg">
                <div className="w-5 h-5 border-2 border-[var(--color-blue)] border-t-transparent rounded-full animate-spin" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
