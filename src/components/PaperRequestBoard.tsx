import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  ThumbsUp,
  UploadCloud,
  Flag,
  RefreshCw,
  CheckCircle2,
  X,
  Trash2,
  Eye,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { EXAM_BOARDS, GRADE_LEVELS } from '../data/samplePapers';
import { paperRequestService } from '../services/paperRequestService';
import {
  FulfillRequestTarget,
  MyPaperRequest,
  PaperRequestStatus,
  PublicPaperRequest,
} from '../types/requests';
import { ConfirmDialog } from './ConfirmDialog';

interface PaperRequestBoardProps {
  onRequireLogin: () => void;
  onFulfillRequest: (target: FulfillRequestTarget) => void;
  onSelectFulfilledPaper?: (paperId: string) => void;
}

function formatRequestStatus(status: PaperRequestStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'fulfilled':
      return { label: 'Fulfilled', colorClass: 'text-[var(--color-green)]' };
    case 'fulfillment_pending':
      return { label: 'Verification Pending', colorClass: 'text-[var(--color-orange)]' };
    case 'cancelled':
      return { label: 'Cancelled', colorClass: 'text-[var(--text-muted)]' };
    default:
      return { label: 'Open Request', colorClass: 'text-[var(--color-blue)]' };
  }
}

