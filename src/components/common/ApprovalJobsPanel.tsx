// Progress of the approver's background signing jobs, shown above their queue.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Loader2, CheckCircle2, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { toast } from 'sonner';
import {
  useMyApprovalJobs, useApprovalJobAction, useApprovalJobProblems,
  type ApprovalJob, type BulkTarget,
} from '@/hooks/useBulkApproval';

export function ApprovalJobsPanel({ targets }: { targets: BulkTarget[] }) {
  const { data: jobs } = useMyApprovalJobs(targets);
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('edms-hidden-jobs') || '[]')); } catch { return new Set(); }
  });
  const qc = useQueryClient();

  // Refresh the queue as documents get signed in the background.
  const doneTotal = (jobs || []).reduce((n, j) => n + j.progress.done + j.progress.skipped, 0);
  const last = useRef(doneTotal);
  useEffect(() => {
    if (doneTotal !== last.current) {
      last.current = doneTotal;
      qc.invalidateQueries({ queryKey: ['documents'] });
    }
  }, [doneTotal, qc]);

  const visible = (jobs || []).filter((j) => !hidden.has(j.id));
  if (!visible.length) return null;

  const hide = (id: string) => {
    const next = new Set(hidden).add(id);
    setHidden(next);
    try { localStorage.setItem('edms-hidden-jobs', JSON.stringify(Array.from(next).slice(-50))); } catch { /* ignore */ }
  };

  return (
    <div className="space-y-2" aria-live="polite">
      {visible.map((j) => <JobCard key={j.id} job={j} onHide={() => hide(j.id)} />)}
    </div>
  );
}

function JobCard({ job, onHide }: { job: ApprovalJob; onHide: () => void }) {
  const act = useApprovalJobAction();
  const [open, setOpen] = useState(false);
  const p = job.progress;
  const active = job.state === 'QUEUED' || job.state === 'RUNNING';
  const finished = p.done + p.failed + p.skipped;
  const pct = job.total ? Math.round((finished / job.total) * 100) : 0;
  const problems = p.failed + p.skipped;

  const run = (action: 'cancel' | 'retry') =>
    act.mutate({ action, jobId: job.id }, {
      onSuccess: () => toast.success(action === 'cancel' ? 'Stopped. Documents not yet signed stay in your queue.' : 'Retrying the failed documents'),
      onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not do that'),
    });

  return (
    <Card className={active ? 'border-primary/40' : ''}>
      <CardContent className="p-3 sm:p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {active ? <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
              : problems ? <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              : <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
            <p className="text-sm font-medium truncate">
              {active ? 'Signing in the background' : job.state === 'CANCELLED' ? 'Stopped' : 'Signing finished'}
              {job.label ? ` · ${job.label}` : ''}
            </p>
          </div>
          <div className="flex gap-1">
            {active && (
              <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => run('cancel')}>Stop</Button>
            )}
            {!active && p.failed > 0 && (
              <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => run('retry')}>Retry failed ({p.failed})</Button>
            )}
            {!active && <Button size="sm" variant="ghost" onClick={onHide}>Dismiss</Button>}
          </div>
        </div>
        <Progress value={pct} aria-label="Signing progress" />
        <p className="text-sm text-muted-foreground">
          {p.done} of {job.total} signed
          {p.failed ? ` · ${p.failed} failed` : ''}
          {p.skipped ? ` · ${p.skipped} skipped` : ''}
          {active ? ' · you can leave this page; signing carries on' : ''}
        </p>
        {problems > 0 && (
          <button type="button" className="text-sm text-primary inline-flex items-center gap-1 hover:underline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />} Documents that need attention
          </button>
        )}
        {open && <Problems jobId={job.id} />}
      </CardContent>
    </Card>
  );
}

function Problems({ jobId }: { jobId: string }) {
  const { data, isLoading } = useApprovalJobProblems(jobId);
  if (isLoading) return <Loader2 className="w-4 h-4 animate-spin" />;
  return (
    <ul className="max-h-60 overflow-y-auto divide-y rounded border text-sm">
      {(data || []).map((i) => (
        <li key={i.document_id} className="p-2">
          <p className="font-medium">
            {i.doc ? `${i.doc.document_type}${i.doc.unit_code ? ` · ${i.doc.unit_code}` : ''}${i.doc.week_number ? ` · Week ${i.doc.week_number}` : ''}` : 'Document'}
            <span className="ml-2 text-muted-foreground font-normal">{i.state === 'FAILED' ? 'Failed' : 'Skipped'}</span>
          </p>
          {i.message && <p className={i.state === 'FAILED' ? 'text-destructive' : 'text-muted-foreground'}>{i.message}</p>}
        </li>
      ))}
    </ul>
  );
}
