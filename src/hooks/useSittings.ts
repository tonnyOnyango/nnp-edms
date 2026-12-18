import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { CommitteeRole } from '@/hooks/useCommittees';
import type { PaperKind } from '@/lib/assessment';
import type { Decision, ReviewData, ValidationTemplate } from '@/lib/validation';
import type { Correction, Flagged } from '@/lib/corrections';

// The sitting tables are newer than the generated types, hence the casts.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type SittingStatus = 'OPEN' | 'CLOSED' | 'FINAL';

export interface SittingMember {
  user_id: string;
  role: CommitteeRole;
  full_name: string;
  present: boolean;
  confirmed_at: string | null;
  me: boolean;
}
export interface SittingFile { kind: PaperKind; storage_path: string; file_name: string; pages: number | null }
export interface SittingReview extends ReviewData {
  id: string;
  decided_at: string | null;
  updated_at: string;
  /** The template the review is filled in with; null for the built-in one. */
  template?: Partial<ValidationTemplate> | null;
  previous_review_id?: string | null;
  flagged?: Flagged | null;
}
export interface SittingPaper {
  id: string;
  label: string;
  category: string;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  level: number | null;
  unit_type: string | null;
  candidates: number;
  covers: string | null;
  mine: boolean;
  trainer: string | null;
  files: SittingFile[] | null;
  review: SittingReview | null;
  correction_round?: number;
  correction?: Correction | null;
}
export interface SittingView {
  id: string;
  status: SittingStatus;
  held_on: string;
  venue: string;
  in_session: boolean;
  current_tool_id: string | null;
  committee_id: string;
  committee: string;
  department: string;
  my_role: CommitteeRole | null;
  members: SittingMember[];
  papers: SittingPaper[];
}

export const isRecorder = (role: CommitteeRole | null | undefined) => role === 'CHAIR' || role === 'SECRETARY';

/** Everything on the sitting screen. Refreshed every few seconds so every member sees the same paper. */
export function useSittingView(id: string | undefined) {
  return useQuery({
    queryKey: ['sitting', id],
    enabled: !!id,
    refetchInterval: (q) => ((q.state.data as SittingView | undefined)?.status === 'FINAL' ? false : 3000),
    queryFn: async (): Promise<SittingView> => {
      const { data, error } = await db.rpc('sitting_view', { p_sitting_id: id });
      if (error) throw error;
      return data as SittingView;
    },
  });
}

async function rpc<T = unknown>(fn: string, args: object): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Sends any validation emails waiting (the server sends only what is queued). */
export function sendAssessmentMail() {
  void supabase.functions.invoke('assessment-mail', { body: {} }).catch(() => undefined);
}

export function useSittingActions(id: string | undefined) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['sitting', id] });
    void qc.invalidateQueries({ queryKey: ['committees', 'mine'] });
  };
  const m = <A, R>(fn: (a: A) => Promise<R>) => useMutation({ mutationFn: fn, onSuccess: refresh }); // eslint-disable-line react-hooks/rules-of-hooks
  return {
    attendance: m((a: { user_id: string; present: boolean }) =>
      rpc('set_sitting_attendance', { p_sitting_id: id, p_user_id: a.user_id, p_present: a.present })),
    show: m((toolId: string | null) => rpc('show_sitting_paper', { p_sitting_id: id, p_tool_id: toolId })),
    close: m(() => rpc<'CLOSED' | 'CANCELLED'>('close_sitting', { p_sitting_id: id })),
    reopen: m(() => rpc('reopen_sitting', { p_sitting_id: id })),
    confirm: m(async () => {
      const r = await rpc<'CONFIRMED' | 'FINAL'>('confirm_sitting', { p_sitting_id: id });
      if (r === 'FINAL') sendAssessmentMail();
      return r;
    }),
  };
}

/** Saves the review as the recorder goes; the server checks the rules. */
export async function saveReview(sittingId: string, toolId: string, data: Partial<ReviewData> & { decision?: Decision | null }) {
  return rpc('save_validation_review', { p_sitting_id: sittingId, p_tool_id: toolId, p_data: data });
}

export function useOpenSitting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { committee_id: string; venue: string }) =>
      rpc<string>('open_sitting', { p_committee_id: a.committee_id, p_venue: a.venue }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['committees', 'mine'] }),
  });
}

export interface MinorCheck {
  id: string;
  label: string;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  mine: boolean;
  submitted_at: string;
  trainer: string | null;
  review: { id: string; comments: string[]; actions: string[]; due_on: string | null; marked_copy_path: string | null; marked_copy_name: string | null } | null;
  files: SittingFile[] | null;
  correction_round?: number;
  correction?: Correction | null;
}

export function useMinorChecks(committeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['committees', 'minor', committeeId],
    enabled,
    queryFn: async (): Promise<MinorCheck[]> => (await rpc<MinorCheck[]>('minor_checks', { p_committee_id: committeeId })) || [],
  });
}

export function useCheckMinor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { tool_id: string; outcome: 'PASSED' | 'RETURNED' | 'FULL'; note: string }) =>
      rpc('check_minor_corrections', { p_tool_id: a.tool_id, p_outcome: a.outcome, p_note: a.note }),
    onSuccess: (_d, a) => {
      if (a.outcome !== 'FULL') sendAssessmentMail();
      void qc.invalidateQueries({ queryKey: ['committees'] });
    },
  });
}


/** The validation report PDF, made on request. */
export async function fetchValidationReport(reviewId: string): Promise<Blob> {
  const { data: sess } = await supabase.auth.getSession();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/validation-report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sess?.session?.access_token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
    },
    body: JSON.stringify({ reviewId }),
  });
  if (!res.ok) {
    let msg = `Could not make the report (${res.status}).`;
    try { msg = (await res.json()).error || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res.blob();
}

export const validationReportFileName = (name: string) => `Validation report ${name.replace(/[^\w .-]+/g, '_')}.pdf`;

/** Downloads the validation report (PDF) of one review. */
export async function downloadValidationReport(reviewId: string, name: string) {
  const url = URL.createObjectURL(await fetchValidationReport(reviewId));
  const a = document.createElement('a');
  a.href = url;
  a.download = validationReportFileName(name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
