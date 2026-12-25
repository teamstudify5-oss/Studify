export type SupportThreadCategory =
  | 'general'
  | 'account_quota'
  | 'upload_moderation'
  | 'workspace'
  | 'bug_report';

export type SupportThreadStatus =
  | 'open'
  | 'in_progress'
  | 'awaiting_user'
  | 'resolved';

export type SupportSenderRole = 'user' | 'team';

export interface SupportThread {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  subject: string;
  category: SupportThreadCategory;
  status: SupportThreadStatus;
  last_message_preview: string;
  last_message_sender_role: SupportSenderRole;
  last_message_at: string;
  user_last_read_at: string | null;
  team_last_read_at: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export interface SupportMessage {
  id: string;
  thread_id: string;
  sender_id: string | null;
  sender_role: SupportSenderRole;
  sender_name: string;
  body: string;
  created_at: string;
}

export const SUPPORT_CATEGORY_LABELS: Record<SupportThreadCategory, string> = {
  general: 'General Help',
  account_quota: 'Account & Quota',
  upload_moderation: 'Upload & Moderation',
  workspace: 'Study Workspace',
  bug_report: 'Bug Report',
};

export const SUPPORT_STATUS_LABELS: Record<SupportThreadStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  awaiting_user: 'Awaiting Reply',
  resolved: 'Resolved',
};

export const VALID_SUPPORT_CATEGORIES: readonly SupportThreadCategory[] = [
  'general',
  'account_quota',
  'upload_moderation',
  'workspace',
  'bug_report',
] as const;

export const VALID_SUPPORT_STATUSES: readonly SupportThreadStatus[] = [
  'open',
  'in_progress',
  'awaiting_user',
  'resolved',
] as const;

export function isThreadUnreadForUser(thread: SupportThread): boolean {
  if (thread.last_message_sender_role !== 'team') return false;
  if (!thread.user_last_read_at) return true;
  return new Date(thread.last_message_at).getTime() > new Date(thread.user_last_read_at).getTime();
}

export function isThreadUnreadForTeam(thread: SupportThread): boolean {
  if (thread.last_message_sender_role !== 'user') return false;
  if (!thread.team_last_read_at) return true;
  return new Date(thread.last_message_at).getTime() > new Date(thread.team_last_read_at).getTime();
}
