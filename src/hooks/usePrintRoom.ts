import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { TimetableMode } from '@/hooks/useAssessment';
import type { RoundTimetableRef } from '@/hooks/useEndorsement';
import type { AssessmentCategory, PaperKind } from '@/lib/assessment';
import { sendAssessmentMail } from '@/hooks/useSittings';
import { getLabelsPerPage, printPdf, type LabelsPerPage } from '@/lib/printPdf';
export type { LabelsPerPage };

// The print-room functions are newer than the generated types, hence the cast.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type PrintStatus = 'STORED' | 'ISSUED';
export interface PrintFile { kind: PaperKind; storage_path: string; file_name: string; pages: number | null; copies: number }
export interface PrintPaper {
  id: string;
  label: string;
  category: AssessmentCategory;
  end_of_session: boolean;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  level: number | null;
  department: string;
  candidates: number;
  special_printing: boolean;
  printing_notes: string | null;
  covers: string | null;
  trainer_id: string;
  trainer: string | null;
  administer_on: string | null;
  /** The day's slot (1 = the first), and its name with the time: "Morning (8:00)". */
  administer_slot: number | null;
  slot: string | null;
  section: string | null;
  approved_at: string | null;
  last_review_id: string | null;
  correction_round?: number;
  /** Formative round: the paper's number, 0 for End of Training Session. */
  round?: number;
  print_status: PrintStatus | null;
  issue_code: string | null;
  print_count: number;
  stored_at: string | null;
  stored_by_name: string | null;
  store_location: string | null;
  issued_at: string | null;
  issued_by_name: string | null;
  issued_to: string | null;
  issued_to_name: string | null;
  stand_in_reason: string | null;
  received_at: string | null;
  files: PrintFile[] | null;
}
export interface PrintDepartment { department: string; timetables: RoundTimetableRef[]; papers: PrintPaper[] }
/** A round of the formative schedule: its submitted papers, and how many are approved. */
export interface PrintRound { round_no: number; title: string; starts_on: string; ends_on: string; papers: number; approved: number }
export interface PrintRoom {
  rounds: PrintRound[];
  period: { id: string; timetable_mode: TimetableMode; status: string } | null;
  departments: PrintDepartment[];
}
export interface PrintLogEntry { id: string; action: string; reason: string | null; detail: Record<string, unknown>; actor_name: string | null; at: string }
export interface IssuedPaper {
  id: string; label: string; unit_code: string; unit_name: string | null; class_code: string; candidates: number;
  issue_code: string | null; administer_on: string | null; issued_at: string; issued_by_name: string | null;
  received_at: string | null; stand_in: boolean; trainer: string | null;
}

/** Sheets to print (one-sided); null when a file's page count is missing. */
export const sheetsOf = (p: Pick<PrintPaper, 'files'>) =>
  (p.files || []).reduce<number | null>((n, f) => (n !== null && f.pages ? n + f.pages * f.copies : null), 0);

const err = (e: { message: string } | null) => { if (e) throw new Error(e.message); };

export function usePrintRoom(year?: number, term?: string) {
  return useQuery({
    queryKey: ['print-room', year, term],
    enabled: !!year && !!term,
    queryFn: async (): Promise<PrintRoom> => {
      const { data, error } = await db.rpc('print_room', { p_year: year, p_term: term });
      err(error);
      // The candidate's tool first, then the guide, then the checklists.
      const order: PaperKind[] = ['CANDIDATE_TOOL', 'ASSESSOR_GUIDE', 'CHECKLIST'];
      for (const d of (data as PrintRoom).departments) {
        for (const p of d.papers) p.files?.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      }
      return data as PrintRoom;
    },
  });
}

function usePrintAction<T, R>(fn: (v: T) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['print-room'] }); void qc.invalidateQueries({ queryKey: ['print-log'] }); },
  });
}

export const useSetPaperDates = () => usePrintAction(async ({ ids, date }: { ids: string[]; date: string | null }) => {
  const { data, error } = await db.rpc('set_paper_dates', { p_tool_ids: ids, p_date: date });
  err(error);
  return data as number;
});

