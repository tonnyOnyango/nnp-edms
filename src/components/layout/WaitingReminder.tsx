// Once per sign-in (and role), remind the person how many documents are waiting
// on them, with a button straight to the page. Trainers get the same for
// documents they need to correct.

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useWaitingCounts, WAITING_BY_ROLE } from '@/hooks/useWaitingCounts';
import { useTrainerDue } from '@/hooks/useTrainerDue';

export function WaitingReminder() {
  const { user, activeRole } = useAuth();
  const { data } = useWaitingCounts();
  const due = useTrainerDue();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user || !data) return;
    if (activeRole === 'TRAINER' && !due.ready) return;
    const key = `edms-waiting-reminded:${user.id}:${activeRole}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked */ }
    const slots = (WAITING_BY_ROLE[activeRole] || []).filter((s) => (data[s.to] || 0) > 0);
    const parts = slots.map((s) => `${data[s.to]} document${data[s.to] === 1 ? "" : "s"} ${s.label}`);
    if (activeRole === 'TRAINER') {
      // One bundled reminder: corrections, this week's session plans, monthly attendance.
      const plans = due.items.filter((i) => i.type === 'Session Plan');
      const att = due.items.filter((i) => i.type === 'Class Attendance');
      if (plans.length) parts.push(`session plans to upload for ${plans.length} unit${plans.length === 1 ? '' : 's'} (week ${due.currentWeek})`);
      if (att.length) parts.push(`class attendance due for ${att.length} unit${att.length === 1 ? '' : 's'} (${Array.from(new Set(att.map((a) => a.label))).join(', ')})`);
    }
    if (!parts.length) return;
    const to = slots[0]?.to ?? (activeRole === 'TRAINER' ? '/teaching' : '/');
    toast(
      activeRole === 'TRAINER' ? 'Your teaching records' : 'Documents are waiting',
      {
        description: `You have ${parts.join('; ')}.`,
        duration: 12_000,
        action: { label: 'Open', onClick: () => navigate(to) },
      },
    );
  }, [user, activeRole, data, due, navigate]);

  return null;
}
