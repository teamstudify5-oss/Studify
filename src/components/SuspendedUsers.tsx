import React, { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient.js';

interface Row { user_id: string; suspension_reason: string | null; suspended_until: string | null; email?: string }

export const SuspendedUsers: React.FC = () => {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = async () => {
    const { data, error: err } = await supabase
      .from('user_moderation_status')
      .select('user_id, suspension_reason, suspended_until')
      .eq('is_suspended', true);
    if (err) return setError('Could not load suspended users.');
    const active = ((data || []) as Row[]).filter((r) => !r.suspended_until || new Date(r.suspended_until) > new Date());
    const { data: logs } = await supabase
      .from('moderation_logs')
      .select('target_id, metadata')
      .eq('action', 'suspend_user')
      .in('target_id', active.map((r) => r.user_id));
    setRows(active.map((r) => ({
      ...r,
      email: (logs || []).find((l: any) => l.target_id === r.user_id && l.metadata?.userEmail)?.metadata.userEmail,
    })));
  };

  // Refresh every few seconds so a new suspension appears without reloading the page.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, []);

  const unsuspend = async (userId: string) => {
    setBusyId(userId);
    setError('');
    const { data, error: err } = await supabase
      .from('user_moderation_status')
      .update({ is_suspended: false, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('user_id');
    if (err || !data?.length) {
      setError('Unsuspend failed.');
    } else {
      // Audit trail: who lifted the suspension.
      const { data: { user } } = await supabase.auth.getUser();
      const { error: logError } = await supabase.from('moderation_logs').insert([{
        moderator_id: user?.id,
        action: 'unsuspend_user',
        target_type: 'user',
        target_id: userId,
        reason: 'Suspension lifted',
        metadata: { userId, userEmail: rows.find((r) => r.user_id === userId)?.email, moderatorEmail: user?.email },
      }]);
      await load();
      if (logError) setError('Unsuspended, but the audit log entry could not be saved.');
    }
    setBusyId('');
  };

  if (!rows.length && !error) return null;

  return (
    <div className="mb-4 p-4 rounded-xl border border-[var(--border-color)] space-y-2">
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">Suspended users</h3>
      {error && <p role="alert" className="text-xs text-[var(--color-red)]">{error}</p>}
      {rows.map((r) => (
        <div key={r.user_id} className="flex items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
          <span className="min-w-0 truncate">{r.email || r.user_id} · {r.suspension_reason || 'No reason given'}</span>
          <button type="button" disabled={busyId === r.user_id} onClick={() => unsuspend(r.user_id)}
            className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] font-semibold text-[var(--text-primary)] cursor-pointer">
            Unsuspend
          </button>
        </div>
      ))}
    </div>
  );
};
