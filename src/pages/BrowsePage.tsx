import React, { useState, useMemo, useEffect } from 'react';
import { Search, RotateCcw, FileText, AlertCircle } from 'lucide-react';
import { Paper, FilterState } from '../types';
import { PaperCard } from '../components/PaperCard';
import { AddToProjectModal } from '../components/workspace/AddToProjectModal';
import { EditCommunityPyqModal } from '../components/EditCommunityPyqModal';
import { PaperCompareModal } from '../components/PaperCompareModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useAuth } from '../context/AuthContext';
import { communityPyqService } from '../services/communityPyqService';
import { storageService } from '../services/storage';
import { requestWorkspaceNavigation } from '../utils/navigation';

interface BrowsePageProps {
  papers: Paper[];
  initialFilters?: Partial<FilterState> & { search?: string };
  onSelectPaper: (paper: Paper) => void;
  onDownloadPaper: (paper: Paper, e?: React.MouseEvent) => void;
  onBookmarkPaper: (paper: Paper, e: React.MouseEvent) => void;
  onAddedToProject?: (projectName: string, projectId: string, paperTitle: string) => void;
  onPaperUpdated?: (updated: Paper) => void;
  onPaperDeleted?: (id: string) => void;
  savedPaperIds: string[];
  downloadingPaperIds?: Set<string>;
  isLoadingPapers?: boolean;
  papersError?: string | null;
  onRetryLoadPapers?: () => void;
}

