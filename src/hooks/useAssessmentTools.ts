import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PDFDocument } from 'pdf-lib';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { AssessmentCategory, PaperKind, ToolStatus, UnitType } from '@/lib/assessment';

// The assessment tables are newer than the generated types, hence the casts.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export const VAULT = 'assessment-vault';
/** A reference the in-app PDF viewer understands (bucket + path). */
export const vaultRef = (path: string) => `https://vault.local/storage/v1/object/${VAULT}/${path}`;

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const isWordFile = (name: string) => /\.docx$/i.test(name);
export const isPaperFile = (name: string) => /\.(pdf|docx)$/i.test(name);
/** New and replaced formative papers are PDFs (they print from the browser). */
export const isPdfFile = (name: string) => /\.pdf$/i.test(name);

/** A short-lived link to download a paper from the vault (Word files can't be shown in the app). */
export async function vaultDownloadUrl(path: string, fileName: string): Promise<string> {
  const { data, error } = await supabase.storage.from(VAULT).createSignedUrl(path, 300, { download: fileName });
  if (error || !data?.signedUrl) throw new Error(error?.message || 'Could not get the file.');
  return data.signedUrl;
}

export interface ToolPaper {
  id: string;
  kind: PaperKind;
  storage_path: string;
  file_name: string;
  size_bytes: number | null;
  pages: number | null;
  copies: number;
  version: number;
  updated_at: string;
}

export interface AssessmentTool {
  id: string;
  unit_config_id: string | null;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  unit_type: UnitType;
  level: number;
  session_year: number;
  session_term: string;
  category: AssessmentCategory;
  code: 'FO' | 'FT' | 'FP';
  number: number;
  covers: string | null;
  special_printing: boolean;
  printing_notes: string | null;
  end_of_session: boolean;
  administer_on: string | null;
  /** The day's slot the HOD gave it (1 = the first). */
  administer_slot?: number | null;
  candidates: number;
  status: ToolStatus;
  review_mode: 'FULL' | 'MINOR_CHECK';
  last_review_id: string | null;
  /** How many times it came back corrected (0: never returned). */
  correction_round?: number;
  /** In the print room: printed, sealed and stored, then issued on the day. */
  print_status?: 'STORED' | 'ISSUED' | null;
  received_at?: string | null;
  submitted_at: string | null;
  created_at: string;
  papers: ToolPaper[];
}

export const toolLabel = (t: Pick<AssessmentTool, 'code' | 'number'>) => `${t.code}${t.number}`;

/** The signed-in trainer's tools for a term, with their papers. */
export function useMyAssessmentTools(year?: number, term?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['assessment-tools', 'mine', user?.id, year, term],
    enabled: !!user && !!year && !!term,
    queryFn: async (): Promise<AssessmentTool[]> => {
      const { data, error } = await db.from('assessment_tools')
        .select('*, papers:assessment_tool_files(*)')
        .eq('trainer_id', user!.id).eq('session_year', year).eq('session_term', term)
        .order('code').order('number');
      if (error) throw error;
      return (data || []) as AssessmentTool[];
    },
  });
}

/**
 * The page count Word saved in a .docx file (docProps/app.xml), or null when
 * the file has none (some other programs don't write it). Reads the zip
 * directly so no extra library is needed.
 */
async function docxPageCount(file: File): Promise<number | null> {
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer);
    // End of central directory record: the last 0x06054b50 signature.
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const entries = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    for (let n = 0; n < entries && p + 46 <= buf.length; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) return null;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
      if (name === 'docProps/app.xml') {
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        const raw = buf.subarray(start, start + csize);
        let xml: string;
        if (method === 0) xml = new TextDecoder().decode(raw);
        else if (method === 8 && typeof DecompressionStream !== 'undefined') {
          const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          xml = await new Response(stream).text();
        } else return null;
        const m = xml.match(/<Pages>(\d+)<\/Pages>/);
        const pages = m ? Number(m[1]) : 0;
        return pages > 0 ? pages : null;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } catch {
    return null;
  }
}

