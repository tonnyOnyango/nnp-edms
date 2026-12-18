import { CheckCircle2, CircleDashed, RotateCcw } from 'lucide-react';
import { decisionLabel } from '@/lib/validation';
import { sourceLabel, type Correction } from '@/lib/corrections';

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Why a paper was returned, and what the trainer says they corrected. */
export function CorrectionPanel({ c, flagged }: { c: Correction; flagged?: number }) {
  return (
    <div className="space-y-2 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
      <p className="flex flex-wrap items-center gap-2 font-semibold text-amber-900 dark:text-amber-100">
        <RotateCcw className="h-4 w-4" />Correction {c.round}: back from the trainer{c.resubmitted_at ? ` on ${day(c.resubmitted_at)}` : ''}
      </p>
      <p className="text-muted-foreground">
        {sourceLabel(c)}{c.review?.held_on ? ` (sitting of ${day(c.review.held_on)})` : ''}{c.review?.decision ? ` · ${decisionLabel(c.review.decision)}` : ''}.
        {flagged ? ` Only the ${flagged} item${flagged === 1 ? '' : 's'} answered No or Not met last time ${flagged === 1 ? 'is' : 'are'} open again, highlighted below; the other answers are carried over.` : ''}
      </p>
      {c.reason && c.source === 'SENT_BACK' && <p><span className="font-medium">Reason:</span> {c.reason}</p>}
      {!!c.review?.comments?.length && (
        <div>
          <p className="font-medium">Comments last time</p>
          <ul className="list-disc space-y-0.5 pl-5">{c.review.comments.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      )}
      {c.items.length > 0 && (
        <div>
          <p className="font-medium">Corrections asked, as ticked by the trainer</p>
          <ul className="space-y-1">
            {c.items.map((it, i) => (
              <li key={i} className="flex items-start gap-2">
                {it.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Done" /> : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Not ticked" />}
                <span>{it.action}{it.note ? <span className="block text-muted-foreground">Trainer: {it.note}</span> : null}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
