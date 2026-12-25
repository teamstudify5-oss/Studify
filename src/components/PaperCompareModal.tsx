import React, { useMemo, useState } from 'react';
import { Columns, X } from 'lucide-react';
import { Paper } from '../types';
import { PaperViewer } from './PaperViewer';

interface PaperCompareModalProps {
  isOpen: boolean;
  initialLeftPaper: Paper;
  allPapers: Paper[];
  onClose: () => void;
  onDownloadPaper: (paper: Paper) => void;
}

export const PaperCompareModal: React.FC<PaperCompareModalProps> = ({
  isOpen,
  initialLeftPaper,
  allPapers,
  onClose,
  onDownloadPaper,
}) => {
  const candidatePapers = useMemo(
    () =>
      allPapers.filter(
        (p) => (p.status === 'active' || p.status === 'approved') && p.id !== initialLeftPaper.id
      ),
    [allPapers, initialLeftPaper.id]
  );

  const defaultRight = useMemo(() => {
    return (
      candidatePapers.find(
        (p) => p.subject.toLowerCase() === initialLeftPaper.subject.toLowerCase()
      ) ||
      candidatePapers[0] ||
      initialLeftPaper
    );
  }, [candidatePapers, initialLeftPaper]);

  const [rightPaperId, setRightPaperId] = useState<string>(defaultRight.id);
  const [mobilePane, setMobilePane] = useState<'a' | 'b'>('a');

  if (!isOpen) return null;

  const rightPaper = allPapers.find((p) => p.id === rightPaperId) || defaultRight;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="paper-compare-title"
      className="fixed inset-0 z-50 flex flex-col bg-[var(--bg-app)]"
    >
      {/* Top Header */}
      <div className="border-b border-[var(--border-divider)] bg-[var(--surface-main)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Columns className="w-4 h-4 text-[var(--color-blue)] shrink-0" />
          <h2 id="paper-compare-title" className="text-sm font-bold text-[var(--text-primary)] truncate">
            Compare Question Papers
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-[11px] text-[var(--text-secondary)] hidden sm:inline">
            Compare with:
          </label>
          <select
            value={rightPaper.id}
            onChange={(e) => setRightPaperId(e.target.value)}
            className="max-w-[210px] sm:max-w-xs px-2.5 py-1.5 text-xs bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)]"
          >
            {candidatePapers.length === 0 ? (
              <option value={initialLeftPaper.id}>{initialLeftPaper.title}</option>
            ) : (
              candidatePapers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.subject} ({p.year}) — {p.title}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={onClose}
            className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Metadata Diff Strip */}
      <div className="border-b border-[var(--border-divider)] bg-[var(--surface-elevated)] px-4 py-2 grid grid-cols-1 lg:grid-cols-2 gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--color-blue)]">Paper A:</span>
          <span className="font-semibold text-[var(--text-primary)] truncate">{initialLeftPaper.title}</span>
          <span>· {initialLeftPaper.examBoard}</span>
          <span>· {initialLeftPaper.year}</span>
          {initialLeftPaper.totalMarks ? <span>· {initialLeftPaper.totalMarks}M</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--color-teal)]">Paper B:</span>
          <span className="font-semibold text-[var(--text-primary)] truncate">{rightPaper.title}</span>
          <span>· {rightPaper.examBoard}</span>
          <span>· {rightPaper.year}</span>
          {rightPaper.totalMarks ? <span>· {rightPaper.totalMarks}M</span> : null}
        </div>
      </div>

      {/* Mobile Switcher */}
      <div className="lg:hidden border-b border-[var(--border-divider)] bg-[var(--surface-main)] px-4 py-2 flex gap-2">
        <button
          type="button"
          onClick={() => setMobilePane('a')}
          className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
            mobilePane === 'a' ? 'btn-primary' : 'btn-outline'
          }`}
        >
          Paper A ({initialLeftPaper.year})
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('b')}
          className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
            mobilePane === 'b' ? 'btn-primary' : 'btn-outline'
          }`}
        >
          Paper B ({rightPaper.year})
        </button>
      </div>

      {/* Comparison Split Canvas */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={mobilePane === 'a' ? 'block' : 'hidden lg:block'}>
          <PaperViewer
            paper={initialLeftPaper}
            onDownload={() => onDownloadPaper(initialLeftPaper)}
            compact
          />
        </div>
        <div className={mobilePane === 'b' ? 'block' : 'hidden lg:block'}>
          <PaperViewer
            paper={rightPaper}
            onDownload={() => onDownloadPaper(rightPaper)}
            compact
          />
        </div>
      </div>
    </div>
  );
};