/** Pages in a PDF, or the page count Word saved in a .docx; null when it can't be read. */
export async function paperPageCount(file: File): Promise<number | null> {
  if (isWordFile(file.name)) return docxPageCount(file);
  if (!/\.pdf$/i.test(file.name)) return null;
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

export interface PaperInput {
  kind: PaperKind;
  copies: number;
  /** A new file to attach or replace with; leave out to keep the current one. */
  file?: File | null;
  pages?: number | null;
}

export interface SaveToolInput {
  id?: string;
  unit_config_id: string;
  category: AssessmentCategory;
  covers: string;
  special_printing: boolean;
  printing_notes: string;
  candidates: number;
  /** End of Training Session paper (only when the term allows it). */
  end_of_session?: boolean;
  papers: PaperInput[];
  submit: boolean;
}

/**
 * Creates or updates a tool, uploads its papers to the vault and, when asked,
 * submits it. A new tool is saved as a draft first, so a failed upload leaves
 * a draft the trainer can finish rather than losing what was typed.
 */
export function useSaveAssessmentTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveToolInput): Promise<AssessmentTool> => {
      let id = input.id;
      const fields = {
        covers: input.covers, candidates: input.candidates,
        special_printing: input.special_printing, printing_notes: input.special_printing ? input.printing_notes : null,
        ...(input.end_of_session === undefined ? {} : { end_of_session: input.end_of_session }),
      };
      if (!id) {
        const { data, error } = await db.from('assessment_tools')
          .insert({ unit_config_id: input.unit_config_id, category: input.category, trainer_id: (await supabase.auth.getUser()).data.user?.id, ...fields })
          .select('id').single();
        if (error) throw error;
        id = data.id as string;
      } else {
        const { data, error } = await db.from('assessment_tools').update(fields).eq('id', id).select('id');
        if (error) throw error;
        if (!data?.length) throw new Error('This assessment can no longer be changed.');
      }

      for (const p of input.papers) {
        if (p.file) {
          const word = isWordFile(p.file.name);
          const path = `${id}/${p.kind.toLowerCase()}-${Date.now()}.${word ? 'docx' : 'pdf'}`;
          const up = await supabase.storage.from(VAULT).upload(path, p.file, { contentType: word ? DOCX_TYPE : 'application/pdf', upsert: false });
          if (up.error) throw new Error(`Could not upload the ${p.file.name}: ${up.error.message}`);
          const { error } = await db.from('assessment_tool_files').upsert({
            tool_id: id, kind: p.kind, storage_path: path, file_name: p.file.name,
            size_bytes: p.file.size, pages: p.pages ?? null, copies: p.copies,
          }, { onConflict: 'tool_id,kind' });
          if (error) throw error;
        } else {
          const { error } = await db.from('assessment_tool_files').update({ copies: p.copies, pages: p.pages ?? null }).eq('tool_id', id).eq('kind', p.kind);
          if (error) throw error;
        }
      }

      if (input.submit) {
        const { error } = await db.rpc('submit_assessment_tool', { p_tool_id: id });
        if (error) throw error;
      }
      const { data, error } = await db.from('assessment_tools').select('*, papers:assessment_tool_files(*)').eq('id', id).single();
      if (error) throw error;
      return data as AssessmentTool;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['assessment-tools'] }),
  });
}

/**
 * Submits every draft that is ready, one by one: a draft missing a paper, a
 * page count or its unit documents stays a draft and comes back with the reason.
 */
export function useSubmitDrafts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (drafts: Pick<AssessmentTool, 'id' | 'code' | 'number' | 'unit_code' | 'class_code'>[]) => {
      const done: string[] = [];
      const kept: { label: string; reason: string }[] = [];
      for (const t of drafts) {
        const label = `${toolLabel(t)} · ${t.unit_code} · ${t.class_code}`;
        const { error } = await db.rpc('submit_assessment_tool', { p_tool_id: t.id });
        if (error) kept.push({ label, reason: String(error.message) });
        else done.push(label);
      }
      return { done, kept };
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['assessment-tools'] }); void qc.invalidateQueries({ queryKey: ['formative-attention'] }); },
  });
}

/** Deletes a draft and its papers. Submitted tools cannot be withdrawn. */
export function useDeleteDraftTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (tool: AssessmentTool) => {
      const { data: files } = await supabase.storage.from(VAULT).list(tool.id, { limit: 100 });
      if (files?.length) await supabase.storage.from(VAULT).remove(files.map((f) => `${tool.id}/${f.name}`));
      const { data, error } = await db.from('assessment_tools').delete().eq('id', tool.id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Only drafts can be deleted. This assessment is already submitted.');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['assessment-tools'] }),
  });
}
