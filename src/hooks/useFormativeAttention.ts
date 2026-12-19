// What needs the signed-in person's attention in the formative workflow, for
// the role they are using, plus their validation-committee work. Worked out by
// the database (formative_attention); refreshed every minute and on focus.

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

// Newer than the generated types, hence the cast.
const db = supabase as unknown as { rpc: (f: string, a?: object) => PromiseLike<{ data: unknown; error: { message: string } | null }> };

export type AttentionTone = 'action' | 'info' | 'done';
export interface FormativeAttentionItem {
  key: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  /** The page to open; null when there is none. */
  to: string | null;
  count: number;
  rows: { label: string; sub: string }[];
  /** Files to download straight from the card (a round's department timetables). */
  files?: { label: string; path: string; name: string }[];
}

export function useFormativeAttention() {
  const { user, activeRole } = useAuth();
  return useQuery({
    queryKey: ['formative-attention', user?.id, activeRole],
    enabled: !!user,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await db.rpc('formative_attention', { p_role: activeRole });
      if (error) throw new Error(error.message);
      return (Array.isArray(data) ? data : []) as FormativeAttentionItem[];
    },
  });
}

/** The menu item an attention link belongs under, for the count badges. */
function menuPath(to: string) {
  if (to === '/assessments/timetables') return to;
  if (to.startsWith('/committee')) return '/committee';
  if (to === '/assessments/received') return '/assessments/mine';
  return to;
}

/** Badge counts per menu path: only things the person has to do. */
export function formativeBadges(items: FormativeAttentionItem[] | undefined) {
  const out: Record<string, number> = {};
  for (const it of items || []) {
    if (it.tone !== 'action' || !it.to) continue;
    const p = menuPath(it.to);
    out[p] = (out[p] || 0) + it.count;
  }
  return out;
}