export const useRecordPrinting = () => usePrintAction(async ({ ids, location, reprintReason }: { ids: string[]; location?: string; reprintReason?: string }) => {
  const { data, error } = await db.rpc('record_paper_printing', { p_tool_ids: ids, p_location: location || null, p_reprint_reason: reprintReason || null });
  err(error);
  // First printings queue a "ready for collection" email to each trainer.
  if (!reprintReason) sendAssessmentMail();
  return data as { done: number; skipped: { tool: string; reason: string }[] };
});

export const useIssuePaper = () => usePrintAction(async ({ id, to, reason }: { id: string; to?: string | null; reason?: string }) => {
  const { error } = await db.rpc('issue_paper', { p_tool_id: id, p_to: to || null, p_reason: reason || null });
  err(error);
});

export const useUndoIssue = () => usePrintAction(async ({ id, reason }: { id: string; reason: string }) => {
  const { error } = await db.rpc('undo_paper_issue', { p_tool_id: id, p_reason: reason });
  err(error);
});

/** Staff of the paper's department who may collect in the trainer's place. */
export function useStandIns(toolId: string | null) {
  return useQuery({
    queryKey: ['paper-stand-ins', toolId],
    enabled: !!toolId,
    queryFn: async (): Promise<{ user_id: string; full_name: string }[]> => {
      const { data, error } = await db.rpc('paper_stand_ins', { p_tool_id: toolId });
      err(error);
      return data || [];
    },
  });
}

export function usePrintLog(toolId: string | null) {
  return useQuery({
    queryKey: ['print-log', toolId],
    enabled: !!toolId,
    queryFn: async (): Promise<PrintLogEntry[]> => {
      const { data, error } = await db.from('assessment_print_log').select('id, action, reason, detail, actor_name, at')
        .eq('tool_id', toolId).order('at', { ascending: false });
      err(error);
      return data || [];
    },
  });
}

/** Recorded each time the Assessment Officer opens or downloads a paper's file. */
export async function logPaperDownload(toolId: string, fileName: string) {
  await db.rpc('log_paper_download', { p_tool_id: toolId, p_file: fileName });
}

/** Prints envelope labels in the browser's print window. */
export async function printLabels(ids: string[], perPage: LabelsPerPage = getLabelsPerPage()) {
  await printPdf(await fetchPrintPdf('labels', ids, perPage));
}

/** The print list or the envelope labels (PDF) for the chosen papers. */
export async function fetchPrintPdf(kind: 'list' | 'labels', ids: string[], perPage: LabelsPerPage = 1): Promise<Blob> {
  const { data: s } = await supabase.auth.getSession();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/print-room`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${s.session?.access_token ?? ''}`,
    },
    body: JSON.stringify({ kind, ids, per_page: perPage, origin: window.location.origin }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Could not make the ${kind === 'labels' ? 'envelope labels' : 'print list'} (${res.status}).`);
  }
  return res.blob();
}

/** Saves a PDF to this computer. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A paper's file from the vault, to print. */
export async function fetchPaperFile(path: string): Promise<ArrayBuffer> {
  const { data, error } = await supabase.storage.from('assessment-vault').download(path);
  if (error || !data) throw new Error(error?.message || 'Could not get the file.');
  return data.arrayBuffer();
}

/** Days and slots for papers ({ id, date, slot }; a null date clears both). */
export interface DayPick { id: string; date: string | null; slot: number | null }
export function usePlanDays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items: DayPick[]) => {
      const { data, error } = await db.rpc('plan_paper_days', { p_items: items });
      err(error);
      return data as number;
    },
    onSuccess: () => {
      for (const k of ['print-room', 'print-log', 'round-plan', 'timetables', 'formative-attention', 'assessment-tools']) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });
}

/** Papers issued to me (as trainer or stand-in), to confirm I received them. */
export function useMyIssuedPapers() {
  return useQuery({
    queryKey: ['my-issued-papers'],
    queryFn: async (): Promise<IssuedPaper[]> => {
      const { data, error } = await db.rpc('my_issued_papers');
      err(error);
      return (data || []) as IssuedPaper[];
    },
    staleTime: 30_000,
  });
}

export function useConfirmReceived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.rpc('confirm_paper_received', { p_tool_id: id });
      err(error);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['my-issued-papers'] }); void qc.invalidateQueries({ queryKey: ['assessment-tools'] }); },
  });
}
