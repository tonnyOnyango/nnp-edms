import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useNotifications, type NotificationRow } from '@/hooks/useNotifications';

/**
 * Pops up new notifications (approved, returned, rejected) as they arrive.
 * Remembers, per user, the newest notification already announced, so each one
 * pops up once even across reloads and tabs. On a person's first visit after
 * this was introduced it only summarises what is unread, instead of replaying
 * the whole history.
 */
const seenKey = (userId: string) => `edms-notif-seen:${userId}`;
const MAX_SEPARATE = 3;

export function NotificationPopups() {
  const { user } = useAuth();
  const { data } = useNotifications();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Instant delivery: refresh as soon as a notification for this person is
  // inserted (needs the notifications table in the Realtime publication; the
  // 30-second check keeps working without it).
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => qc.invalidateQueries({ queryKey: ['notifications'] }))
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user, qc]);

  useEffect(() => {
    if (!user || !data) return;
    const key = seenKey(user.id);
    let seen: string | null = null;
    try { seen = localStorage.getItem(key); } catch { /* storage blocked */ }

    const newest = data[0]?.created_at ?? null;
    const unread = data.filter((n) => !n.read_at);
    const open = () => navigate('/notifications');
    // A rejection opens the document's Review & fix screen directly.
    const openFor = (n: NotificationRow) => () =>
      navigate(n.kind === 'REJECTED' && n.document_id ? `/fix/${n.document_id}`
        // Assessment notices carry the page to open in note.
        : n.kind === 'ASSESSMENT' && n.note?.startsWith('/') ? n.note : '/notifications');

    if (seen === null) {
      if (unread.length > 0) {
        toast(`You have ${unread.length} unread notification${unread.length === 1 ? '' : 's'}`, {
          action: { label: 'View', onClick: open },
        });
      }
    } else {
      const fresh = unread.filter((n) => n.created_at > seen!);
      if (fresh.length > MAX_SEPARATE) {
        toast(`${fresh.length} new notifications`, {
          description: 'Documents have moved through approval.',
          action: { label: 'View', onClick: open },
        });
      } else {
        // Oldest first, so they stack in the order they happened.
        [...fresh].reverse().forEach((n) => show(n, openFor(n)));
      }
    }

    if (newest && newest !== seen) {
      try { localStorage.setItem(key, newest); } catch { /* storage blocked */ }
    }
  }, [user, data, navigate]);

  return null;
}

function show(n: NotificationRow, open: () => void) {
  const opts = {
    description: n.message || undefined,
    duration: 10_000,
    action: { label: 'View', onClick: open },
  };
  if (n.kind === 'APPROVED') toast.success(n.title, opts);
  else if (n.kind === 'REJECTED') toast.error(n.title, opts);
  else if (n.kind === 'RETURNED') toast.warning(n.title, opts);
  else toast(n.title, opts);
}
