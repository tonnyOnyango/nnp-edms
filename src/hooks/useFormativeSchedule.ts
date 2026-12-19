// The training session's formative schedule (rounds and their dates, papers due
// date, approved memo) and the department timetables, one per round.
// A paper's round is its number (FT1, FO1, FP1 = Formative 1); End of Training
// Session papers are round 0, listed last.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { DaySlot, TimetableMode } from '@/hooks/useAssessment';
import { TIMETABLES } from '@/hooks/useEndorsement';
import { sendAssessmentMail } from '@/hooks/useSittings';

// Newer than the generated types, hence the cast.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const EOTS_ROUND = 0;
export const roundTitle = (n: number) => (n === EOTS_ROUND ? 'End of Training Session' : `Formative ${n}`);
export const roundOrder = (n: number) => (n === EOTS_ROUND ? 1000 : n);
export const paperRound = (p: { end_of_session: boolean; number?: number; label?: string }) =>
  p.end_of_session ? EOTS_ROUND : p.number ?? Number(String(p.label ?? '').match(/(\d+)$/)?.[1] ?? 0);

export interface Round { id?: string; round_no: number; title?: string; starts_on: string; ends_on: string }
export interface RoundTimetable { round_no: number; storage_path: string; file_name: string; uploaded_at: string; uploaded_by: string | null }
export interface TimetablesOverview {
  period: {
    id: string; title: string; timetable_mode: TimetableMode; papers_due_on: string | null; reminder_days: number;
    schedule_path: string | null; schedule_file_name: string | null; schedule_uploaded_at: string | null; schedule_uploaded_by: string | null;
    published_at: string | null; published_by: string | null;
  } | null;
  can_manage: boolean;
  rounds: Round[];
  departments: { department: string; can_upload: boolean; papers: Record<string, number>; timetables: RoundTimetable[] }[];
}

/** "Mon 2 Feb" (with the year when asked). */
export const shortDay = (iso: string | null | undefined, year = false) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }) : '';
export const roundDates = (r: Pick<Round, 'starts_on' | 'ends_on'>) => `${shortDay(r.starts_on)} to ${shortDay(r.ends_on, true)}`;

export function useTimetablesOverview(year?: number, term?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['timetables', user?.id, year, term],
    enabled: !!user && !!year && !!term,
    queryFn: async (): Promise<TimetablesOverview> => {
      const { data, error } = await db.rpc('timetables_overview', { p_year: year, p_term: term });
      if (error) throw new Error(error.message);
      return data as TimetablesOverview;
    },
  });
}

/** The rounds of one period, for the Assessment Officer's schedule editor. */
export function usePeriodRounds(periodId?: string) {
  return useQuery({
    queryKey: ['assessment-rounds', periodId],
    enabled: !!periodId,
    queryFn: async (): Promise<Round[]> => {
      const { data, error } = await db.from('assessment_rounds').select('id, round_no, starts_on, ends_on').eq('period_id', periodId);
      if (error) throw new Error(error.message);
      return ((data || []) as Round[]).sort((a, b) => roundOrder(a.round_no) - roundOrder(b.round_no));
    },
  });
}

const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of ['assessment-rounds', 'assessment-periods', 'timetables', 'formative-attention', 'print-room', 'endorsement']) {
    void qc.invalidateQueries({ queryKey: [k] });
  }
};

/** Saves the rounds as listed: new ones added, changed dates saved, removed ones deleted. */
export function useSaveRounds() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { periodId: string; rounds: Round[]; before: Round[] }) => {
      for (const r of a.rounds) {
        if (!r.starts_on || !r.ends_on) throw new Error(`Give ${roundTitle(r.round_no)} its start and end dates.`);
        if (r.ends_on < r.starts_on) throw new Error(`${roundTitle(r.round_no)} ends before it starts.`);
      }
      const gone = a.before.filter((b) => !a.rounds.some((r) => r.round_no === b.round_no));
      if (gone.length) {
        const { error } = await db.from('assessment_rounds').delete().in('id', gone.map((g) => g.id));
        if (error) throw new Error(error.message);
      }
      const rows = a.rounds.map((r) => ({ period_id: a.periodId, round_no: r.round_no, starts_on: r.starts_on, ends_on: r.ends_on }));
      if (rows.length) {
        const { error } = await db.from('assessment_rounds').upsert(rows, { onConflict: 'period_id,round_no' });
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: () => invalidate(qc),
  });
}

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const extOf = (name: string) => (name.match(/\.(pdf|docx|xlsx)$/i)?.[1] || '').toLowerCase();

