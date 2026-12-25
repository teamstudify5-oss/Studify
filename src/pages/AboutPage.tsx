import React from 'react';
import { ArrowRight } from 'lucide-react';

interface AboutPageProps {
  onExploreMaterials: () => void;
  onNavigateToHome: () => void;
}

export const AboutPage: React.FC<AboutPageProps> = ({
  onExploreMaterials,
  onNavigateToHome,
}) => {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-10 text-[var(--text-primary)]">
      {/* Header */}
      <header className="space-y-4 border-b border-[var(--border-divider)] pb-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-blue)]">
          About Studify
        </p>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
          Finding real question papers should be straightforward.
        </h1>
        <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
          Studify is an open student archive built to organize authentic previous year examination papers across CBSE, ICSE, JEE, NEET, and university boards without paywalls or cluttered link farms.
        </p>
      </header>

      {/* Three Clear Editorial Principles */}
      <div className="space-y-6">
        <section className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">
            Authentic Student-Contributed Papers
          </h2>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
            Every PDF and photograph set in the repository is uploaded with clear exam board, class, subject, and year metadata so you can verify what you are practicing before downloading.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">
            Personal Study Workspace Included
          </h2>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
            Group relevant past papers into subject projects, track chapter revision tasks, and keep handwritten note scans or formulas alongside your papers.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">
            Open and Free for Everyone
          </h2>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
            Browse and preview papers without forced sign-ups. Create a free account when you want to bookmark papers across devices, upload resources, or leave helpful reviews for other students.
          </p>
        </section>
      </div>

      {/* Actions */}
      <div className="pt-4 border-t border-[var(--border-divider)] flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onExploreMaterials}
          className="px-5 py-2.5 btn-primary text-xs sm:text-sm font-semibold rounded-xl flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <span>Explore study materials</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onNavigateToHome}
          className="px-4 py-2.5 btn-outline text-xs sm:text-sm font-medium rounded-xl cursor-pointer whitespace-nowrap"
        >
          Back to Home
        </button>
      </div>
    </div>
  );
};
