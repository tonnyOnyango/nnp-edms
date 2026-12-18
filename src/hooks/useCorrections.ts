import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { CorrectionItem, CorrectionSource } from '@/lib/corrections';

const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface OpenCorrection { id: string; round: number; source: CorrectionSource; returned_by: string | null; reason: string | null; items: CorrectionItem[] }

/** The correction round a returned paper is in: what to correct, and what the trainer has ticked so far. */
export function useOpenCorrection(toolId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ['correction', toolId],
    enabled: !!toolId && enabled,
    queryFn: async (): Promise<OpenCorrection | null> => {
      const { data, error } = await db.from('assessment_corrections')
        .select('id, round, source, returned_by, reason, items').eq('tool_id', toolId).is('outcome', null)
        .order('round', { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });
}

/** Saves the trainer's ticks (and short notes) on the open correction round. */
export async function tickCorrections(toolId: string, items: CorrectionItem[]) {
  const { error } = await db.rpc('tick_corrections', { p_tool_id: toolId, p_items: items.map((i) => ({ done: !!i.done, note: i.note || null })) });
  if (error) throw error;
}
