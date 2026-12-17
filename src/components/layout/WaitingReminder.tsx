// Once per sign-in (and role), remind the person how many documents are waiting
// on them, with a button straight to the page. Trainers get the same for
// documents they need to correct.

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useWaitingCounts, WAITING_BY_ROLE } from '@/hooks/useWaitingCounts';

export function WaitingReminder() {
  const { user, activeRole } = useAuth();
  const { data } = useWaitingCounts();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user || !data) return;
    const key = `edms-waiting-reminded:${user.id}:${activeRole}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked */ }
    const slots = (WAITING_BY_ROLE[activeRole] || []).filter((s) => (data[s.to] || 0) > 0);
    if (!slots.length) return;
    const first = slots[0];
    const parts = slots.map((s) => `${data[s.to]} document${data[s.to] === 1 ? "" : "s"} ${s.label}`);
    toast(
      activeRole === 'TRAINER' ? 'Documents to correct' : 'Documents are waiting',
      {
        description: `You have ${parts.join(' and ')}.`,
        duration: 12_000,
        action: { label: 'Open', onClick: () => navigate(first.to) },
      },
    );
  }, [user, activeRole, data, navigate]);

  return null;
}
