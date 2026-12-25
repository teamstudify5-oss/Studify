import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Send,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import {
  SupportMessage,
  SupportThread,
  SupportThreadStatus,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  VALID_SUPPORT_STATUSES,
} from '../../types/support';

interface SupportThreadConversationProps {
  thread: SupportThread;
  messages: SupportMessage[];
  isLoadingMessages: boolean;
  messagesError: string | null;
  viewerRole: 'user' | 'team';
  onSendMessage: (body: string, nextStatus?: SupportThreadStatus) => Promise<void>;
  onUpdateStatus?: (status: SupportThreadStatus) => Promise<void>;
  onRetryLoadMessages?: () => void;
  onBackMobile?: () => void;
}

export function getStatusTextClass(status: SupportThreadStatus): string {
  switch (status) {
    case 'open':
      return 'text-[var(--color-blue)]';
    case 'in_progress':
      return 'text-[var(--color-orange)]';
    case 'awaiting_user':
      return 'text-[var(--color-indigo)]';
    case 'resolved':
      return 'text-[var(--color-green)]';
    default:
      return 'text-[var(--text-secondary)]';
  }
}

export function formatSupportTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const SupportThreadConversation: React.FC<SupportThreadConversationProps> = ({
  thread,
  messages,
  isLoadingMessages,
  messagesError,
  viewerRole,
  onSendMessage,
  onUpdateStatus,
  onRetryLoadMessages,
  onBackMobile,
}) => {
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [replyNextStatus, setReplyNextStatus] = useState<SupportThreadStatus | ''>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActionError(null);
    setReplyNextStatus('');
  }, [thread.id]);

  useEffect(() => {
    if (!isLoadingMessages && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages.length, isLoadingMessages, thread.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) {
      setActionError('Please write a message before sending.');
      return;
    }

    setActionError(null);
    setIsSending(true);
    try {
      await onSendMessage(
        trimmed,
        viewerRole === 'team' && replyNextStatus ? replyNextStatus : undefined
      );
      setDraft('');
      setReplyNextStatus('');
    } catch (err: any) {
      setActionError(err?.message || 'Unable to send your message. Please try again.');
    } finally {
      setIsSending(false);
    }
  };

  const handleStatusChange = async (nextStatus: SupportThreadStatus) => {
    if (!onUpdateStatus || nextStatus === thread.status) return;
    setActionError(null);
    setIsUpdatingStatus(true);
    try {
      await onUpdateStatus(nextStatus);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to update conversation status.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-divider)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            {onBackMobile && (
              <button
                type="button"
                onClick={onBackMobile}
                className="md:hidden min-h-[40px] px-2.5 py-1.5 rounded-lg btn-outline inline-flex items-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Threads</span>
              </button>
            )}
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
              {thread.subject}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
            <span>{SUPPORT_CATEGORY_LABELS[thread.category] || thread.category}</span>
            <span aria-hidden="true">·</span>
            <span className={`font-semibold ${getStatusTextClass(thread.status)}`}>
              {SUPPORT_STATUS_LABELS[thread.status]}
            </span>
            {viewerRole === 'team' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-primary)] font-medium">
                  {thread.user_name || 'Student'}
                </span>
                {thread.user_email && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[220px]">{thread.user_email}</span>
                  </>
                )}
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Started {formatSupportTimestamp(thread.created_at)}</span>
          </div>
        </div>

        {viewerRole === 'team' && onUpdateStatus && (
          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor={`thread-status-${thread.id}`}
              className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap"
            >
              Status
            </label>
            <select
              id={`thread-status-${thread.id}`}
              value={thread.status}
              disabled={isUpdatingStatus}
              onChange={(e) => handleStatusChange(e.target.value as SupportThreadStatus)}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] cursor-pointer disabled:opacity-60 shrink-0"
            >
              {VALID_SUPPORT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {SUPPORT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Message Timeline */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-h-[280px] max-h-[520px] bg-[var(--bg-app)]/40">
        {isLoadingMessages ? (
          <div className="space-y-3 py-2" aria-busy="true">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-16 rounded-xl bg-[var(--surface-elevated)] animate-pulse border border-[var(--border-divider)]"
              />
            ))}
          </div>
        ) : messagesError ? (
          <div className="p-4 rounded-xl bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{messagesError}</span>
            </div>
            {onRetryLoadMessages && (
              <button
                type="button"
                onClick={onRetryLoadMessages}
                className="px-2.5 py-1 rounded-lg btn-outline text-xs font-medium shrink-0 cursor-pointer inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
          </div>
        ) : messages.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
            No messages in this conversation yet.
          </div>
        ) : (
          messages.map((msg) => {
            const isTeamMessage = msg.sender_role === 'team';
            const isOwnBubble =
              (viewerRole === 'user' && !isTeamMessage) ||
              (viewerRole === 'team' && isTeamMessage);

            const authorLabel = isTeamMessage
              ? 'Studify Team'
              : viewerRole === 'user'
                ? 'You'
                : msg.sender_name || thread.user_name || 'Student';

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwnBubble ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-3 border ${
                    isOwnBubble
                      ? 'bg-[var(--accent-blue-bg)] border-[var(--color-blue)]/25 text-[var(--text-primary)]'
                      : 'bg-[var(--surface-main)] border-[var(--border-divider)] text-[var(--text-primary)]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] mb-1">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {authorLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatSupportTimestamp(msg.created_at)}</span>
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]">
                    {msg.body}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Bottom Reply Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-4 border-t border-[var(--border-divider)] bg-[var(--surface-main)] space-y-2.5"
      >
        {viewerRole === 'user' && thread.status === 'resolved' && (
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-green)] shrink-0" />
            <span>
              This conversation is resolved. Sending a follow-up message will automatically reopen it for the Studify team.
            </span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={isSending}
          rows={3}
          maxLength={4000}
          placeholder={
            viewerRole === 'team'
              ? 'Write an official reply from the Studify Team...'
              : 'Write a message to the Studify team...'
          }
          className="w-full p-3 text-sm bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] resize-y min-h-[76px] disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
            <span>{draft.length}/4000</span>
            {viewerRole === 'team' && (
              <>
                <span aria-hidden="true">·</span>
                <select
                  aria-label="Status after reply"
                  value={replyNextStatus}
                  disabled={isSending}
                  onChange={(e) => setReplyNextStatus(e.target.value as SupportThreadStatus | '')}
                  className="px-2 py-1 rounded-lg bg-[var(--input-bg)] border border-[var(--input-border)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                >
                  <option value="">Auto status after reply</option>
                  {VALID_SUPPORT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      Set to {SUPPORT_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            className="min-h-[40px] px-4 py-2 btn-primary rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isSending ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Sending...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>
                  {viewerRole === 'team'
                    ? 'Send Team Reply'
                    : thread.status === 'resolved'
                      ? 'Reopen & Reply'
                      : 'Send Reply'}
                </span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
