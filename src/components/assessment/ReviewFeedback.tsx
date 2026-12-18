import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, Loader2, MessageSquareText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { PaperFiles } from '@/components/assessment/PaperFiles';
import { downloadValidationReport } from '@/hooks/useSittings';
import { decisionLabel, type Decision } from '@/lib/validation';
import { cn } from '@/lib/utils';
import { useWording } from '@/hooks/useAssessment';

// The review tables are newer than the generated types, hence the cast.
const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Feedback {
  id: string;
  decision: Decision | null;
  comments: string[];
  actions: string[];
  due_on: string | null;
  marked_copy_path: string | null;
  marked_copy_name: string | null;
  sitting: { held_on: string; venue: string } | null;
}
interface Followup { outcome: 'PASSED' | 'RETURNED' | 'FULL'; note: string | null; checked_by_name: string | null; checked_at: string }
interface Endorsement { review_id: string | null; stage: 'HOD' | 'IQA' | 'DP'; action: 'ENDORSED' | 'RETURNED'; reason: string | null; acted_by_name: string | null; acted_at: string }

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** What the validation committee decided on a trainer's paper, with its report. */
export function ReviewFeedback({ toolId, reviewId, label, status }: { toolId: string; reviewId: string; label: string; status: string }) {
  const { wording } = useWording();
  const [busy, setBusy] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['assessment-review', reviewId],
    queryFn: async () => {
      const [r, f, e] = await Promise.all([
        db.from('validation_reviews').select('id, decision, comments, actions, due_on, marked_copy_path, marked_copy_name, sitting:validation_sittings(held_on, venue)')
          .eq('id', reviewId).maybeSingle(),
        db.from('validation_followups').select('outcome, note, checked_by_name, checked_at').eq('tool_id', toolId)
          .order('checked_at', { ascending: false }).limit(1),
        db.from('assessment_endorsements').select('review_id, stage, action, reason, acted_by_name, acted_at').eq('tool_id', toolId)
          .order('acted_at', { ascending: false }).limit(1),
      ]);
      if (r.error) throw r.error;
      return { review: r.data as Feedback | null, followup: ((f.data || [])[0] ?? null) as Followup | null,
               endorsement: ((e.data || [])[0] ?? null) as Endorsement | null };
    },
  });
  if (isLoading) return <div className="flex justify-center py-2"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;
  const r = data?.review;
  if (!r) return null;
  const f = data?.followup;
  const returned = status === 'RETURNED';
  // Sent back during endorsement (after the committee passed it).
  const sentBack = returned && data?.endorsement?.action === 'RETURNED' && data.endorsement.review_id === reviewId ? data.endorsement : null;

  return (
    <div className={cn('space-y-2 rounded-md border p-3 text-sm', returned ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30' : 'bg-muted/40')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          <MessageSquareText className="h-4 w-4" />
          Validation: {decisionLabel(r.decision)}{r.sitting ? ` · ${day(r.sitting.held_on)}` : ''}
        </p>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await downloadValidationReport(r.id, label); }
          catch (e) { toast({ title: 'No report', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
          finally { setBusy(false); }
        }}>{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileDown className="mr-1 h-4 w-4" />}Report</Button>
      </div>
      {sentBack && (
        <p className="rounded bg-background p-2">
          <span className="font-medium">Sent back by the {wording[sentBack.stage].office}{sentBack.acted_by_name ? ` (${sentBack.acted_by_name})` : ''}, {day(sentBack.acted_at)}:</span> {sentBack.reason}
        </p>
      )}
      {f && f.outcome === 'RETURNED' && returned && (
        <p className="rounded bg-background p-2"><span className="font-medium">Still to correct ({f.checked_by_name || 'Chair or Secretary'}, {day(f.checked_at)}):</span> {f.note}</p>
      )}
      {r.comments.length > 0 && (
        <div><p className="font-medium">Comments</p><ul className="list-disc pl-5">{r.comments.map((c, i) => <li key={i}>{c}</li>)}</ul></div>
      )}
      {r.actions.length > 0 && (
        <div>
          <p className="font-medium">To do{r.due_on ? ` by ${day(r.due_on)}` : ''}</p>
          <ol className="list-decimal pl-5">{r.actions.map((a, i) => <li key={i}>{a}</li>)}</ol>
        </div>
      )}
      {r.marked_copy_path && <PaperFiles files={[{ storage_path: r.marked_copy_path, file_name: r.marked_copy_name || 'marked copy', label: 'Marked copy' }]} title={label} />}
      {returned && (
        <p className="text-muted-foreground">
          {sentBack
            ? 'Correct the papers and submit again. The validation committee validates them again in full.'
            : r.decision === 'MINOR'
            ? 'Replace the papers with the corrected ones and submit again. The Chair or Secretary checks the corrections; no new sitting is needed.'
            : 'Rework the papers and submit again. The committee validates them again at its next sitting.'}
        </p>
      )}
    </div>
  );
}
