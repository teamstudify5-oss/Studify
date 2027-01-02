import React, { useState, useEffect, useRef } from 'react';
import { Download, Bookmark, Star, FolderPlus, MoreVertical, Edit2, Trash2, Columns } from 'lucide-react';
import { Paper } from '../types';

interface PaperCardProps {
  paper: Paper;
  onSelect: (paper: Paper) => void;
  onDownload?: (paper: Paper, e: React.MouseEvent) => void;
  onBookmark?: (paper: Paper, e: React.MouseEvent) => void;
  onAddToProject?: (paper: Paper, e: React.MouseEvent) => void;
  onCompare?: (paper: Paper, e: React.MouseEvent) => void;
  onEdit?: (paper: Paper, e: React.MouseEvent) => void;
  onDelete?: (paper: Paper, e: React.MouseEvent) => void;
  canManage?: boolean;
  isBookmarked?: boolean;
  isDownloading?: boolean;
}

export const PaperCard: React.FC<PaperCardProps> = ({
  paper,
  onSelect,
  onDownload,
  onBookmark,
  onAddToProject,
  onCompare,
  onEdit,
  onDelete,
  canManage = false,
  isBookmarked = false,
  isDownloading = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const showManageMenu = canManage && Boolean(onEdit || onDelete);
  const pageCount = paper.pageCount || paper.imageUrls?.length || 1;

  return (
    <div
      onClick={() => onSelect(paper)}
      className="group relative bg-[var(--surface-main)] hover:bg-[var(--surface-elevated)] border border-[var(--border-divider)] hover:border-[var(--border-hover)] rounded-xl p-4 sm:p-5 cursor-pointer transition-colors duration-150 flex flex-col justify-between shadow-[var(--shadow-card)]"
    >
      <div className="space-y-2 relative z-10">
        {/* Header Metadata & Bookmark */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--color-blue)]">{paper.examBoard}</span>
            <span aria-hidden="true" className="text-[var(--text-muted)] opacity-60">·</span>
            <span>{paper.grade}</span>
            <span aria-hidden="true" className="text-[var(--text-muted)] opacity-60">·</span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">{paper.year}</span>
            {paper.eventName && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)] opacity-60">·</span>
                <span className="text-[var(--text-secondary)]">{paper.eventName}</span>
              </>
            )}
            <span aria-hidden="true" className="text-[var(--text-muted)] opacity-60">·</span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {paper.isImageBased ? `${pageCount} ${pageCount === 1 ? 'Page' : 'Pages'}` : 'PDF'}
            </span>
          </div>

          {onBookmark && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onBookmark(paper, e);
              }}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                isBookmarked
                  ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]'
              }`}
              title={isBookmarked ? 'Remove bookmark' : 'Bookmark paper'}
              aria-label="Bookmark"
            >
              <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>

        {/* Title */}
        <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] group-hover:text-[var(--color-blue)] transition-colors leading-snug">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onSelect(paper);
            }}
            className="w-full text-left line-clamp-2 cursor-pointer"
          >
            {paper.title}
          </button>
        </h3>

        {/* Chapter & Uploader Attribution */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
          {paper.chapter && (
            <>
              <span className="font-medium text-[var(--text-primary)]">
                {paper.chapter}
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)] opacity-60">·</span>
            </>
          )}
          <span>
            Uploaded by{' '}
            <strong className="font-medium text-[var(--text-primary)]">
              {paper.uploaderDisplayName || paper.submittedBy?.name || 'Community'}
            </strong>
          </span>
        </div>

        {/* Subject & Description */}
        <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
          {paper.description || `${paper.subject} previous year question paper.`}
        </p>
      </div>

      {/* Footer Info & Action Buttons */}
      <div className="pt-3.5 mt-3.5 border-t border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-2 relative z-10">
        {/* Rating & marks */}
        <div className="flex items-center gap-2 text-xs">
          {paper.ratingCount && paper.ratingCount > 0 && paper.rating ? (
            <div className="flex items-center gap-1 text-[var(--color-yellow)] font-medium font-mono text-[11px]">
              <Star className="w-3.5 h-3.5 fill-[var(--solid-yellow)] text-[var(--solid-yellow)]" />
              <span>{Number(paper.rating).toFixed(1)}</span>
              <span className="text-[var(--text-muted)] text-[10px]">({paper.ratingCount})</span>
            </div>
          ) : (
            <div className="flex items-center gap-1 text-[var(--text-muted)] text-[11px]">
              <Star className="w-3 h-3 opacity-60" />
              <span>Not rated yet</span>
            </div>
          )}

          {paper.totalMarks && paper.totalMarks > 0 && (
            <>
              <span aria-hidden="true" className="text-[var(--text-muted)] opacity-50">·</span>
              <span className="text-xs text-[var(--text-muted)] font-mono">
                {paper.totalMarks}M
              </span>
            </>
          )}
        </div>

        {/* Compact Action Buttons */}
        <div className="flex items-center gap-1.5 shrink-0">
          {showManageMenu && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenuOpen((prev) => !prev);
                }}
                className="btn-outline min-h-[34px] min-w-[34px] p-1.5 rounded-lg cursor-pointer flex items-center justify-center"
                title="Manage submission"
                aria-label={`Manage ${paper.title}`}
                aria-expanded={menuOpen}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {menuOpen && (
                <div
                  className="absolute right-0 bottom-full mb-1.5 w-36 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-1 shadow-[var(--shadow-popover)] z-30 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuOpen(false);
                        onEdit(paper, e);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] flex items-center gap-2 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>Edit</span>
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuOpen(false);
                        onDelete(paper, e);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-[var(--color-red)] hover:bg-[var(--accent-red-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {onCompare && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCompare(paper, e);
              }}
              className="btn-outline min-h-[34px] min-w-[34px] p-1.5 rounded-lg cursor-pointer flex items-center justify-center shrink-0"
              title="Compare with another paper"
              aria-label="Compare paper"
            >
              <Columns className="w-3.5 h-3.5" />
            </button>
          )}

          {onAddToProject && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onAddToProject(paper, e);
              }}
              className="btn-outline min-h-[34px] min-w-[34px] p-1.5 rounded-lg cursor-pointer flex items-center justify-center shrink-0"
              title="Add to Study Project"
              aria-label="Add to Study Project"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          )}

          {onDownload && (
            <button
              type="button"
              disabled={isDownloading}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDownload(paper, e);
              }}
              className="btn-primary min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              title={
                paper.isImageBased
                  ? (paper.imagePaths?.length || paper.imageUrls?.length || 1) > 1
                    ? 'Download Photos (.zip)'
                    : 'Download Photo'
                  : 'Download PDF'
              }
              aria-label="Download paper"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isDownloading ? 'Saving...' : 'Download'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
