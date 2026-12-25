import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Trash2,
  Eye,
  Scissors,
  Flag,
  RotateCcw,
  X,
  Image as ImageIcon,
} from 'lucide-react';
import { Paper } from '../../types';
import { RevisionItem, StudyProject } from '../../types/workspace';
import { workspaceService } from '../../services/workspaceService';
import { APP_BUCKET, supabaseStorage } from '../../services/supabaseStorage';
import { noteAttachmentStore } from '../../services/noteAttachmentStore';

interface RevisionQueuePanelProps {
  project: StudyProject;
  allPapers: Paper[];
  onSelectPaper: (paper: Paper) => void;
  onRefreshProject: () => void;
}

async function resolveRevisionSnipUrl(item: RevisionItem): Promise<{ url: string | null; isObjectUrl: boolean }> {
  if (item.localBlobKey) {
    const blob = await noteAttachmentStore.getLocalBlob(item.localBlobKey);
    if (blob) {
      return { url: URL.createObjectURL(blob), isObjectUrl: true };
    }
  }
  if (item.attachmentPath) {
    const dl = await supabaseStorage.downloadStorageBlob(
      item.attachmentPath,
      item.attachmentBucket || APP_BUCKET
    );
    if (dl.blob && !dl.error) {
      return { url: URL.createObjectURL(dl.blob), isObjectUrl: true };
    }
    const signed = await supabaseStorage.getSignedFileUrl(item.attachmentPath, 300, {
      defaultBucket: item.attachmentBucket || APP_BUCKET,
    });
    if (signed) {
      return { url: signed, isObjectUrl: false };
    }
  }
  return { url: null, isObjectUrl: false };
}

