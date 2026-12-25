import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  AlertCircle,
  MessageSquare,
} from 'lucide-react';
import { supportService } from '../../services/supportService';
import {
  SupportMessage,
  SupportThread,
  SupportThreadStatus,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  isThreadUnreadForTeam,
} from '../../types/support';
import {
  SupportThreadConversation,
  formatSupportTimestamp,
  getStatusTextClass,
} from './SupportThreadConversation';

interface AdminTeamInboxProps {
  onOpenCountChange?: (count: number) => void;
  onNotify?: (message: string) => void;
}

export const AdminTeamInbox: React.FC<AdminTeamInboxProps> = ({
  onOpenCountChange,
  onNotify,
}) => {
  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [isLoadingThreads, setIsLoadingThreads] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportThreadStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  const syncOpenCount = useCallback(
    (list: SupportThread[]) => {
      if (!onOpenCountChange) return;
      const activeCount = list.filter((t) => t.status !== 'resolved').length;
      onOpenCountChange(activeCount);
    },
    [onOpenCountChange]
  );

  const loadThreads = useCallback(async () => {
    setIsLoadingThreads(true);
    setThreadsError(null);
    try {
      const list = await supportService.listAllThreadsForTeam();
      setThreads(list);
      syncOpenCount(list);
      setSelectedThreadId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err: any) {
      setThreadsError(err?.message || 'Failed to load team support conversations.');
    } finally {
      setIsLoadingThreads(false);
    }
  }, [syncOpenCount]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  const loadMessagesForThread = useCallback(
    async (threadId: string) => {
      setIsLoadingMessages(true);
      setMessagesError(null);
      try {
        const msgs = await supportService.fetchThreadMessages(threadId);
        setMessages(msgs);

        supportService
          .markThreadRead(threadId, 'team')
          .then((updated) => {
            setThreads((prev) => {
              const next = prev.map((t) => (t.id === updated.id ? updated : t));
              syncOpenCount(next);
              return next;
            });
          })
          .catch(() => {});
      } catch (err: any) {
        setMessagesError(err?.message || 'Failed to load conversation messages.');
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [syncOpenCount]
  );

  useEffect(() => {
    if (selectedThreadId) {
      void loadMessagesForThread(selectedThreadId);
    } else {
      setMessages([]);
    }
  }, [selectedThreadId, loadMessagesForThread]);

  const handleTeamReply = async (body: string, nextStatus?: SupportThreadStatus) => {
    if (!selectedThreadId) return;
    const res = await supportService.postMessage({
      threadId: selectedThreadId,
      body,
      asTeam: true,
      nextStatus: nextStatus || null,
    });

    setMessages((prev) => [...prev, res.message]);
    setThreads((prev) => {
      const next = prev
        .map((t) => (t.id === res.thread.id ? res.thread : t))
        .sort(
          (a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()
        );
      syncOpenCount(next);
      return next;
    });
    onNotify?.('Official team reply sent.');
  };

  const handleStatusChange = async (nextStatus: SupportThreadStatus) => {
    if (!selectedThreadId) return;
    const updated = await supportService.updateThreadStatus(selectedThreadId, nextStatus);
    setThreads((prev) => {
      const next = prev.map((t) => (t.id === updated.id ? updated : t));
      syncOpenCount(next);
      return next;
    });
    onNotify?.(`Conversation marked ${SUPPORT_STATUS_LABELS[nextStatus]}.`);
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredThreads = threads.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (!normalizedQuery) return true;
    return (
      t.subject.toLowerCase().includes(normalizedQuery) ||
      (t.user_name || '').toLowerCase().includes(normalizedQuery) ||
      (t.user_email || '').toLowerCase().includes(normalizedQuery) ||
      t.id.toLowerCase().includes(normalizedQuery)
    );
  });

  const selectedThread = threads.find((t) => t.id === selectedThreadId) || null;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${threads.length})` },
              { id: 'open', label: `Open (${threads.filter((t) => t.status === 'open').length})` },
              {
                id: 'in_progress',
                label: `In Progress (${threads.filter((t) => t.status === 'in_progress').length})`,
              },
              {
                id: 'awaiting_user',
                label: `Awaiting Reply (${threads.filter((t) => t.status === 'awaiting_user').length})`,
              },
              {
                id: 'resolved',
                label: `Resolved (${threads.filter((t) => t.status === 'resolved').length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30 font-semibold'
                  : 'btn-outline'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search user or subject..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)]"
            />
          </div>
          <button
            type="button"
            onClick={() => loadThreads()}
            disabled={isLoadingThreads}
            className="px-2.5 py-1.5 btn-outline rounded-lg text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingThreads ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {threadsError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{threadsError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadThreads()}
            className="underline font-medium cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Split Inbox */}
      <div className="grid grid-cols-1 md:grid-cols-[320px_1fr] gap-4 items-start">
        <div
          className={`bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl overflow-hidden ${
            mobileShowDetail ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="divide-y divide-[var(--border-divider)] max-h-[580px] overflow-y-auto">
            {isLoadingThreads && threads.length === 0 ? (
              <div className="p-3 space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-20 rounded-xl bg-[var(--surface-elevated)] animate-pulse" />
                ))}
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                No user support threads match your filter.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = selectedThreadId === t.id;
                const unread = isThreadUnreadForTeam(t);

                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(t.id);
                      setMobileShowDetail(true);
                    }}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-[var(--surface-elevated)]'
                        : 'hover:bg-[var(--surface-elevated)]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] line-clamp-1">
                        {t.subject}
                      </span>
                      {unread && (
                        <span
                          className="w-2 h-2 rounded-full bg-[var(--solid-blue)] shrink-0 mt-1.5"
                          title="Unread user message"
                          aria-label="Unread user message"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--text-secondary)] mt-1">
                      <span className="font-medium text-[var(--text-primary)] truncate max-w-[140px]">
                        {t.user_email || t.user_name || 'Student'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{SUPPORT_CATEGORY_LABELS[t.category] || t.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${getStatusTextClass(t.status)}`}>
                        {SUPPORT_STATUS_LABELS[t.status]}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] mt-1">
                      <span className="truncate">{t.last_message_preview}</span>
                      <span className="tabular-nums shrink-0">
                        {formatSupportTimestamp(t.last_message_at)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className={`min-w-0 ${mobileShowDetail ? 'block' : 'hidden md:block'}`}>
          {selectedThread ? (
            <SupportThreadConversation
              thread={selectedThread}
              messages={messages}
              isLoadingMessages={isLoadingMessages}
              messagesError={messagesError}
              viewerRole="team"
              onSendMessage={handleTeamReply}
              onUpdateStatus={handleStatusChange}
              onRetryLoadMessages={() => loadMessagesForThread(selectedThread.id)}
              onBackMobile={() => setMobileShowDetail(false)}
            />
          ) : (
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-10 text-center space-y-2">
              <MessageSquare className="w-6 h-6 text-[var(--text-muted)] mx-auto" />
              <p className="text-xs text-[var(--text-secondary)]">
                Select a conversation on the left to read messages and send an official Studify Team reply.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