async function putFile(uid: string, file: File, prefix: string, pdfOnly = false) {
  const ext = extOf(file.name);
  if (!ext || (pdfOnly && ext !== 'pdf')) throw new Error(pdfOnly ? 'Attach the memo as a PDF.' : 'Attach a PDF, Word (.docx) or Excel (.xlsx) file.');
  if (file.size > 25 * 1024 * 1024) throw new Error('The file can be up to 25 MB.');
  const path = `${uid}/${prefix}-${Date.now()}.${ext}`;
  const up = await supabase.storage.from(TIMETABLES).upload(path, file, { contentType: TYPES[ext], upsert: false });
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** The approved schedule memo (PDF); null file removes it. */
export function useSetScheduleMemo() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (a: { periodId: string; file: File | null }) => {
      const path = a.file ? await putFile(user!.id, a.file, 'schedule', true) : null;
      const { error } = await db.rpc('set_schedule_memo', { p_period: a.periodId, p_path: path, p_file_name: a.file?.name ?? null });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => invalidate(qc),
  });
}

export function usePublishSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) => {
      const { data, error } = await db.rpc('publish_formative_schedule', { p_period: periodId });
      if (error) throw new Error(error.message);
      sendAssessmentMail();
      return data as number;
    },
    onSuccess: () => invalidate(qc),
  });
}

/** One department's timetable for one round (HOD, Assessment Officer or system admin). */
export function useUploadRoundTimetable() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (a: { department: string; year: number; term: string; round: number; file: File }) => {
      const path = await putFile(user!.id, a.file, `${a.year}-${a.term}-r${a.round}`);
      const { error } = await db.rpc('set_assessment_timetable', {
        p_department: a.department, p_year: a.year, p_term: a.term, p_round: a.round, p_path: path, p_file_name: a.file.name,
      });
      if (error) throw new Error(error.message);
      sendAssessmentMail();
    },
    onSuccess: () => invalidate(qc),
  });
}

/** Downloads a timetable or the schedule memo through a short-lived link. */
export async function downloadStored(path: string, name: string) {
  const { data, error } = await supabase.storage.from(TIMETABLES).createSignedUrl(path, 300, { download: name });
  if (error || !data?.signedUrl) throw new Error(error?.message || 'Could not get the file.');
  window.location.assign(data.signedUrl);
}

/** The day's slots (Assessment Officer or system admin). */
export function useSetSlots() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (slots: DaySlot[]) => {
      const { error } = await db.rpc('set_assessment_slots', { p_slots: slots });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['assessment-settings'] }); invalidate(qc); },
  });
}

export interface PlanPaper {
  id: string; label: string; category: string; end_of_session: boolean; unit_code: string; unit_name: string | null;
  class_code: string; section: string | null; candidates: number; trainer_id: string; trainer: string | null;
  status: string; print_status: 'STORED' | 'ISSUED' | null;
  administer_on: string | null; administer_slot: number | null; planned_at: string | null;
}
export interface RoundPlan {
  department: string;
  round: Round & { title: string };
  slots: DaySlot[];
  is_officer: boolean;
  timetable: { storage_path: string; file_name: string; uploaded_at: string; uploaded_by: string | null; generated: boolean } | null;
  papers: PlanPaper[];
}

/** One department's papers for one round, to give each a day and slot. */
export function useRoundPlan(a: { department: string; year: number; term: string; round: number } | null) {
  return useQuery({
    queryKey: ['round-plan', a?.department, a?.year, a?.term, a?.round],
    enabled: !!a,
    queryFn: async (): Promise<RoundPlan> => {
      const { data, error } = await db.rpc('department_round_plan', { p_department: a!.department, p_year: a!.year, p_term: a!.term, p_round: a!.round });
      if (error) throw new Error(error.message);
      return data as RoundPlan;
    },
  });
}

/** The department timetable made from the plan: shown (save false) or stored as the round's timetable. */
export async function makeTimetable(a: { department: string; year: number; term: string; round: number; save: boolean }) {
  const { data: s } = await supabase.auth.getSession();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/formative-timetable`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${s.session?.access_token ?? ''}`,
    },
    body: JSON.stringify(a),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Could not make the timetable (${res.status}).`);
  }
  if (!a.save) return { pdf: await res.blob() };
  if (a.save) sendAssessmentMail();
  return (await res.json()) as { ok: true; file_name: string; papers: number; without_day: number };
}

export function useMakeTimetable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { department: string; year: number; term: string; round: number }) =>
      makeTimetable({ ...a, save: true }) as Promise<{ ok: true; file_name: string; papers: number; without_day: number }>,
    onSuccess: () => { invalidate(qc); void qc.invalidateQueries({ queryKey: ['round-plan'] }); },
  });
}
