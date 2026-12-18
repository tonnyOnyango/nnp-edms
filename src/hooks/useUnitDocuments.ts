import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useAssessmentSettings } from '@/hooks/useAssessment';
import { normalizeUnitCode } from '@/lib/assessment';

/** The unit documents a trainer uploads before adding formative assessments (set by the administrator). */
export const UNIT_DOC_CHOICES = ['Learning Plan', 'Course Outline'] as const;

/**
 * For each of my units this term, the required unit documents not yet uploaded
 * (a rejected one counts as not uploaded). The server applies the same rule.
 */
export function useMissingUnitDocs(year?: number, term?: string) {
  const { user } = useAuth();
  const { data: settings } = useAssessmentSettings();
  const required = settings?.required_unit_docs ?? [...UNIT_DOC_CHOICES];
  const { data: docs = [] } = useQuery({
    queryKey: ['unit-docs', user?.id, year, term],
    enabled: !!user && !!year && !!term,
    queryFn: async () => {
      const { data, error } = await supabase.from('documents')
        .select('document_type, unit_code, status')
        .eq('trainer_id', user!.id)
        .eq('session_year' as never, year as never)
        .eq('session_term' as never, term as never)
        .in('document_type', [...UNIT_DOC_CHOICES]);
      if (error) throw error;
      return (data || []) as { document_type: string; unit_code: string | null; status: string }[];
    },
  });
  return (unitCode: string) => required.filter((t) => !docs.some((d) =>
    d.document_type === t && d.status !== 'REJECTED' && normalizeUnitCode(d.unit_code || '') === normalizeUnitCode(unitCode)));
}

/** Where a trainer uploads one of a unit's documents. */
export const unitDocUploadLink = (type: string, unitCode: string) =>
  `/upload?type=${encodeURIComponent(type)}&unit=${encodeURIComponent(unitCode)}`;
