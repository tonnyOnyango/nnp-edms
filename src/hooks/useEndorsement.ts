import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { TimetableMode } from '@/hooks/useAssessment';
import type { AssessmentCategory, PaperKind, ToolStatus } from '@/lib/assessment';
import { sendAssessmentMail } from '@/hooks/useSittings';

// The endorsement functions are newer than the generated types, hence the cast.
const db = supabase as unknown as { rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const TIMETABLES = 'assessment-timetables';
export type EndorseStage = 'HOD' | 'IQA' | 'DP';

export interface EndorsePaper {
  id: string;
  label: string;
  category: AssessmentCategory;
  end_of_session: boolean;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  level: number | null;
  candidates: number;
  special_printing: boolean;
  printing_notes: string | null;
  trainer: string | null;
  status: ToolStatus;
  my_stage: EndorseStage | null;
  last_review_id: string | null;
  correction_round?: number;
  /** Formative round: the paper's number, 0 for End of Training Session. */
  round?: number;
  validated_at: string | null;
  files: { kind: PaperKind; storage_path: string; file_name: string; pages: number | null; copies: number }[] | null;
}
export interface Timetable { storage_path: string; file_name: string; uploaded_at: string; uploaded_by: string | null }
export interface RoundTimetableRef extends Timetable { round_no: number; round: string }
export interface EndorseDepartment { department: string; i_head: boolean; timetables: RoundTimetableRef[]; papers: EndorsePaper[] }
export interface EndorsementOverview {
  period: { id: string; timetable_mode: TimetableMode; eots_enabled: boolean; eots_from: string | null; eots_to: string | null; status: string } | null;
  dp_stage: boolean;
  departments: EndorseDepartment[];
}

export function useEndorsementOverview(year?: number, term?: string) {
  return useQuery({
    queryKey: ['endorsement', year, term],
    enabled: !!year && !!term,
    queryFn: async (): Promise<EndorsementOverview> => {
      const { data, error } = await db.rpc('endorsement_overview', { p_year: year, p_term: term });
      if (error) throw error;
      return data as EndorsementOverview;
    },
  });
}

export function useEndorse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]): Promise<{ endorsed: number; skipped: { tool: string; reason: string }[] }> => {
      const { data, error } = await db.rpc('endorse_assessment_tools', { p_tool_ids: ids });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['endorsement'] }),
  });
}

export function useSendBack() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { id: string; reason: string }) => {
      const { error } = await db.rpc('return_assessment_tool', { p_tool_id: a.id, p_reason: a.reason });
      if (error) throw new Error(error.message);
      sendAssessmentMail();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['endorsement'] }),
  });
}
