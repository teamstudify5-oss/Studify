import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  Plus,
  Loader2,
  AlertCircle,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supportService } from '../services/supportService';
import {
  SupportMessage,
  SupportThread,
  SupportThreadCategory,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  VALID_SUPPORT_CATEGORIES,
  isThreadUnreadForUser,
} from '../types/support';
import {
  SupportThreadConversation,
  formatSupportTimestamp,
  getStatusTextClass,
} from '../components/support/SupportThreadConversation';

interface SupportCenterPageProps {
  onOpenTeamInbox?: () => void;
  onRequireLogin: () => void;
  onRequireSignup: () => void;
}

export const SupportCenterPage: React.FC<SupportCenterPageProps> = ({
  onRequireLogin,
  onRequireSignup,
  onOpenTeamInbox,
}) => {
  const { currentUser, isOwner, isAuthenticated, authReady } = useAuth();

  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [isLoadingThreads, setIsLoadingThreads] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'resolved'>('all');

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [isCreatingThread, setIsCreatingThread] = useState(false);

  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  // New conversation composer state
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] = useState<SupportThreadCategory>('general');
  const [newBody, setNewBody] = useState('');
  const [isSubmittingNew, setIsSubmittingNew] = useState(false);
  const [newThreadError, setNewThreadError] = useState<string | null>(null);

  const loadThreads = useCallback(async () => {
    if (!currentUser?.id) return;
    setIsLoadingThreads(true);
    setThreadsError(null);
    try {
      const list = await supportService.listMyThreads(currentUser.id);
      setThreads(list);
      setSelectedThreadId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err: any) {
      setThreadsError(err?.message || 'Could not load your conversations.');
    } finally {
      setIsLoadingThreads(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (authReady && isAuthenticated && currentUser?.id) {
      void loadThreads();
    } else {
      setThreads([]);
      setSelectedThreadId(null);
      setMessages([]);
    }
  }, [authReady, isAuthenticated, currentUser?.id, loadThreads]);

  const loadMessagesForThread = useCallback(async (threadId: string) => {
    setIsLoadingMessages(true);
    setMessagesError(null);
    try {
      const msgs = await supportService.fetchThreadMessages(threadId);
      setMessages(msgs);

      // Mark read for user best-effort without blocking conversation view
      supportService
        .markThreadRead(threadId, 'user')
        .then((updated) => {
          setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        })
        .catch(() => {});
    } catch (err: any) {
      setMessagesError(err?.message || 'Could not load messages for this conversation.');
    } finally {
      setIsLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (!isCreatingThread && selectedThreadId && isAuthenticated) {
      void loadMessagesForThread(selectedThreadId);
    }
  }, [selectedThreadId, isCreatingThread, isAuthenticated, loadMessagesForThread]);

  const handleSelectThread = (threadId: string) => {
    setIsCreatingThread(false);
    setSelectedThreadId(threadId);
    setMobileShowDetail(true);
  };

  const handleOpenNewComposer = () => {
    setNewThreadError(null);
    setIsCreatingThread(true);
    setMobileShowDetail(true);
  };

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewThreadError(null);
    setIsSubmittingNew(true);
    try {
      const res = await supportService.createThread({
        subject: newSubject,
        category: newCategory,
        body: newBody,
      });

      setThreads((prev) => [res.thread, ...prev]);
      setSelectedThreadId(res.thread.id);
      setMessages([res.message]);
      setNewSubject('');
      setNewCategory('general');
      setNewBody('');
      setIsCreatingThread(false);
      setMobileShowDetail(true);
    } catch (err: any) {
      setNewThreadError(err?.message || 'Could not start your conversation. Please try again.');
    } finally {
      setIsSubmittingNew(false);
    }
  };

  const handleSendReply = async (body: string) => {
    if (!selectedThreadId) return;
    const res = await supportService.postMessage({
      threadId: selectedThreadId,
      body,
      asTeam: false,
    });
    setMessages((prev) => [...prev, res.message]);
    setThreads((prev) => {
      const updated = prev.map((t) => (t.id === res.thread.id ? res.thread : t));
      return updated.sort(
        (a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()
      );
    });
  };

  if (!authReady) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-16 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-blue)]" />
        <p className="text-xs text-[var(--text-secondary)]">Checking your account session...</p>
      </div>
    );
  }

  if (!isAuthenticated || !currentUser) {
    return (
      <div className="max-w-md mx-auto px-4 sm:px-6 py-14">
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-6 sm:p-7 text-center space-y-4 shadow-[var(--shadow-card)]">
          <div className="w-12 h-12 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/25 text-[var(--color-blue)] flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>

          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
              Message the Studify Team
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
              Sign in to start private 1-to-1 conversations with the Studify team and keep your full message history across devices.
            </p>
          </div>

          <div className="space-y-2 pt-2">
            <button
              type="button"
              onClick={onRequireLogin}
              className="w-full min-h-[42px] py-2.5 px-4 btn-primary text-xs font-semibold rounded-xl cursor-pointer"
            >
              Sign In to Message Team
            </button>
            <button
              type="button"
              onClick={onRequireSignup}
              className="w-full min-h-[40px] py-2 px-4 btn-outline text-xs font-medium rounded-xl cursor-pointer"
            >
              Create Free Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeCount = threads.filter((t) => t.status !== 'resolved').length;
  const resolvedCount = threads.filter((t) => t.status === 'resolved').length;

  const filteredThreads = threads.filter((t) => {
    if (filterMode === 'active') return t.status !== 'resolved';
    if (filterMode === 'resolved') return t.status === 'resolved';
    return true;
  });

  const selectedThread = threads.find((t) => t.id === selectedThreadId) || null;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-divider)] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            Team Support
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
            Private 1-to-1 conversations with the Studify team. Only you and verified team moderators can view your messages.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isOwner && onOpenTeamInbox && (
            <button
              type="button"
              onClick={onOpenTeamInbox}
              className="px-3 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              Open Team Inbox
            </button>
          )}
          <button
            type="button"
            onClick={() => loadThreads()}
            disabled={isLoadingThreads}
            className="min-h-[40px] px-3 py-2 btn-outline rounded-xl text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="Refresh conversations"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingThreads ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleOpenNewComposer}
            className="min-h-[40px] px-4 py-2 btn-primary rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Conversation</span>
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
            className="underline font-medium cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Two-Pane Split Workspace */}
      <div className="grid grid-cols-1 md:grid-cols-[340px_1fr] lg:grid-cols-[370px_1fr] gap-5 items-start">
        {/* Left Pane: Thread List */}
        <section
          aria-label="Your conversations"
          className={`bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl overflow-hidden ${
            mobileShowDetail ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="p-3 border-b border-[var(--border-divider)] flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${threads.length})` },
                { id: 'active', label: `Active (${activeCount})` },
                { id: 'resolved', label: `Resolved (${resolvedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                  filterMode === tab.id
                    ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-[var(--border-divider)] max-h-[600px] overflow-y-auto">
            {isLoadingThreads && threads.length === 0 ? (
              <div className="p-3 space-y-2.5" aria-busy="true">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-20 rounded-xl bg-[var(--surface-elevated)] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <p className="text-xs text-[var(--text-secondary)]">
                  {threads.length === 0
                    ? 'You have not started any conversations with the Studify team yet.'
                    : 'No conversations match this filter.'}
                </p>
                {threads.length === 0 && (
                  <button
                    type="button"
                    onClick={handleOpenNewComposer}
                    className="px-3.5 py-2 btn-primary rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Start First Conversation</span>
                  </button>
                )}
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = !isCreatingThread && selectedThreadId === t.id;
                const unread = isThreadUnreadForUser(t);

                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectThread(t.id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-[var(--surface-elevated)]'
                        : 'hover:bg-[var(--surface-elevated)]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)] line-clamp-1">
                        {t.subject}
                      </span>
                      {unread && (
                        <span
                          className="w-2 h-2 rounded-full bg-[var(--solid-blue)] shrink-0 mt-1.5"
                          title="New team reply"
                          aria-label="Unread team reply"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--text-secondary)] mt-1">
                      <span>{SUPPORT_CATEGORY_LABELS[t.category] || t.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${getStatusTextClass(t.status)}`}>
                        {SUPPORT_STATUS_LABELS[t.status]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatSupportTimestamp(t.last_message_at)}</span>
                    </div>

                    <p className="text-xs text-[var(--text-muted)] line-clamp-1 mt-1.5">
                      {t.last_message_sender_role === 'team' ? 'Studify Team: ' : 'You: '}
                      {t.last_message_preview}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Pane: New Composer or Active Conversation */}
        <section
          aria-label="Conversation details"
          className={`min-w-0 ${mobileShowDetail ? 'block' : 'hidden md:block'}`}
        >
          {isCreatingThread ? (
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border-divider)] pb-3.5">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                    Start a New Conversation
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Send a private message to the Studify team.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingThread(false);
                    if (!selectedThreadId) setMobileShowDetail(false);
                  }}
                  className="px-3 py-1.5 btn-outline rounded-lg text-xs font-medium cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>

              {newThreadError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{newThreadError}</span>
                </div>
              )}

              <form onSubmit={handleCreateThread} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="support-subject"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Subject
                    </label>
                    <input
                      id="support-subject"
                      type="text"
                      required
                      minLength={3}
                      maxLength={140}
                      disabled={isSubmittingNew}
                      value={newSubject}
                      onChange={(e) => setNewSubject(e.target.value)}
                      placeholder="Brief summary of your question or issue"
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="support-category"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Topic
                    </label>
                    <select
                      id="support-category"
                      disabled={isSubmittingNew}
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as SupportThreadCategory)}
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] cursor-pointer disabled:opacity-60"
                    >
                      {VALID_SUPPORT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {SUPPORT_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="support-message-body"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Message
                  </label>
                  <textarea
                    id="support-message-body"
                    required
                    rows={5}
                    maxLength={4000}
                    disabled={isSubmittingNew}
                    value={newBody}
                    onChange={(e) => setNewBody(e.target.value)}
                    placeholder="Share details so the Studify team can help quickly..."
                    className="w-full p-3 text-sm bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] resize-y disabled:opacity-60"
                  />
                  <div className="text-[11px] text-[var(--text-muted)] text-right tabular-nums">
                    {newBody.length}/4000
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="submit"
                    disabled={isSubmittingNew}
                    className="min-h-[40px] px-5 py-2 btn-primary rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {isSubmittingNew ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Starting conversation...</span>
                      </>
                    ) : (
                      <span>Send to Studify Team</span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          ) : selectedThread ? (
            <SupportThreadConversation
              thread={selectedThread}
              messages={messages}
              isLoadingMessages={isLoadingMessages}
              messagesError={messagesError}
              viewerRole="user"
              onSendMessage={(body) => handleSendReply(body)}
              onRetryLoadMessages={() => loadMessagesForThread(selectedThread.id)}
              onBackMobile={() => setMobileShowDetail(false)}
            />
          ) : (
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-10 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] flex items-center justify-center mx-auto">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Start a private conversation with the Studify team
                </h2>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                  Ask about uploads, download unlocks, account settings, or report an issue privately.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenNewComposer}
                className="min-h-[40px] px-4 py-2 btn-primary rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer mt-1"
              >
                <Plus className="w-4 h-4" />
                <span>New Conversation</span>
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default SupportCenterPage;
