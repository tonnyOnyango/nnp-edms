// How many documents are waiting on the signed-in person, per page, for the
// count badges in the navigation and the sign-in reminder. Counts come from the
// database (read rules already limit each role to what it may see) and refresh
// every minute and whenever the tab regains focus.

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

type Status = 'SUBMITTED' | 'HOD_APPROVED' | 'IQA_REVIEWED' | 'DP_APPROVED' | 'REJECTED';

/** Which page holds which waiting documents, per role. */
export const WAITING_BY_ROLE: Record<string, { to: string; status: Status; label: string }[]> = {
  TRAINER: [{ to: '/submissions', status: 'REJECTED', label: 'to correct' }],
  HOD: [{ to: '/hod/queue', status: 'SUBMITTED', label: 'waiting for your verification' }],
  IQA: [
    { to: '/iqa/review', status: 'HOD_APPROVED', label: 'waiting for your review' },
    { to: '/iqa/archive', status: 'DP_APPROVED', label: 'waiting to be archived' },
  ],
  DP_ACADEMICS: [{ to: '/dp/queue', status: 'IQA_REVIEWED', label: 'waiting for your approval' }],
};

export function useWaitingCounts() {
  const { user, activeRole, currentUser } = useAuth();
  const slots = WAITING_BY_ROLE[activeRole] || [];
  const depts = currentUser?.hodDepartments || [];

  return useQuery({
    queryKey: ['waiting-counts', user?.id, activeRole, depts.join('|')],
    enabled: !!user && slots.length > 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
    queryFn: async () => {
      const out: Record<string, number> = {};
      await Promise.all(slots.map(async (s) => {
        let q = supabase.from('documents').select('id', { count: 'exact', head: true }).eq('status', s.status);
        if (activeRole === 'TRAINER') q = q.eq('trainer_id', user!.id);
        if (activeRole === 'HOD') q = q.in('department', depts.length ? depts : ['—']);
        const { count } = await q;
        out[s.to] = count || 0;
      }));
      return out;
    },
  });
}
