import { supabase } from '../supabaseClient.js';
import {
  SupportMessage,
  SupportThread,
  SupportThreadCategory,
  SupportThreadStatus,
  VALID_SUPPORT_CATEGORIES,
  VALID_SUPPORT_STATUSES,
} from '../types/support';

export interface SupportMutationResult {
  thread: SupportThread;
  message: SupportMessage;
}

function normalizeSupportError(error: any, fallbackMessage: string): Error {
  const msg = String(error?.message || '').trim();
  const code = String(error?.code || '').trim();
  if (code === '42901' || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('too quickly')) {
    return new Error(msg || 'You are sending support requests too quickly. Please wait a moment and try again.');
  }
  if (code === '42501') {
    return new Error(msg || 'You do not have permission to perform this support action.');
  }
  if (msg) {
    return new Error(msg);
  }
  return new Error(fallbackMessage);
}

export function validateNewThreadInput(input: {
  subject: string;
  category: SupportThreadCategory;
  body: string;
}): { subject: string; category: SupportThreadCategory; body: string } {
  const subject = String(input.subject || '').replace(/\s+/g, ' ').trim();
  if (subject.length < 3 || subject.length > 140) {
    throw new Error('Subject must be between 3 and 140 characters.');
  }

  const category = String(input.category || 'general').trim().toLowerCase() as SupportThreadCategory;
  if (!VALID_SUPPORT_CATEGORIES.includes(category)) {
    throw new Error('Please choose a valid support category.');
  }

  const body = String(input.body || '').trim();
  if (body.length < 1 || body.length > 4000) {
    throw new Error('Message must be between 1 and 4000 characters.');
  }

  return { subject, category, body };
}

export function validateReplyBody(body: string): string {
  const trimmed = String(body || '').trim();
  if (trimmed.length < 1 || trimmed.length > 4000) {
    throw new Error('Reply message must be between 1 and 4000 characters.');
  }
  return trimmed;
}

export function createSupportService(client: any = supabase) {
  return {
    async listMyThreads(userId: string): Promise<SupportThread[]> {
      if (!userId) return [];
      const { data, error } = await client
        .from('support_threads')
        .select('*')
        .eq('user_id', userId)
        .order('last_message_at', { ascending: false });

      if (error) {
        throw normalizeSupportError(error, 'Could not load your support conversations.');
      }
      return (data || []) as SupportThread[];
    },

    async listAllThreadsForTeam(): Promise<SupportThread[]> {
      const { data, error } = await client
        .from('support_threads')
        .select('*')
        .order('last_message_at', { ascending: false });

      if (error) {
        throw normalizeSupportError(error, 'Could not load team support inbox.');
      }
      return (data || []) as SupportThread[];
    },

    async fetchThreadMessages(threadId: string): Promise<SupportMessage[]> {
      if (!threadId) return [];
      const { data, error } = await client
        .from('support_messages')
        .select('*')
        .eq('thread_id', threadId)
        .order('created_at', { ascending: true });

      if (error) {
        throw normalizeSupportError(error, 'Could not load conversation messages.');
      }
      return (data || []) as SupportMessage[];
    },

    async createThread(input: {
      subject: string;
      category: SupportThreadCategory;
      body: string;
    }): Promise<SupportMutationResult> {
      const validated = validateNewThreadInput(input);
      const { data, error } = await client.rpc('create_support_thread', {
        p_subject: validated.subject,
        p_category: validated.category,
        p_body: validated.body,
      });

      if (error) {
        throw normalizeSupportError(error, 'Failed to start support conversation.');
      }
      if (!data?.thread || !data?.message) {
        throw new Error('Unexpected response when creating support conversation.');
      }
      return {
        thread: data.thread as SupportThread,
        message: data.message as SupportMessage,
      };
    },

    async postMessage(input: {
      threadId: string;
      body: string;
      asTeam?: boolean;
      nextStatus?: SupportThreadStatus | null;
    }): Promise<SupportMutationResult> {
      if (!input.threadId) {
        throw new Error('Conversation identifier is required.');
      }
      const cleanBody = validateReplyBody(input.body);
      if (input.nextStatus && !VALID_SUPPORT_STATUSES.includes(input.nextStatus)) {
        throw new Error('Invalid conversation status selected.');
      }

      const { data, error } = await client.rpc('post_support_message', {
        p_thread_id: input.threadId,
        p_body: cleanBody,
        p_as_team: Boolean(input.asTeam),
        p_next_status: input.nextStatus || null,
      });

      if (error) {
        throw normalizeSupportError(error, 'Failed to send reply.');
      }
      if (!data?.thread || !data?.message) {
        throw new Error('Unexpected response when sending reply.');
      }
      return {
        thread: data.thread as SupportThread,
        message: data.message as SupportMessage,
      };
    },

    async updateThreadStatus(
      threadId: string,
      status: SupportThreadStatus
    ): Promise<SupportThread> {
      if (!threadId) {
        throw new Error('Conversation identifier is required.');
      }
      if (!VALID_SUPPORT_STATUSES.includes(status)) {
        throw new Error('Invalid conversation status.');
      }

      const { data, error } = await client.rpc('update_support_thread_status', {
        p_thread_id: threadId,
        p_status: status,
      });

      if (error) {
        throw normalizeSupportError(error, 'Failed to update conversation status.');
      }
      if (!data?.thread) {
        throw new Error('Unexpected response when updating conversation status.');
      }
      return data.thread as SupportThread;
    },

    async markThreadRead(
      threadId: string,
      scope: 'user' | 'team'
    ): Promise<SupportThread> {
      if (!threadId) {
        throw new Error('Conversation identifier is required.');
      }
      const { data, error } = await client.rpc('mark_support_thread_read', {
        p_thread_id: threadId,
        p_reader_scope: scope,
      });

      if (error) {
        throw normalizeSupportError(error, 'Failed to update read status.');
      }
      if (!data?.thread) {
        throw new Error('Unexpected response when updating read status.');
      }
      return data.thread as SupportThread;
    },
  };
}

export const supportService = createSupportService(supabase);
