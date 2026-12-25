import React, { useEffect, useRef, useState } from 'react';
import { Scissors, X, Check, RotateCcw, Loader2, AlertCircle } from 'lucide-react';
import { Paper } from '../types';
import { StudyProject } from '../types/workspace';
import { workspaceService } from '../services/workspaceService';
import { ActiveSnipSurface } from './PaperViewer';

interface QuestionSnipperModalProps {
  isOpen: boolean;
  paper: Paper;
  surface: ActiveSnipSurface | null;
  onClose: () => void;
  onSaved: (projectTitle: string, questionLabel: string, projectId: string) => void;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const QuestionSnipperModal: React.FC<QuestionSnipperModalProps> = ({
  isOpen,
  paper,
  surface,
  onClose,
  onSaved,
}) => {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [projects, setProjects] = useState<StudyProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [questionLabel, setQuestionLabel] = useState<string>('Q1');
  const [note, setNote] = useState<string>('');
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const list = workspaceService.getProjects();
    setProjects(list);
    if (list.length > 0) {
      const linked = list.find((p) => p.paperIds.includes(paper.id));
      setSelectedProjectId((linked || list[0]).id);
    } else {
      setSelectedProjectId('');
    }
    setQuestionLabel(`Q1 (Page ${surface?.pageNumber || 1})`);
    setNote('');
    setCropRect(null);
    setErrorMsg(null);
  }, [isOpen, paper.id, surface?.pageNumber]);

  useEffect(() => {
    if (!isOpen || !surface || !previewCanvasRef.current) return;
    const dest = previewCanvasRef.current;
    const src = surface.element;

    const srcWidth =
      src instanceof HTMLCanvasElement ? src.width : src.naturalWidth || src.width || 800;
    const srcHeight =
      src instanceof HTMLCanvasElement ? src.height : src.naturalHeight || src.height || 1000;

    if (!srcWidth || !srcHeight) return;

    const scale = Math.min(1, 1400 / srcWidth);
    dest.width = Math.max(1, Math.round(srcWidth * scale));
    dest.height = Math.max(1, Math.round(srcHeight * scale));

    const ctx = dest.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dest.width, dest.height);
    try {
      ctx.drawImage(src, 0, 0, dest.width, dest.height);
    } catch {
      setErrorMsg('Unable to snapshot this page image for cropping.');
    }
  }, [isOpen, surface]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen || !surface) return null;

  const getRelativePoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    return {
      x: x / Math.max(1, rect.width),
      y: y / Math.max(1, rect.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e);
    dragStartRef.current = pt;
    setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return;
    const pt = getRelativePoint(e);
    const start = dragStartRef.current;
    setCropRect({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      w: Math.abs(pt.x - start.x),
      h: Math.abs(pt.y - start.y),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStartRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragStartRef.current = null;
    }
  };

  const handleSaveSnip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !previewCanvasRef.current) return;

    const cleanLabel = questionLabel.trim() || `Page ${surface.pageNumber} Snip`;
    setIsSaving(true);
    setErrorMsg(null);

    try {
      let targetProjectId = selectedProjectId;
      let targetProjectTitle = projects.find((p) => p.id === targetProjectId)?.title || '';

      if (!targetProjectId) {
        const created = await workspaceService.createProjectAsync({
          title: `${paper.subject || 'General'} Revision`,
          subject: paper.subject,
          examBoard: paper.examBoard,
          color: 'cyan',
          paperIds: [paper.id],
        });
        if (created.error || !created.project) {
          throw created.error || new Error('Could not create a project for your revision queue.');
        }
        targetProjectId = created.project.id;
        targetProjectTitle = created.project.title;
      }

      const srcCanvas = previewCanvasRef.current;
      const useRect =
        cropRect && cropRect.w > 0.03 && cropRect.h > 0.03
          ? cropRect
          : { x: 0, y: 0, w: 1, h: 1 };

      const sx = Math.max(0, Math.round(useRect.x * srcCanvas.width));
      const sy = Math.max(0, Math.round(useRect.y * srcCanvas.height));
      const sw = Math.max(16, Math.round(useRect.w * srcCanvas.width));
      const sh = Math.max(16, Math.round(useRect.h * srcCanvas.height));

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = Math.min(sw, 1280);
      cropCanvas.height = Math.max(16, Math.round((sh * cropCanvas.width) / sw));

      const cropCtx = cropCanvas.getContext('2d');
      if (!cropCtx) throw new Error('Unable to create cropped snippet canvas.');
      cropCtx.fillStyle = '#ffffff';
      cropCtx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
      cropCtx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);

      const blob = await new Promise<Blob>((resolve, reject) => {
        cropCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode snippet image.'))),
          'image/png',
          0.92
        );
      });

      const uniqueSuffix = Date.now().toString(36);
      const res = await workspaceService.upsertRevisionItemAsync(targetProjectId, {
        dedupeKey: `snip:${paper.id}:p${surface.pageNumber}:${cleanLabel.toLowerCase()}:${uniqueSuffix}`,
        sourceType: 'snip',
        paperId: paper.id,
        paperTitle: paper.title,
        questionLabel: cleanLabel,
        pageNumber: surface.pageNumber,
        note: note.trim(),
        status: 'needs_revision',
        imageBlob: blob,
        fileName: `snip_${paper.id}_p${surface.pageNumber}.png`,
      });

      if (res.error || !res.item) {
        throw res.error || new Error('Could not save question snippet.');
      }

      cropCanvas.width = 0;
      cropCanvas.height = 0;
      onSaved(targetProjectTitle, cleanLabel, targetProjectId);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save question snippet.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="presentation"
      onClick={() => !isSaving && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--modal-backdrop)] animate-in fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-snipper-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl max-w-2xl w-full p-4 sm:p-5 space-y-4 shadow-[var(--shadow-popover)] max-h-[92vh] overflow-y-auto text-xs animate-in fade-in zoom-in-95"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-divider)] pb-3">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-[var(--color-blue)]" />
            <h2 id="question-snipper-title" className="text-sm font-bold text-[var(--text-primary)]">
              Snip Question to Revision Queue
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-outline p-1.5 rounded-lg cursor-pointer"
            aria-label="Close snipper"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
          <span>Drag on the page below to select a question box (leave unselected to save full page).</span>
          {cropRect && cropRect.w > 0.03 && (
            <button
              type="button"
              onClick={() => setCropRect(null)}
              className="btn-outline px-2 py-1 rounded inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Crop</span>
            </button>
          )}
        </div>

        {/* Crop Canvas Area */}
        <div className="relative rounded-xl border border-[var(--border-divider)] bg-[var(--surface-secondary)] overflow-hidden flex justify-center">
          <div className="relative inline-block max-w-full">
            <canvas
              ref={previewCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block max-w-full max-h-[45vh] h-auto touch-none cursor-crosshair select-none bg-white"
            />
            {cropRect && cropRect.w > 0.01 && cropRect.h > 0.01 && (
              <div
                className="pointer-events-none absolute border-2 border-[var(--color-blue)] bg-[var(--color-blue)]/15 rounded-xs"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
              />
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-[var(--color-red)] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSaveSnip} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Question Label *
              </label>
              <input
                type="text"
                required
                value={questionLabel}
                onChange={(e) => setQuestionLabel(e.target.value)}
                placeholder="e.g. Q14 (Ray Optics)"
                className="w-full px-3 py-1.5 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Save to Study Project
              </label>
              {projects.length > 0 ? (
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full px-3 py-1.5 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[var(--text-secondary)]">
                  Auto-creates "{paper.subject || 'General'} Revision"
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Revision Note (optional)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Revisit sign convention & derivation step"
              className="w-full px-3 py-1.5 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)] resize-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="btn-outline px-3 py-1.5 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="btn-primary px-4 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Save to Revision Queue</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
