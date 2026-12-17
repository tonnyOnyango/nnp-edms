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
  administer_on: string;
  candidates: number;
  status: ToolStatus;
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

/** Number of pages in a PDF, or null for Word files or when it can't be read. */
export async function pdfPageCount(file: File): Promise<number | null> {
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
  administer_on: string;
  candidates: number;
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
      const fields = { covers: input.covers, administer_on: input.administer_on, candidates: input.candidates };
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
          const { error } = await db.from('assessment_tool_files').update({ copies: p.copies }).eq('tool_id', id).eq('kind', p.kind);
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
