import { supabase } from '@/integrations/supabase/client';

/** Most documents in one ZIP (keep in step with MAX_DOCS_PER_ZIP in supabase/functions/_shared/archiveZip.ts). */
export const MAX_DOCS_PER_ZIP = 300;

export interface ArchiveSummaryRow {
  department: string;
  trainer_id: string;
  trainer_name: string;
  pf_number: string | null;
  section: string | null;
  documents: number;
}

export interface ArchivePart {
  department: string;
  /** null = every trainer of the department (the whole department fits in one ZIP). */
  trainerIds: string[] | null;
  documents: number;
  trainers: number;
  /** e.g. "Part 2 of 3"; empty when the department is one ZIP. */
  label: string;
}

/**
 * Splits a download into ZIPs of at most MAX_DOCS_PER_ZIP documents: one per
 * department, and big departments by trainer (a trainer is never split).
 */
export function planParts(rows: ArchiveSummaryRow[]): ArchivePart[] {
  const byDept = new Map<string, ArchiveSummaryRow[]>();
  for (const r of rows) byDept.set(r.department, [...(byDept.get(r.department) || []), r]);
  const parts: ArchivePart[] = [];
  for (const [department, list] of byDept) {
    const total = list.reduce((n, r) => n + Number(r.documents), 0);
    if (total <= MAX_DOCS_PER_ZIP) {
      parts.push({ department, trainerIds: null, documents: total, trainers: list.length, label: '' });
      continue;
    }
    const groups: ArchiveSummaryRow[][] = [];
    let cur: ArchiveSummaryRow[] = [];
    let n = 0;
    for (const r of list) {
      const c = Number(r.documents);
      if (cur.length && n + c > MAX_DOCS_PER_ZIP) { groups.push(cur); cur = []; n = 0; }
      cur.push(r); n += c;
    }
    if (cur.length) groups.push(cur);
    groups.forEach((g, i) => parts.push({
      department,
      trainerIds: g.map((r) => r.trainer_id),
      documents: g.reduce((s, r) => s + Number(r.documents), 0),
      trainers: g.length,
      label: `Part ${i + 1} of ${groups.length}`,
    }));
  }
  return parts;
}

/**
 * Asks the server for a one-time link and hands it to the browser's own
 * download manager, which saves the ZIP straight to disk.
 */
export async function startArchiveDownload(input: {
  year: number; term: string; department: string; trainerIds: string[] | null; partLabel?: string;
}): Promise<void> {
  const { data, error } = await supabase.functions.invoke('archive-download', { body: input });
  const serverError = (data as { error?: string } | null)?.error;
  if (error || serverError) {
    let message = serverError || error?.message || 'Download failed';
    // supabase-js puts the server's JSON in error.context for non-2xx answers.
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === 'function') {
      try { message = (await ctx.json()).error || message; } catch { /* not JSON */ }
    }
    throw new Error(message);
  }
  const ticket = (data as { ticket?: string }).ticket;
  if (!ticket) throw new Error('The server did not return a download link');
  const base = import.meta.env.VITE_SUPABASE_URL as string;
  // A hidden link: the response is a file (Content-Disposition: attachment),
  // so the page stays where it is and the download appears in the browser.
  const a = document.createElement('a');
  a.href = `${base}/functions/v1/archive-download?ticket=${encodeURIComponent(ticket)}`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