export const BrowsePage: React.FC<BrowsePageProps> = ({
  papers,
  initialFilters,
  onSelectPaper,
  onDownloadPaper,
  onBookmarkPaper,
  onAddedToProject,
  onPaperUpdated,
  onPaperDeleted,
  savedPaperIds,
  downloadingPaperIds,
  isLoadingPapers = false,
  papersError = null,
  onRetryLoadPapers,
}) => {
  const { currentUser } = useAuth();

  // Active papers are immediately visible to anyone
  const visiblePapers = useMemo(
    () => papers.filter((p) => p.status === 'active' || p.status === 'approved'),
    [papers]
  );

  const initialSearchText = useMemo(() => {
    const direct = initialFilters?.search || initialFilters?.searchQuery;
    if (direct) return direct;
    return [initialFilters?.board, initialFilters?.subject, initialFilters?.grade, initialFilters?.year]
      .filter((val) => val && val !== 'all')
      .join(' ');
  }, [initialFilters]);

  const [searchQuery, setSearchQuery] = useState(initialSearchText);
  const [sortBy, setSortBy] = useState<'latest' | 'popular' | 'rating' | 'yearDesc' | 'yearAsc'>('latest');

  useEffect(() => {
    setSearchQuery(initialSearchText);
  }, [initialSearchText]);
  const [selectedPaperForProject, setSelectedPaperForProject] = useState<Paper | null>(null);
  const [comparePaper, setComparePaper] = useState<Paper | null>(null);
  const [editingPaper, setEditingPaper] = useState<Paper | null>(null);
  const [confirmDeletePaper, setConfirmDeletePaper] = useState<Paper | null>(null);
  const [deletingPaperId, setDeletingPaperId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filteredPapers = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return visiblePapers
      .filter((paper) => {
        if (tokens.length === 0) return true;
        const searchableText = [
          paper.title,
          paper.subject,
          paper.examBoard,
          paper.grade,
          paper.year.toString(),
          paper.chapter || '',
          paper.uploaderDisplayName || paper.submittedBy?.name || '',
          ...(paper.tags || []),
        ]
          .join(' ')
          .toLowerCase();

        return tokens.every((token) => searchableText.includes(token));
      })
      .sort((a, b) => {
        if (sortBy === 'latest') {
          return new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime();
        }
        if (sortBy === 'popular') {
          return b.downloadsCount - a.downloadsCount;
        }
        if (sortBy === 'rating') {
          return (b.rating || 0) - (a.rating || 0);
        }
        if (sortBy === 'yearDesc') {
          return b.year - a.year;
        }
        if (sortBy === 'yearAsc') {
          return a.year - b.year;
        }
        return 0;
      });
  }, [visiblePapers, searchQuery, sortBy]);

  const PAGE_SIZE = 10;
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredPapers.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedPapers = filteredPapers.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );

  const goToPage = (nextPage: number) => {
    setPage(Math.max(1, Math.min(nextPage, totalPages)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const hasActiveFilters = searchQuery.trim() !== '';

  const resetFilters = () => {
    setSearchQuery('');
    setSortBy('latest');
  };

  const handleConfirmDelete = async (paper: Paper) => {
    if (deletingPaperId) return;

    setDeletingPaperId(paper.id);
    setDeleteError(null);
    try {
      const res = await communityPyqService.deleteCommunityPyq(paper.id, paper.filePath || paper.fileUrl);
      if (!res.success || res.error) {
        const failedDetail =
          res.failedPaths && res.failedPaths.length > 0
            ? ` Failed files: ${res.failedPaths.map((f) => f.path).join(', ')}`
            : '';
        setDeleteError((res.error?.message || 'Could not delete paper. Please try again.') + failedDetail);
        return;
      }

      setConfirmDeletePaper(null);
      onPaperDeleted?.(paper.id);
    } catch (err: any) {
      setDeleteError(err?.message || 'Could not delete paper. Please try again.');
    } finally {
      setDeletingPaperId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-5 shadow-[var(--shadow-card)] space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
          Community PYQ Library
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Search, preview, and download authentic past examination papers. Completely free.
        </p>
      </div>

      {/* Modern Search Bar */}
      <form
        onSubmit={(e) => e.preventDefault()}
        className="relative flex items-center bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-1.5 shadow-[var(--shadow-card)] focus-within:border-[var(--input-focus)] transition-all"
      >
        <Search className="w-4 h-4 text-[var(--text-muted)] ml-3 shrink-0" />
        <input
          aria-label="Search question papers"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by subject, examination board, class, year, or chapter..."
          className="w-full px-3 py-2 text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] bg-transparent focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="btn-outline text-xs font-medium px-2.5 py-1 mr-2 cursor-pointer rounded-lg"
          >
            Clear
          </button>
        )}
      </form>

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
        <span>
          Showing <strong className="font-semibold text-[var(--text-primary)] font-mono tabular-nums">{filteredPapers.length}</strong> {filteredPapers.length === 1 ? 'paper' : 'papers'}
        </span>
        <div className="flex items-center gap-1.5">
          <span>Sort by:</span>
          <select
            aria-label="Sort papers by"
            value={sortBy}
            onChange={(e: any) => setSortBy(e.target.value)}
            className="bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg px-2 py-1 text-xs text-[var(--text-primary)] font-medium focus:outline-none focus:border-[var(--border-hover)]"
          >
            <option value="latest">Recently Added</option>
            <option value="popular">Most Downloaded</option>
            <option value="rating">Top Rated</option>
            <option value="yearDesc">Year: Newest First</option>
            <option value="yearAsc">Year: Oldest First</option>
          </select>
        </div>
      </div>

      {/* Paper Grid */}
      {isLoadingPapers && visiblePapers.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5" aria-label="Loading question papers">
          {[0, 1, 2, 3, 4, 5].map((skeletonIdx) => (
            <div
              key={skeletonIdx}
              className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-5 space-y-3 animate-pulse shadow-[var(--shadow-card)]"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-32 rounded bg-[var(--surface-secondary)]" />
                <div className="h-5 w-6 rounded bg-[var(--surface-secondary)]" />
              </div>
              <div className="h-4 w-5/6 rounded bg-[var(--surface-secondary)]" />
              <div className="h-3 w-2/3 rounded bg-[var(--surface-secondary)]" />
              <div className="pt-3 mt-3 border-t border-[var(--border-divider)] flex items-center justify-between">
                <div className="h-3 w-20 rounded bg-[var(--surface-secondary)]" />
                <div className="h-7 w-28 rounded-lg bg-[var(--surface-secondary)]" />
              </div>
            </div>
          ))}
        </div>
      ) : papersError && visiblePapers.length === 0 ? (
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-12 text-center space-y-3 shadow-[var(--shadow-card)]">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-red-bg)] flex items-center justify-center mx-auto text-[var(--color-red)]">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Could not load Community PYQs</h3>
          <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
            {papersError}
          </p>
          {onRetryLoadPapers && (
            <button
              type="button"
              onClick={onRetryLoadPapers}
              className="btn-outline px-4 py-1.5 font-semibold text-xs rounded-lg shadow-xs cursor-pointer inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      ) : filteredPapers.length > 0 ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {pagedPapers.map((paper) => {
            const isUploader = Boolean(currentUser?.id && paper.submittedBy?.id === currentUser.id);
            return (
              <PaperCard
                key={paper.id}
                paper={paper}
                canManage={isUploader}
                onSelect={onSelectPaper}
                onDownload={onDownloadPaper}
                onBookmark={onBookmarkPaper}
                onAddToProject={(p) => setSelectedPaperForProject(p)}
                onCompare={(p) => setComparePaper(p)}
                onEdit={(p) => setEditingPaper(p)}
                onDelete={(p) => {
                  setDeleteError(null);
                  setConfirmDeletePaper(p);
                }}
                isBookmarked={savedPaperIds.includes(paper.id)}
                isDownloading={Boolean(downloadingPaperIds?.has(paper.id))}
              />
            );
            })}
          </div>
          {totalPages > 1 && (
            <nav
              aria-label="Question paper pages"
              className="flex items-center justify-center gap-3 pt-2 text-xs text-[var(--text-secondary)]"
            >
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => goToPage(currentPage - 1)}
                className="btn-outline h-10 px-4 rounded-xl font-semibold disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <span aria-live="polite">Page {currentPage} of {totalPages}</span>
              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => goToPage(currentPage + 1)}
                className="btn-outline h-10 px-4 rounded-xl font-semibold disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </nav>
          )}
        </>
      ) : (
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-12 text-center space-y-3 shadow-[var(--shadow-card)]">
          <div className="w-10 h-10 rounded-xl bg-[var(--surface-elevated)] flex items-center justify-center mx-auto text-[var(--text-muted)]">
            <FileText className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">No question papers found</h3>
          <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
            Try adjusting your search query to discover available question papers.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-outline px-4 py-1.5 font-semibold text-xs rounded-lg shadow-xs cursor-pointer"
            >
              Clear search
            </button>
          )}
        </div>
      )}

      {/* Add To Project Modal */}
      {selectedPaperForProject && (
        <AddToProjectModal
          isOpen={true}
          onClose={() => setSelectedPaperForProject(null)}
          paper={selectedPaperForProject}
          onSuccess={(projectName, projectId) => {
            const addedTitle = selectedPaperForProject.title;
            setSelectedPaperForProject(null);
            if (onAddedToProject) {
              onAddedToProject(projectName, projectId, addedTitle);
            } else {
              requestWorkspaceNavigation({
                projectId,
                tab: 'papers',
                toastMessage: `Added "${addedTitle}" to ${projectName}`,
              });
            }
          }}
        />
      )}

      {/* Uploader Edit Modal */}
      {editingPaper && (
        <EditCommunityPyqModal
          isOpen={true}
          paper={editingPaper}
          onClose={() => setEditingPaper(null)}
          onUpdated={(updated) => {
            setEditingPaper(null);
            storageService.savePaper(updated);
            onPaperUpdated?.(updated);
          }}
        />
      )}

      {/* Uploader Permanent Delete Confirmation */}
      {confirmDeletePaper && (
        <ConfirmDialog
          isOpen={true}
          title="Delete Submission Permanently"
          description={`Are you sure you want to permanently delete "${confirmDeletePaper.title}" and remove its stored files? This action cannot be undone.`}
          confirmLabel="Delete Permanently"
          isBusy={Boolean(deletingPaperId)}
          errorMessage={deleteError}
          onConfirm={() => handleConfirmDelete(confirmDeletePaper)}
          onCancel={() => {
            if (!deletingPaperId) {
              setConfirmDeletePaper(null);
              setDeleteError(null);
            }
          }}
        />
      )}
      {/* Paper Compare Modal */}
      {comparePaper && (
        <PaperCompareModal
          key={comparePaper.id}
          isOpen={true}
          initialLeftPaper={comparePaper}
          allPapers={visiblePapers}
          onClose={() => setComparePaper(null)}
          onDownloadPaper={(p) => onDownloadPaper(p)}
        />
      )}
    </div>
  );
};