export const PaperRequestBoard: React.FC<PaperRequestBoardProps> = ({
  onRequireLogin,
  onFulfillRequest,
  onSelectFulfilledPaper,
}) => {
  const { isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState<'community' | 'mine'>('community');

  // Public community board filters
  const [boardFilter, setBoardFilter] = useState<string>('');
  const [gradeFilter, setGradeFilter] = useState<string>('');
  const [subjectFilter, setSubjectFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<PaperRequestStatus | ''>('');

  const [publicRequests, setPublicRequests] = useState<PublicPaperRequest[]>([]);
  const [myRequests, setMyRequests] = useState<MyPaperRequest[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [upvotingIds, setUpvotingIds] = useState<Set<string>>(new Set());
  const [highlightedDuplicateId, setHighlightedDuplicateId] = useState<string | null>(null);

  // Create request modal state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [examBoard, setExamBoard] = useState<string>('CBSE');
  const [grade, setGrade] = useState<string>('Class 12');
  const [subject, setSubject] = useState<string>('');
  const [year, setYear] = useState<string>(String(new Date().getFullYear()));
  const [examType, setExamType] = useState<string>('');
  const [sessionOrShift, setSessionOrShift] = useState<string>('');
  const [setCode, setSetCode] = useState<string>('');
  const [examNotes, setExamNotes] = useState<string>('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Report spam modal state
  const [spamTarget, setSpamTarget] = useState<PublicPaperRequest | null>(null);
  const [spamReason, setSpamReason] = useState<string>('spam_or_fake');
  const [spamDetails, setSpamDetails] = useState<string>('');
  const [isReportingSpam, setIsReportingSpam] = useState(false);
  const [spamError, setSpamError] = useState<string | null>(null);

  // Cancel my request confirmation
  const [cancelTarget, setCancelTarget] = useState<MyPaperRequest | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const showToast = (msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => setActionToast(null), 3500);
  };

  const loadPublic = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    const res = await paperRequestService.listPublicRequests({
      board: boardFilter || null,
      grade: gradeFilter || null,
      subject: subjectFilter || null,
      status: statusFilter || null,
      limit: 50,
      offset: 0,
    });
    setIsLoading(false);
    if (res.error) {
      setLoadError(res.error.message);
      return;
    }
    setPublicRequests(res.requests);
  }, [boardFilter, gradeFilter, subjectFilter, statusFilter]);

  const loadMine = useCallback(async () => {
    if (!isAuthenticated) {
      setMyRequests([]);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    const res = await paperRequestService.listMyRequests();
    setIsLoading(false);
    if (res.error) {
      setLoadError(res.error.message);
      return;
    }
    setMyRequests(res.requests);
  }, [isAuthenticated]);

  useEffect(() => {
    if (activeTab === 'community') {
      void loadPublic();
    } else {
      void loadMine();
    }
  }, [activeTab, loadPublic, loadMine]);

  useEffect(() => {
    if (!isCreateOpen && !spamTarget) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (spamTarget && !isReportingSpam) {
        setSpamTarget(null);
      } else if (isCreateOpen && !isCreating) {
        setIsCreateOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCreateOpen, isCreating, spamTarget, isReportingSpam]);

  const handleOpenCreate = () => {
    if (!isAuthenticated) {
      onRequireLogin();
      return;
    }
    setCreateError(null);
    setIsCreateOpen(true);
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) {
      setCreateError('Subject is required.');
      return;
    }
    const parsedYear = year.trim() ? Number(year.trim()) : null;
    if (parsedYear !== null && (!Number.isInteger(parsedYear) || parsedYear < 1980 || parsedYear > 2035)) {
      setCreateError('Enter a valid examination year between 1980 and 2035.');
      return;
    }

    setIsCreating(true);
    setCreateError(null);
    const res = await paperRequestService.createRequest({
      examBoard,
      grade,
      subject: subject.trim(),
      year: parsedYear,
      examType: examType.trim(),
      sessionOrShift: sessionOrShift.trim(),
      setCode: setCode.trim(),
      examNotes: examNotes.trim(),
    });
    setIsCreating(false);

    if (res.error) {
      setCreateError(res.error.message);
      return;
    }

    if (res.duplicate && res.existingRequestId) {
      setIsCreateOpen(false);
      setActiveTab('community');
      setHighlightedDuplicateId(res.existingRequestId);
      showToast('A matching request already exists — highlighted below so you can upvote it.');
      void loadPublic();
      return;
    }

    setIsCreateOpen(false);
    setSubject('');
    setExamType('');
    setSessionOrShift('');
    setSetCode('');
    setExamNotes('');
    showToast('Paper request posted to the community board.');
    if (activeTab === 'mine') {
      void loadMine();
    } else {
      void loadPublic();
    }
  };

  const handleToggleUpvote = async (reqId: string) => {
    if (!isAuthenticated) {
      onRequireLogin();
      return;
    }
    if (upvotingIds.has(reqId)) return;

    setUpvotingIds((prev) => new Set(prev).add(reqId));
    const res = await paperRequestService.toggleUpvote(reqId);
    setUpvotingIds((prev) => {
      const next = new Set(prev);
      next.delete(reqId);
      return next;
    });

    if (res.error) {
      showToast(res.error.message);
      return;
    }

    if (typeof res.upvoteCount === 'number') {
      setPublicRequests((prev) =>
        prev.map((r) => (r.id === reqId ? { ...r, upvoteCount: res.upvoteCount! } : r))
      );
      setMyRequests((prev) =>
        prev.map((r) => (r.id === reqId ? { ...r, upvoteCount: res.upvoteCount! } : r))
      );
    } else {
      void loadPublic();
    }
  };

  const handleFulfillClick = (req: PublicPaperRequest | MyPaperRequest) => {
    if (!isAuthenticated) {
      onRequireLogin();
      return;
    }
    onFulfillRequest({
      requestId: req.id,
      examBoard: req.examBoard,
      grade: req.grade,
      subject: req.subject,
      year: req.year,
      examType: req.examType,
      sessionOrShift: req.sessionOrShift,
      setCode: req.setCode,
      examNotes: req.examNotes,
    });
  };

  const handleSubmitSpamReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spamTarget) return;
    setIsReportingSpam(true);
    setSpamError(null);
    const res = await paperRequestService.reportSpam(spamTarget.id, spamReason, spamDetails.trim());
    setIsReportingSpam(false);
    if (res.error || !res.reported) {
      setSpamError(res.error?.message || 'Could not submit report.');
      return;
    }
    setSpamTarget(null);
    setSpamDetails('');
    showToast('Request reported for moderator review.');
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || isCancelling) return;
    setIsCancelling(true);
    const res = await paperRequestService.cancelRequest(cancelTarget.id);
    setIsCancelling(false);
    if (res.error || !res.cancelled) {
      showToast(res.error?.message || 'Could not cancel request.');
      return;
    }
    setCancelTarget(null);
    showToast('Request cancelled.');
    void loadMine();
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-divider)] pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            Community Paper Requests
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5 max-w-2xl">
            Ask fellow students for missing previous-year papers, upvote high-demand requests, or upload a paper to fulfill an open request.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Request a Paper</span>
        </button>
      </div>

      {actionToast && (
        <div className="p-3 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 text-xs text-[var(--color-blue)] font-medium flex items-center justify-between gap-2">
          <span>{actionToast}</span>
          <button type="button" onClick={() => setActionToast(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-divider)] pb-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('community')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'community'
                ? 'bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 text-[var(--color-blue)] font-semibold'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]'
            }`}
          >
            Community Requests
          </button>
          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated) {
                onRequireLogin();
                return;
              }
              setActiveTab('mine');
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'mine'
                ? 'bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 text-[var(--color-blue)] font-semibold'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]'
            }`}
          >
            My Requests
          </button>
        </div>

        <button
          type="button"
          onClick={() => (activeTab === 'community' ? void loadPublic() : void loadMine())}
          disabled={isLoading}
          className="btn-outline px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters (Community Tab) */}
      {activeTab === 'community' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl p-3.5 shadow-[var(--shadow-card)] text-xs">
          <select
            value={boardFilter}
            onChange={(e) => setBoardFilter(e.target.value)}
            aria-label="Filter by exam board"
            className="px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
          >
            <option value="">All Boards</option>
            {EXAM_BOARDS.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>

          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            aria-label="Filter by grade"
            className="px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
          >
            <option value="">All Classes / Levels</option>
            {GRADE_LEVELS.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <input
            type="text"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            placeholder="Filter subject (e.g. Physics)"
            aria-label="Filter by subject"
            className="px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)]"
          />

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as PaperRequestStatus | '')}
            aria-label="Filter by status"
            className="px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
          >
            <option value="">All Statuses</option>
            <option value="open">Open Requests</option>
            <option value="fulfillment_pending">Verification Pending</option>
            <option value="fulfilled">Fulfilled</option>
          </select>
        </div>
      )}

      {loadError && (
        <div className="p-4 rounded-xl bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => (activeTab === 'community' ? void loadPublic() : void loadMine())}
            className="btn-outline px-2.5 py-1 rounded-lg cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Request Cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="p-5 rounded-xl bg-[var(--surface-main)] border border-[var(--border-divider)] space-y-3 animate-pulse"
            >
              <div className="h-3.5 w-40 rounded bg-[var(--surface-secondary)]" />
              <div className="h-4 w-3/4 rounded bg-[var(--surface-secondary)]" />
              <div className="h-3 w-1/2 rounded bg-[var(--surface-secondary)]" />
            </div>
          ))}
        </div>
      ) : activeTab === 'community' ? (
        publicRequests.length === 0 ? (
          <div className="p-10 text-center bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl space-y-2.5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">No matching paper requests</h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              Be the first to request a paper for this subject or clear your filters to browse all open requests.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {publicRequests.map((req) => {
              const statusInfo = formatRequestStatus(req.status);
              const isHighlighted = highlightedDuplicateId === req.id;

              return (
                <div
                  key={req.id}
                  className={`p-4 sm:p-5 rounded-xl bg-[var(--surface-main)] border transition-colors flex flex-col justify-between space-y-3 shadow-[var(--shadow-card)] ${
                    isHighlighted ? 'border-[var(--color-blue)]' : 'border-[var(--border-divider)]'
                  }`}
                >
                  <div className="space-y-2">
                    {/* Unboxed Metadata Line */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <span className="font-semibold text-[var(--color-blue)]">{req.examBoard}</span>
                      <span aria-hidden="true">·</span>
                      <span>{req.grade}</span>
                      {req.year && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{req.year}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusInfo.colorClass}`}>{statusInfo.label}</span>
                    </div>

                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                      {req.subject} {req.examType ? `— ${req.examType}` : ''}
                    </h3>

                    {(req.sessionOrShift || req.setCode) && (
                      <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-2">
                        {req.sessionOrShift && <span>Session: {req.sessionOrShift}</span>}
                        {req.setCode && <span>Set: {req.setCode}</span>}
                      </div>
                    )}

                    {req.examNotes && (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {req.examNotes}
                      </p>
                    )}

                    <div className="text-[11px] text-[var(--text-muted)]">
                      Requested by <strong className="text-[var(--text-primary)]">{req.requesterDisplayName}</strong> ·{' '}
                      <span className="font-mono tabular-nums">
                        {new Date(req.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleUpvote(req.id)}
                        disabled={upvotingIds.has(req.id)}
                        className="btn-outline px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <ThumbsUp className="w-3.5 h-3.5 text-[var(--color-blue)]" />
                        <span className="font-mono tabular-nums">{req.upvoteCount}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (!isAuthenticated) {
                            onRequireLogin();
                            return;
                          }
                          setSpamError(null);
                          setSpamTarget(req);
                        }}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--color-red)] cursor-pointer"
                        title="Report spam or invalid request"
                        aria-label="Report spam"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {req.status === 'fulfilled' && req.fulfilledPaperId && onSelectFulfilledPaper && (
                        <button
                          type="button"
                          onClick={() => onSelectFulfilledPaper(req.fulfilledPaperId!)}
                          className="btn-outline px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View Paper</span>
                        </button>
                      )}

                      {req.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => handleFulfillClick(req)}
                          className="btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <UploadCloud className="w-3.5 h-3.5" />
                          <span>Fulfill Paper</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : myRequests.length === 0 ? (
        <div className="p-10 text-center bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-xl space-y-2.5">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">You have not posted any paper requests yet</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Need a specific exam paper? Submit a request so the community can upload it.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {myRequests.map((req) => {
            const statusInfo = formatRequestStatus(req.status);
            return (
              <div
                key={req.id}
                className="p-4 sm:p-5 rounded-xl bg-[var(--surface-main)] border border-[var(--border-divider)] flex flex-col justify-between space-y-3 shadow-[var(--shadow-card)]"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <span className="font-semibold text-[var(--color-blue)]">{req.examBoard}</span>
                    <span aria-hidden="true">·</span>
                    <span>{req.grade}</span>
                    {req.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{req.year}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${statusInfo.colorClass}`}>{statusInfo.label}</span>
                  </div>

                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    {req.subject} {req.examType ? `— ${req.examType}` : ''}
                  </h3>

                  {req.examNotes && (
                    <p className="text-xs text-[var(--text-secondary)]">{req.examNotes}</p>
                  )}

                  {req.cancellationReason && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Note: {req.cancellationReason}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--border-divider)] flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                    {req.upvoteCount} upvotes
                  </span>

                  <div className="flex items-center gap-2">
                    {req.status === 'fulfilled' && req.fulfilledPaperId && onSelectFulfilledPaper && (
                      <button
                        type="button"
                        onClick={() => onSelectFulfilledPaper(req.fulfilledPaperId!)}
                        className="btn-outline px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-green)]" />
                        <span>View Paper</span>
                      </button>
                    )}

                    {req.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => setCancelTarget(req)}
                        className="btn-outline px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--color-red)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Cancel Request</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Paper Request Modal */}
      {isCreateOpen && (
        <div
          role="presentation"
          onClick={() => !isCreating && setIsCreateOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] animate-in fade-in"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-request-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-[var(--shadow-popover)] max-h-[90vh] overflow-y-auto text-xs animate-in fade-in zoom-in-95"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-divider)]">
              <h2 id="create-request-title" className="text-sm font-bold text-[var(--text-primary)]">
                Request a Missing Question Paper
              </h2>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="btn-outline p-1 rounded-lg cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCreate} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Exam Board</label>
                  <select
                    value={examBoard}
                    onChange={(e) => setExamBoard(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  >
                    {EXAM_BOARDS.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Class / Level</label>
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  >
                    {GRADE_LEVELS.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Subject *</label>
                  <input
                    type="text"
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="e.g. Physics, Mathematics"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Year</label>
                  <input
                    type="number"
                    min={1980}
                    max={2035}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Exam Type</label>
                  <input
                    type="text"
                    value={examType}
                    onChange={(e) => setExamType(e.target.value)}
                    placeholder="Board / Pre-board"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Session / Shift</label>
                  <input
                    type="text"
                    value={sessionOrShift}
                    onChange={(e) => setSessionOrShift(e.target.value)}
                    placeholder="Shift 1 / March"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--text-secondary)] mb-1">Set Code</label>
                  <input
                    type="text"
                    value={setCode}
                    onChange={(e) => setSetCode(e.target.value)}
                    placeholder="Set 2 / 55/1/2"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-[var(--text-secondary)] mb-1">Additional Details</label>
                <textarea
                  rows={2}
                  value={examNotes}
                  onChange={(e) => setExamNotes(e.target.value)}
                  placeholder="Optional region, medium, or paper notes..."
                  className="w-full p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] resize-none"
                />
              </div>

              {createError && (
                <div className="p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-[var(--color-red)]">
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="btn-outline px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="btn-primary px-4 py-1.5 rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isCreating ? 'Posting...' : 'Post Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Report Spam Modal */}
      {spamTarget && (
        <div
          role="presentation"
          onClick={() => !isReportingSpam && setSpamTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] animate-in fade-in"
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-[var(--shadow-popover)] text-xs animate-in fade-in zoom-in-95"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-divider)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Report Request</h3>
              <button
                type="button"
                onClick={() => setSpamTarget(null)}
                className="btn-outline p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSpamReport} className="space-y-3">
              <div>
                <label className="block font-medium text-[var(--text-secondary)] mb-1">Reason</label>
                <select
                  value={spamReason}
                  onChange={(e) => setSpamReason(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)]"
                >
                  <option value="spam_or_fake">Spam or fake request</option>
                  <option value="duplicate_flood">Duplicate flooding</option>
                  <option value="inappropriate">Inappropriate or abusive text</option>
                  <option value="off_topic">Not a question paper request</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[var(--text-secondary)] mb-1">Details (optional)</label>
                <textarea
                  rows={2}
                  value={spamDetails}
                  onChange={(e) => setSpamDetails(e.target.value)}
                  placeholder="Share brief context for moderators..."
                  className="w-full p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--text-primary)] resize-none"
                />
              </div>
              {spamError && (
                <div className="p-2 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)]">{spamError}</div>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setSpamTarget(null)} className="btn-outline px-3 py-1.5 rounded-lg cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={isReportingSpam} className="btn-danger px-4 py-1.5 rounded-lg font-semibold cursor-pointer disabled:opacity-50">
                  {isReportingSpam ? 'Sending...' : 'Submit Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        title="Cancel Paper Request"
        description={
          cancelTarget
            ? `Are you sure you want to cancel your request for ${cancelTarget.examBoard} ${cancelTarget.subject}?`
            : ''
        }
        confirmLabel="Cancel Request"
        isBusy={isCancelling}
        onConfirm={handleConfirmCancel}
        onCancel={() => !isCancelling && setCancelTarget(null)}
      />
    </div>
  );
};
