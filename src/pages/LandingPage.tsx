import React, { useState } from 'react';
import {
  Search,
  BookOpen,
  ArrowRight,
  Star,
  AlertCircle,
  RotateCcw,
  Folder,
  ClipboardList,
  Bookmark,
  FileText,
} from 'lucide-react';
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

const PLATFORM_FEATURES = [
  {
    title: 'Organize your study work',
    description: 'Keep projects, tasks, notes, and the material you save together in your Study Workspace.',
    icon: Folder,
  },
  {
    title: 'Keep useful resources close',
    description: 'Collect important papers and study material so you can return to them when you need them.',
    icon: Bookmark,
  },
  {
    title: 'Practise with real papers',
    description: 'Explore previous-year and community-shared question papers by board, class, subject, and year.',
    icon: FileText,
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onNavigateToSearch,
  onSelectPaper,
  samplePapers,
  isLoadingPapers = false,
  papersError = null,
  onRetryLoadPapers,
}) => {
  const [heroQuery, setHeroQuery] = useState('');

  const showcasePapers = [...samplePapers]
    .filter((paper) => paper.status === 'approved')
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 3);

  const handleHeroSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanQuery = heroQuery.trim();
    onNavigateToSearch(cleanQuery ? { search: cleanQuery } : undefined);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 space-y-12 sm:space-y-16">
      {/* Product-first introduction */}
      <section className="pt-8 sm:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center rounded-full border border-[var(--border-divider)] bg-[var(--surface-main)] px-3 py-1 text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
              YOUR STUDY SPACE
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl sm:text-5xl font-extrabold text-[var(--text-primary)] tracking-tight leading-[1.12]">
                Your studies, <span className="text-[var(--color-blue)]">organized in one place.</span>
              </h1>
              <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Plan your work, keep projects and notes together, save useful resources, and practise with real question papers. Studify brings the parts of your study routine into one workspace.
              </p>
            </div>

            <div className="pt-1 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Looking for a question paper?
              </div>
              <form
                onSubmit={handleHeroSearch}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 max-w-xl bg-[var(--surface-main)] border border-[var(--border-divider)] focus-within:border-[var(--input-focus)] rounded-xl p-1.5 shadow-[var(--shadow-card)] transition-colors"
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0 px-2.5">
                  <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <input
                    type="text"
                    value={heroQuery}
                    onChange={(event) => setHeroQuery(event.target.value)}
                    placeholder="Try CBSE Class 10 Science 2025"
                    aria-label="Search question papers"
                    className="w-full py-2 text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] bg-transparent focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-2.5 btn-charcoal text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  <span>Find papers</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)] mr-1">Popular searches</span>
              {QUICK_BOARDS.map((board) => (
                <button
                  key={board}
                  type="button"
                  onClick={() => onNavigateToSearch({ board })}
                  className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  {board}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onNavigateToSearch()}
                className="px-2 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:underline whitespace-nowrap cursor-pointer"
              >
                Browse library
              </button>
            </div>
          </div>

          {/* Existing product capabilities, rather than a paper-only hero */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-[var(--border-divider)] bg-[var(--surface-main)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
              <div className="space-y-1 mb-4">
                <div className="text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                  More than a question-paper library
                </div>
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  Everything has its place.
                </h2>
              </div>

              <div className="space-y-1">
                {PLATFORM_FEATURES.map((feature, index) => {
                  const FeatureIcon = feature.icon;
                  return (
                    <div
                      key={feature.title}
                      className={`flex items-start gap-3 py-3 ${index < PLATFORM_FEATURES.length - 1 ? 'border-b border-[var(--border-subtle)]' : ''}`}
                    >
                      <div className="w-9 h-9 rounded-xl bg-[var(--surface-elevated)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
                        <FeatureIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          {feature.title}
                        </h3>
                        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          {feature.description}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl bg-[var(--surface-elevated)] px-3.5 py-3 flex items-start gap-2.5">
                <ClipboardList className="w-4 h-4 text-[var(--text-secondary)] mt-0.5 shrink-0" />
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  Open <span className="font-semibold text-[var(--text-primary)]">Study Workspace</span> from the navigation menu to manage your projects, tasks, and notes.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Question papers are a core feature, not the entire product identity */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Practice with the community
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              Start with a question paper.
            </h2>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-2xl">
              Explore approved papers shared by students and find material for your next practice session.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToSearch()}
            className="btn-outline inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
          >
            <span>Explore all papers</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {isLoadingPapers && showcasePapers.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3" aria-label="Loading featured question papers">
            {[0, 1, 2].map((skeletonIndex) => (
              <div
                key={skeletonIndex}
                className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-4 space-y-3 animate-pulse shadow-[var(--shadow-card)]"
              >
                <div className="flex items-center justify-between">
                  <div className="h-3 w-28 rounded bg-[var(--surface-secondary)]" />
                  <div className="h-3 w-10 rounded bg-[var(--surface-secondary)]" />
                </div>
                <div className="h-4 w-4/5 rounded bg-[var(--surface-secondary)]" />
                <div className="h-3 w-2/3 rounded bg-[var(--surface-secondary)]" />
              </div>
            ))}
          </div>
        ) : papersError && showcasePapers.length === 0 ? (
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-7 text-center space-y-3 shadow-[var(--shadow-card)]">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-red-bg)] text-[var(--color-red)] flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Question papers are unavailable right now
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-md mx-auto">
              {papersError}
            </p>
            {onRetryLoadPapers && (
              <button
                type="button"
                onClick={onRetryLoadPapers}
                className="btn-outline inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Try again</span>
              </button>
            )}
          </div>
        ) : showcasePapers.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {showcasePapers.map((paper) => (
              <button
                key={paper.id}
                type="button"
                onClick={() => onSelectPaper(paper)}
                className="w-full text-left bg-[var(--surface-main)] hover:bg-[var(--surface-elevated)] border border-[var(--border-divider)] hover:border-[var(--border-hover)] rounded-xl p-4 transition-colors duration-150 cursor-pointer shadow-[var(--shadow-card)] focus-visible:outline-offset-2"
              >
                <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0 text-[var(--text-secondary)]">
                    <span className="font-semibold text-[var(--text-primary)] truncate">{paper.examBoard}</span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span>{paper.grade}</span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="font-mono text-[var(--text-muted)]">{paper.year}</span>
                  </div>
                  {paper.ratingCount && paper.ratingCount > 0 && paper.rating ? (
                    <span className="flex items-center gap-1 text-[var(--color-yellow)] font-mono text-[11px] shrink-0">
                      <Star className="w-3 h-3 fill-current" />
                      {Number(paper.rating).toFixed(1)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)] shrink-0">New</span>
                  )}
                </div>

                <h3 className="text-sm font-semibold text-[var(--text-primary)] leading-snug line-clamp-2">
                  {paper.title}
                </h3>

                <div className="mt-3 pt-2.5 border-t border-[var(--border-divider)] flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                    {paper.totalMarks && paper.totalMarks > 0 ? `${paper.totalMarks} Marks · ` : ''}{paper.subject}
                  </span>
                  <span className="text-[var(--text-primary)] font-semibold text-[11px] shrink-0">
                    Open paper →
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-8 sm:p-10 text-center space-y-3 shadow-[var(--shadow-card)]">
            <div className="w-10 h-10 rounded-xl bg-[var(--surface-elevated)] text-[var(--text-secondary)] flex items-center justify-center mx-auto">
              <BookOpen className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              No featured papers yet
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-sm mx-auto">
              Visit the library to browse the papers currently available across boards and examinations.
            </p>
            <button
              type="button"
              onClick={() => onNavigateToSearch()}
              className="btn-outline inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer"
            >
              Browse the library
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Keep user feedback available without making it the main homepage focus */}
      <div id="app-performance-feedback">
        <AppPerformanceFeedbackSection />
      </div>
    </div>
  );
};
