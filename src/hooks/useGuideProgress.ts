// Works out, from live data, which "Getting started" steps the signed-in
// person has finished for their active role. Nothing is ticked by hand.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, type UserRole } from '@/contexts/AuthContext';
import { useProfileCompleteness } from '@/hooks/useProfileCompleteness';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { SESSION_LEVEL_DOC_TYPES } from '@/lib/sessions';
import type { GuideStepId } from '@/lib/roleGuides';

export interface GuideProgress {
  loading: boolean;
  done: Partial<Record<GuideStepId, boolean>>;
  /** Trainer only: no training session is open yet. */
  noSession: boolean;
  /** Trainer only: documents rejected this session that need resubmitting. */
  rejected: number;
}

const UNIT_DOC_TYPES = ['Learning Plan', 'Course Outline'];

/** Count rows matching a filter without fetching them. */
async function count(table: string, apply: (q: any) => any): Promise<number> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const base = supabase.from(table as never).select('id', { count: 'exact', head: true });
  const { count: n } = await apply(base);
  return n ?? 0;
}

export function useGuideProgress(role: UserRole): GuideProgress {
  const { user } = useAuth();
  const profile = useProfileCompleteness();
  const { data: session, isLoading: sessionLoading } = useCurrentSession();
  const uid = user?.id;

  const q = useQuery({
    queryKey: ['guide-progress', role, uid, session?.id ?? null],
    enabled: !!uid && !sessionLoading,
    staleTime: 30_000,
    queryFn: async () => {
      const done: Partial<Record<GuideStepId, boolean>> = {};
      let rejected = 0;

      if (role === 'TRAINER' && session) {
        const [{ data: docs }, { data: units }] = await Promise.all([
          supabase.from('documents')
            .select('document_type, unit_code, status')
            .eq('trainer_id', uid!)
            .eq('session_year' as never, session.session_year as never)
            .eq('session_term' as never, session.session_term as never),
          supabase.from('unit_session_config' as never)
            .select('unit_code')
            .eq('trainer_id' as never, uid! as never)
            .eq('session_year' as never, session.session_year as never)
            .eq('session_term' as never, session.session_term as never),
        ]);
        const rows = (docs || []) as { document_type: string; unit_code: string | null; status: string }[];
        const live = rows.filter((d) => d.status !== 'REJECTED');
        rejected = rows.length - live.length;
        const has = (type: string, unit?: string) => live.some((d) => d.document_type === type && (unit === undefined || d.unit_code === unit));

        done['session-docs'] = SESSION_LEVEL_DOC_TYPES.every((t) => has(t));
        const unitCodes = Array.from(new Set(((units || []) as { unit_code: string }[]).map((u) => u.unit_code)));
        done.units = unitCodes.length > 0;
        done['unit-docs'] = unitCodes.length > 0 && unitCodes.every((u) => UNIT_DOC_TYPES.every((t) => has(t, u)));
      }

      if (role === 'HOD') done['first-verify'] = (await count('documents', (b) => b.eq('hod_approved_by', uid))) > 0;
      if (role === 'DP_ACADEMICS') done['first-approve'] = (await count('documents', (b) => b.eq('dp_approved_by', uid))) > 0;
      if (role === 'IQA') {
        const [reviewed, archived] = await Promise.all([
          count('documents', (b) => b.eq('iqa_reviewed_by', uid)),
          count('documents', (b) => b.eq('iqa_archived_by', uid)),
        ]);
        done['first-review'] = reviewed > 0;
        done['first-archive'] = archived > 0;
      }

      if (role === 'SUPER_ADMIN') {
        const [courses, templates, backups, { data: roles }] = await Promise.all([
          count('courses', (b) => b),
          count('document_templates', (b) => b.eq('is_active', true)),
          count('backup_metadata', (b) => b),
          supabase.from('user_roles').select('role'),
        ]);
        const held = new Set(((roles || []) as { role: string }[]).map((r) => r.role));
        done.session = !!session;
        done.courses = courses > 0;
        done.templates = templates > 0;
        done.approvers = ['HOD', 'IQA', 'DP_ACADEMICS'].every((r) => held.has(r));
        done.backup = backups > 0;
      }

      if (role === 'EXAM_OFFICER') {
        done.period = (await count('assessment_periods', (b) => b.eq('status', 'OPEN'))) > 0;
      }

      return { done, rejected };
    },
  });

  const done = { ...(q.data?.done || {}) };
  done.profile = profile.complete;
  done.signature = profile.hasSignature;

  return {
    loading: profile.loading || sessionLoading || q.isLoading,
    done,
    noSession: role === 'TRAINER' && !sessionLoading && !session,
    rejected: q.data?.rejected ?? 0,
  };
}
