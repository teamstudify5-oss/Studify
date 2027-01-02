import React, { useState, useMemo, useEffect } from 'react';
import { Search, RotateCcw, FileText, AlertCircle, X, SlidersHorizontal } from 'lucide-react';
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

  // Active papers are immediately visible to anyone.
  const visiblePapers = useMemo(
    () => papers.filter((paper) => paper.status === 'active' || paper.status === 'approved'),
    [papers]
  );

  const initialSearchText = useMemo(() => {
    const direct = initialFilters?.search || initialFilters?.searchQuery;
    if (direct) return direct;
    return [initialFilters?.board, initialFilters?.subject, initialFilters?.grade, initialFilters?.year]
      .filter((value) => value && value !== 'all')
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
      .split(/\\s+/)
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
  const resultStart = filteredPapers.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const resultEnd = Math.min(currentPage * PAGE_SIZE, filteredPapers.length);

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
            ? ` Failed files: ${res.failedPaths.map((file) => file.path).join(', ')}`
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
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-9 space-y-6 sm:space-y-7">
      {/* Page introduction */}
      <section className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
          Practice library
        </div>
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight">
              Find a question paper
            </h1>
            <p className="text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
              Browse papers shared by the community. Search by subject, board, class, year, or chapter.
            </p>
          </div>
          <div className="text-xs text-[var(--text-muted)] shrink-0">
            {visiblePapers.length} {visiblePapers.length === 1 ? 'paper' : 'papers'} available
          </div>
        </div>
      </section>

      {/* Search and sort controls */}
      <section className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-3 sm:p-4 shadow-[var(--shadow-card)] space-y-3">
        <form
          role="search"
          onSubmit={(event) => event.preventDefault()}
          className="relative flex items-center bg-[var(--input-bg)] border border-[var(--input-border)] focus-within:border-[var(--input-focus)] rounded-xl transition-colors"
        >
          <Search className="w-4 h-4 text-[var(--text-muted)] ml-3.5 shrink-0" />
          <input
            aria-label="Search question papers"
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search subject, board, class, year, or chapter"
            className="w-full min-w-0 px-3 py-3 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] bg-transparent focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mr-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] min-w-0">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <span className="font-medium text-[var(--text-primary)]">Sort papers</span>
            <span className="text-[var(--text-muted)] hidden sm:inline">·</span>
            <span className="text-[var(--text-muted)] hidden sm:inline">Choose how results are ordered</span>
          </div>
          <select
            aria-label="Sort papers by"
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
            className="w-full sm:w-auto bg-[var(--surface-elevated)] border border-[var(--border-divider)] rounded-lg px-3 py-2 text-xs text-[var(--text-primary)] font-medium focus:outline-none focus:border-[var(--border-hover)] cursor-pointer"
          >
            <option value="latest">Recently added</option>
            <option value="popular">Most downloaded</option>
            <option value="rating">Top rated</option>
            <option value="yearDesc">Year: newest first</option>
            <option value="yearAsc">Year: oldest first</option>
          </select>
        </div>
      </section>

      {/* Results summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 px-0.5">
        <div className="text-sm font-semibold text-[var(--text-primary)]" aria-live="polite">
          {filteredPapers.length === 0
            ? 'No matching papers'
            : `Showing ${resultStart}–${resultEnd} of ${filteredPapers.length} ${filteredPapers.length === 1 ? 'paper' : 'papers'}`}
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear search and sorting
          </button>
        )}
      </div>

      {/* Paper results */}
      {isLoadingPapers && visiblePapers.length === 0 ? (
        <div
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4"
          aria-label="Loading question papers"
          aria-busy="true"
        >
          {[0, 1, 2, 3, 4, 5].map((skeletonIndex) => (
            <div
              key={skeletonIndex}
              className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-5 space-y-3 animate-pulse"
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
        <section className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 sm:p-12 text-center space-y-3 shadow-[var(--shadow-card)]">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-red-bg)] flex items-center justify-center mx-auto text-[var(--color-red)]">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">The library couldn't load</h2>
          <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
            {papersError}
          </p>
          {onRetryLoadPapers && (
            <button
              type="button"
              onClick={onRetryLoadPapers}
              className="btn-outline px-4 py-2 font-semibold text-xs rounded-lg cursor-pointer inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Try again</span>
            </button>
          )}
        </section>
      ) : filteredPapers.length > 0 ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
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
                  onAddToProject={(selected) => setSelectedPaperForProject(selected)}
                  onCompare={(selected) => setComparePaper(selected)}
                  onEdit={(selected) => setEditingPaper(selected)}
                  onDelete={(selected) => {
                    setDeleteError(null);
                    setConfirmDeletePaper(selected);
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
              className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-[var(--border-divider)]"
            >
              <span className="text-xs text-[var(--text-muted)]">
                Page {currentPage} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => goToPage(currentPage - 1)}
                  className="btn-outline min-h-10 px-4 rounded-xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={currentPage === totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  className="btn-outline min-h-10 px-4 rounded-xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </nav>
          )}
        </>
      ) : (
        <section className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 sm:p-12 text-center space-y-3 shadow-[var(--shadow-card)]">
          <div className="w-10 h-10 rounded-xl bg-[var(--surface-elevated)] flex items-center justify-center mx-auto text-[var(--text-muted)]">
            <FileText className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {hasActiveFilters ? 'No papers match your search' : 'No papers available yet'}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
            {hasActiveFilters
              ? 'Try a different subject, board, class, year, or chapter.'
              : 'There are no published papers to show right now. Check back later.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-charcoal px-4 py-2 font-semibold text-xs rounded-lg cursor-pointer"
            >
              Clear search
            </button>
          )}
        </section>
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
          onDownloadPaper={(paper) => onDownloadPaper(paper)}
        />
      )}
    </main>
  );
};
