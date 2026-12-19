// Once per sign-in (and role), remind the person what is waiting on them:
// documents to verify or correct, formative papers to correct, endorse or
// print, committee sittings, and (trainers) this week's teaching records.
// One reminder, with a button straight to the most urgent page.

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useDocumentCounts, WAITING_BY_ROLE } from '@/hooks/useWaitingCounts';
import { useFormativeAttention } from '@/hooks/useFormativeAttention';
import { useTrainerDue } from '@/hooks/useTrainerDue';

const NONE: (typeof WAITING_BY_ROLE)[string] = [];

export function WaitingReminder() {
  const { user, activeRole } = useAuth();
  const { data } = useDocumentCounts();
  const formative = useFormativeAttention();
  const due = useTrainerDue();
  const navigate = useNavigate();
  const slotsAll = WAITING_BY_ROLE[activeRole] || NONE;

  useEffect(() => {
    if (!user) return;
    if (slotsAll.length && !data) return;
    if (!formative.data && !formative.isError) return;
    if (activeRole === 'TRAINER' && !due.ready) return;
    const key = `edms-waiting-reminded:${user.id}:${activeRole}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked */ }
    const counts = data || {};
    const slots = slotsAll.filter((s) => (counts[s.to] || 0) > 0);
    const parts = slots.map((s) => `${counts[s.to]} document${counts[s.to] === 1 ? "" : "s"} ${s.label}`);
    if (activeRole === 'TRAINER') {
      // Corrections, this week's session plans, monthly attendance.
      const plans = due.items.filter((i) => i.type === 'Session Plan');
      const att = due.items.filter((i) => i.type === 'Class Attendance');
      if (plans.length) parts.push(`session plans to upload for ${plans.length} unit${plans.length === 1 ? '' : 's'} (week ${due.currentWeek})`);
      if (att.length) parts.push(`class attendance due for ${att.length} unit${att.length === 1 ? '' : 's'} (${Array.from(new Set(att.map((a) => a.label))).join(', ')})`);
    }
    // Formative work: things to do, and papers ready for collection.
    const papers = (formative.data || []).filter((i) => i.tone !== 'info');
    const lines = [parts.length ? `You have ${parts.join('; ')}.` : '', ...papers.map((i) => `${i.title}.`)].filter(Boolean);
    if (!lines.length) return;
    const firstAction = papers.find((i) => i.tone === 'action');
    const to = firstAction?.to ?? slots[0]?.to ?? papers[0]?.to ?? (activeRole === 'TRAINER' ? '/teaching' : '/');
    toast(
      papers.length && !parts.length ? 'Formative assessments' : 'Waiting for you',
      {
        description: lines.join(' '),
        duration: 15_000,
        action: { label: 'Open', onClick: () => navigate(to) },
      },
    );
  }, [user, activeRole, data, formative.data, formative.isError, due, navigate, slotsAll]);

  return null;
}
