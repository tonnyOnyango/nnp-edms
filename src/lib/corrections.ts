// Corrections: a returned formative paper and its way back (migration 20270107090000).
import type { Decision } from '@/lib/validation';

export type CorrectionSource = 'MINOR' | 'SIGNIFICANT' | 'MINOR_AGAIN' | 'SENT_BACK';
export interface CorrectionItem { action: string; done?: boolean; note?: string | null }
export interface Correction {
  round: number;
  source: CorrectionSource;
  returned_by: string | null;
  reason: string | null;
  items: CorrectionItem[];
  returned_at: string;
  resubmitted_at: string | null;
  outcome: 'PASSED' | 'RETURNED' | null;
  review: { id: string; decision: Decision | null; comments: string[]; actions: string[]; due_on: string | null; held_on: string | null } | null;
}
/** Items answered No / Not met at the sitting that returned the paper, reopened at the next one. */
export interface Flagged { documents?: string[]; checklist?: string[]; dimensions?: string[] }

export const flaggedCount = (f: Flagged | null | undefined) =>
  (f?.documents?.length ?? 0) + (f?.checklist?.length ?? 0) + (f?.dimensions?.length ?? 0);

export function sourceLabel(c: Pick<Correction, 'source' | 'returned_by'>): string {
  switch (c.source) {
    case 'MINOR': return 'Minor change asked by the validation committee';
    case 'SIGNIFICANT': return 'Significant change asked by the validation committee';
    case 'MINOR_AGAIN': return 'Returned again after the check of minor corrections';
    case 'SENT_BACK': return `Sent back by the ${c.returned_by || 'approver'}: validated again in full`;
  }
}
