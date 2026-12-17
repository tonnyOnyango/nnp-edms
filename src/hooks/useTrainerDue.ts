import { useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { useMyUnitConfigs } from '@/hooks/useUnitSessionConfig';
import { useMyDocumentsBySession } from '@/hooks/useDocuments';
import { getCurrentSession, type SessionTerm } from '@/lib/sessions';
import { sessionStart, teachingDue, termStart } from '@/lib/teachingCalendar';

/** Session plans and class attendance due for the signed-in trainer, this session. */
export function useTrainerDue() {
  const { activeRole } = useAuth();
  const { data: session, isLoading: sLoading } = useCurrentSession();
  const fallback = getCurrentSession();
  const year = session?.session_year ?? fallback.year;
  const term = (session?.session_term ?? fallback.term) as SessionTerm;
  const { data: configs, isLoading: cLoading } = useMyUnitConfigs(year, term);
  const { data: docs, isLoading: dLoading } = useMyDocumentsBySession(year, term);
  const ready = activeRole === 'TRAINER' && !sLoading && (!session || (!cLoading && !dLoading));
  return useMemo(() => {
    const empty = { currentWeek: 0, items: [], progress: {} as ReturnType<typeof teachingDue>['progress'] };
    if (!ready) return { ready: false, ...empty };
    if (!session) return { ready: true, ...empty };
    const start = sessionStart({ session_year: session.session_year, session_term: session.session_term, submission_opens_at: session.submission_opens_at });
    return { ready: true, ...teachingDue(configs || [], (docs || []) as never, start, termStart(session)) };
  }, [ready, session, configs, docs]);
}