export const RevisionQueuePanel: React.FC<RevisionQueuePanelProps> = ({
  project,
  allPapers,
  onSelectPaper,
  onRefreshProject,
}) => {
  const [filter, setFilter] = useState<'all' | 'needs_revision' | 'resolved'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightboxItem, setLightboxItem] = useState<RevisionItem | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);

  const items = Array.isArray(project.revisionItems) ? project.revisionItems : [];
  const filteredItems = items.filter((item) => (filter === 'all' ? true : item.status === filter));

  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;

    if (!lightboxItem) {
      setLightboxUrl(null);
      return;
    }

    setLoadingImage(true);
    resolveRevisionSnipUrl(lightboxItem)
      .then((res) => {
        if (!active) {
          if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
          return;
        }
        if (res.isObjectUrl && res.url) createdObjectUrl = res.url;
        setLightboxUrl(res.url);
      })
      .finally(() => {
        if (active) setLoadingImage(false);
      });

    return () => {
      active = false;
      if (createdObjectUrl) {
        try {
          URL.revokeObjectURL(createdObjectUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [lightboxItem]);

  useEffect(() => {
    if (!lightboxItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxItem]);

  const handleToggleStatus = async (item: RevisionItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setErrorMsg(null);
    const nextStatus = item.status === 'resolved' ? 'needs_revision' : 'resolved';
    const res = await workspaceService.updateRevisionItemStatusAsync(project.id, item.id, nextStatus);
    setBusyId(null);
    if (res.error) {
      setErrorMsg(res.error.message);
      return;
    }
    onRefreshProject();
  };

  const handleDelete = async (item: RevisionItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setErrorMsg(null);
    const res = await workspaceService.deleteRevisionItemAsync(project.id, item.id);
    setBusyId(null);
    if (!res.success || res.error) {
      setErrorMsg(res.error?.message || 'Could not remove item.');
      return;
    }
    onRefreshProject();
  };

  return (
    <div className="space-y-4 studify-panel-enter">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--text-secondary)]">
          Cropped question snips and Solve Mode revisit items collected for targeted revision.
        </p>

        <div className="flex items-center gap-1.5 text-xs">
          {[
            { id: 'all' as const, label: `All (${items.length})` },
            {
              id: 'needs_revision' as const,
              label: `Needs Revision (${items.filter((i) => i.status === 'needs_revision').length})`,
            },
            {
              id: 'resolved' as const,
              label: `Resolved (${items.filter((i) => i.status === 'resolved').length})`,
            },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer ${
                filter === btn.id
                  ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30 font-semibold'
                  : 'btn-outline'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)]">
          {errorMsg}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="p-8 text-center bg-[var(--surface-main)] border border-[var(--border-divider)] shadow-[var(--shadow-card)] rounded-xl space-y-2">
          <Scissors className="w-6 h-6 text-[var(--text-muted)] mx-auto" />
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            No revision items in this view yet
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Open any question paper to snip tricky questions or mark questions as Revisit in Solve Mode OMR.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredItems.map((item) => {
            const linkedPaper = allPapers.find((p) => p.id === item.paperId);
            const hasSnipImage = Boolean(item.attachmentPath || item.localBlobKey);
            const isResolved = item.status === 'resolved';

            return (
              <div
                key={item.id}
                className={`p-4 rounded-xl border space-y-2.5 transition-colors ${
                  isResolved
                    ? 'bg-[var(--surface-elevated)] border-[var(--border-divider)] opacity-75'
                    : 'bg-[var(--surface-main)] border-[var(--border-divider)] shadow-[var(--shadow-card)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold uppercase inline-flex items-center gap-1 ${
                          item.sourceType === 'snip'
                            ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)]'
                            : 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)]'
                        }`}
                      >
                        {item.sourceType === 'snip' ? (
                          <Scissors className="w-2.5 h-2.5" />
                        ) : (
                          <Flag className="w-2.5 h-2.5" />
                        )}
                        <span>{item.sourceType === 'snip' ? 'Question Snip' : 'OMR Revisit'}</span>
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">P.{item.pageNumber}</span>
                    </div>

                    <h4 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {item.questionLabel}
                    </h4>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      {item.paperTitle}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDelete(item)}
                    disabled={busyId === item.id}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--color-red)] cursor-pointer disabled:opacity-40"
                    title="Delete revision item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {item.note && (
                  <p className="text-xs text-[var(--text-secondary)] bg-[var(--surface-elevated)] p-2.5 rounded-lg border border-[var(--border-divider)] whitespace-pre-wrap">
                    {item.note}
                  </p>
                )}

                <div className="pt-2 border-t border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(item)}
                      disabled={busyId === item.id}
                      className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                        isResolved ? 'text-[var(--color-green)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {isResolved ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reopen</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Resolved</span>
                        </>
                      )}
                    </button>

                    {hasSnipImage && (
                      <button
                        type="button"
                        onClick={() => setLightboxItem(item)}
                        className="btn-outline px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>View Snip</span>
                      </button>
                    )}
                  </div>

                  {linkedPaper && (
                    <button
                      type="button"
                      onClick={() => onSelectPaper(linkedPaper)}
                      className="btn-outline px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Open Paper</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxItem && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] animate-in fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl max-w-2xl w-full p-4 space-y-3 shadow-[var(--shadow-popover)] animate-in fade-in zoom-in-95"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-divider)] pb-2">
              <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {lightboxItem.questionLabel} — {lightboxItem.paperTitle}
              </div>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="btn-outline p-1 rounded-lg cursor-pointer"
                aria-label="Close snippet preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="min-h-[220px] flex items-center justify-center bg-[var(--surface-secondary)] rounded-xl p-2">
              {loadingImage ? (
                <div className="w-5 h-5 border-2 border-[var(--text-secondary)] border-t-transparent rounded-full animate-spin" />
              ) : lightboxUrl ? (
                <img
                  src={lightboxUrl}
                  alt={lightboxItem.questionLabel}
                  className="max-h-[70vh] w-auto rounded-lg object-contain bg-white"
                />
              ) : (
                <span className="text-xs text-[var(--text-muted)]">Snippet image unavailable.</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
