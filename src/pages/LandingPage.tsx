import React, { useState } from 'react';
import { Search, BookOpen, ArrowRight, Star, AlertCircle, RotateCcw } from 'lucide-react';
import { Paper, FilterState } from '../types';
import { AppPerformanceFeedbackSection } from '../components/AppPerformanceFeedbackSection';

interface LandingPageProps {
  onNavigateToSearch: (filters?: Partial<FilterState> & { search?: string }) => void;
  onSelectPaper: (paper: Paper) => void;
  samplePapers: Paper[];
  isLoadingPapers?: boolean;
  papersError?: string | null;
  onRetryLoadPapers?: () => void;
}

const QUICK_BOARDS = ['CBSE', 'ICSE', 'JEE Main', 'NEET UG'];

export const LandingPage: React.FC<LandingPageProps> = ({
  onNavigateToSearch,
  onSelectPaper,
  samplePapers,
  isLoadingPapers = false,
  papersError = null,
  onRetryLoadPapers,
}) => {
  const [heroQuery, setHeroQuery] = useState('');

  // Top-rated approved papers
  const showcasePapers = [...samplePapers]
    .filter((p) => p.status === 'approved')
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 3);

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = heroQuery.trim();
    onNavigateToSearch(clean ? { search: clean } : undefined);
  };

  return (
    <div className="space-y-14 sm:space-y-16 pb-16 overflow-hidden">
      {/* Hero Section */}
      <section className="relative pt-8 sm:pt-14 pb-8 px-4 sm:px-6 max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Column: Search-First Entry */}
          <div className="lg:col-span-7 space-y-5 text-center lg:text-left">
            <h1 className="text-3xl sm:text-5xl font-extrabold text-[var(--text-primary)] tracking-tight leading-[1.15]">
              Previous Year Question Papers.{' '}
              <span className="text-[var(--color-blue)]">
                Find &amp; Download Free.
              </span>
            </h1>

            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-xl mx-auto lg:mx-0">
              Browse authentic past examination papers across CBSE, ICSE, JEE, and NEET. Search by board, class, subject, or year with no paywalls.
            </p>

            {/* Immediate Inline Search Bar */}
            <form
              onSubmit={handleHeroSearch}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 max-w-xl mx-auto lg:mx-0 bg-[var(--surface-main)] border border-[var(--border-divider)] focus-within:border-[var(--input-focus)] rounded-xl p-1.5 shadow-[var(--shadow-card)] transition-colors"
            >
              <div className="flex items-center gap-2.5 flex-1 min-w-0 px-2.5">
                <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                <input
                  type="text"
                  value={heroQuery}
                  onChange={(e) => setHeroQuery(e.target.value)}
                  placeholder="Search subject, board, class, or year (e.g. CBSE Physics 2024)..."
                  aria-label="Search question papers"
                  className="w-full py-2 text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] bg-transparent focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 btn-primary text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
              >
                <span>Search Papers</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Quick Board Shortcuts */}
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 text-xs">
              <span className="text-[var(--text-muted)] mr-1">Popular:</span>
              {QUICK_BOARDS.map((board) => (
                <button
                  key={board}
                  type="button"
                  onClick={() => onNavigateToSearch({ board })}
                  className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {board}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onNavigateToSearch()}
                className="px-2.5 py-1.5 text-xs font-semibold text-[var(--color-blue)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Browse all →
              </button>
            </div>
          </div>

          {/* Right Column: Top-Rated Papers */}
          <div className="lg:col-span-5 relative">
            <div className="relative space-y-3 max-w-md mx-auto">
              {isLoadingPapers && showcasePapers.length === 0 ? (
                <div className="space-y-3" aria-label="Loading featured question papers">
                  {[0, 1, 2].map((skeletonIdx) => (
                    <div
                      key={skeletonIdx}
                      className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-4 space-y-2.5 animate-pulse shadow-[var(--shadow-card)]"
                    >
                      <div className="flex items-center justify-between">
                        <div className="h-3 w-32 rounded bg-[var(--surface-secondary)]" />
                        <div className="h-3 w-12 rounded bg-[var(--surface-secondary)]" />
                      </div>
                      <div className="h-4 w-3/4 rounded bg-[var(--surface-secondary)]" />
                      <div className="pt-2 border-t border-[var(--border-divider)] flex items-center justify-between">
                        <div className="h-3 w-28 rounded bg-[var(--surface-secondary)]" />
                        <div className="h-3 w-16 rounded bg-[var(--surface-secondary)]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : papersError && showcasePapers.length === 0 ? (
                <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-7 text-center space-y-3 shadow-[var(--shadow-card)]">
                  <div className="w-10 h-10 rounded-xl bg-[var(--accent-red-bg)] text-[var(--color-red)] flex items-center justify-center mx-auto">
                    <AlertCircle className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Could Not Load Question Papers
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-xs mx-auto">
                    {papersError}
                  </p>
                  {onRetryLoadPapers && (
                    <button
                      type="button"
                      onClick={onRetryLoadPapers}
                      className="btn-outline inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              ) : showcasePapers.length > 0 ? (
                showcasePapers.map((paper) => (
                  <div
                    key={paper.id}
                    onClick={() => onSelectPaper(paper)}
                    className="bg-[var(--surface-main)] hover:bg-[var(--surface-elevated)] border border-[var(--border-divider)] hover:border-[var(--border-hover)] rounded-xl p-4 transition-colors duration-150 cursor-pointer shadow-[var(--shadow-card)]"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
                      <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <span className="font-semibold text-[var(--color-blue)]">{paper.examBoard}</span>
                        <span className="text-[var(--text-muted)] opacity-60">·</span>
                        <span>{paper.grade}</span>
                        <span className="text-[var(--text-muted)] opacity-60">·</span>
                        <span className="font-mono text-[var(--text-muted)]">{paper.year}</span>
                      </div>
                      {paper.ratingCount && paper.ratingCount > 0 && paper.rating ? (
                        <div className="flex items-center gap-1 text-[var(--color-yellow)] font-mono text-[11px]">
                          <Star className="w-3 h-3 fill-current" />
                          <span>{Number(paper.rating).toFixed(1)}</span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">New</span>
                      )}
                    </div>

                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectPaper(paper);
                        }}
                        className="w-full text-left line-clamp-1 cursor-pointer"
                      >
                        {paper.title}
                      </button>
                    </h3>

                    <div className="mt-2.5 pt-2 border-t border-[var(--border-divider)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {paper.totalMarks && paper.totalMarks > 0 ? `${paper.totalMarks} Marks · ` : ''}{paper.subject}
                      </span>
                      <span className="text-[var(--color-blue)] font-medium text-[11px]">
                        Open →
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-7 text-center space-y-3 shadow-[var(--shadow-card)]">
                  <div className="w-10 h-10 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center mx-auto">
                    <BookOpen className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    No Question Papers Published Yet
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-xs mx-auto">
                    Browse the library to search available question papers across CBSE and competitive examinations.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigateToSearch()}
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--color-blue)] hover:underline font-semibold pt-1 cursor-pointer"
                  >
                    <span>Explore Question Papers</span>
                    <span>→</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* App Performance & User Experience Rating */}
      <div id="app-performance-feedback">
        <AppPerformanceFeedbackSection />
      </div>
    </div>
  );
};
