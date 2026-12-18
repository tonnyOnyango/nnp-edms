import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { CalendarCheck, CheckCircle2, History, Info, Loader2, PlayCircle, UsersRound } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { PaperFiles, type PaperFile } from '@/components/assessment/PaperFiles';
import { roleLabel, useMyCommittees, type MyCommittee as Committee } from '@/hooks/useCommittees';
import { isRecorder, useCheckMinor, useMinorChecks, useOpenSitting, type MinorCheck } from '@/hooks/useSittings';
import { useWording } from '@/hooks/useAssessment';
import { CorrectionBadge } from '@/components/assessment/CorrectionBadge';
import { CorrectionPanel } from '@/components/assessment/CorrectionPanel';

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The committees the signed-in person sits on, their sittings and the papers waiting for them. */
export default function MyCommittee() {
  const { data: committees = [], isLoading, error } = useMyCommittees();
  // Only members of a committee may open this page.
  if (!isLoading && !error && !committees.length) return <Navigate to="/" replace />;

  return (
    <div className="space-y-4">
      <PageHeader title="Validation committee" subtitle="Committees you sit on, their sittings and the papers waiting for them" />
      {isLoading && <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}

      {committees.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Papers are validated at a sitting with the full committee present. The Chair or Secretary starts the sitting and records the decisions; minor corrections are checked by the Chair or Secretary without a sitting.</span>
        </div>
      )}

      {committees.map((c) => <CommitteeCard key={c.id} c={c} />)}
    </div>
  );
}

function CommitteeCard({ c }: { c: Committee }) {
  const navigate = useNavigate();
  const recorder = isRecorder(c.my_role);
  const openSitting = useOpenSitting();
  const [starting, setStarting] = useState(false);
  const [venue, setVenue] = useState(c.last_venue || '');
  const full = c.papers.filter((p) => p.review_mode !== 'MINOR_CHECK');
  const minor = useMinorChecks(c.id, recorder);
  const mustConfirm = c.sitting?.status === 'CLOSED' && !!c.sitting.i_present && !c.sitting.i_confirmed;

  const start = async () => {
    try {
      const id = await openSitting.mutateAsync({ committee_id: c.id, venue });
      navigate(`/committee/sitting/${id}`);
    } catch (e) { toast({ title: 'Sitting not started', description: errText(e), variant: 'destructive' }); }
  };

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold"><UsersRound className="h-4 w-4" />{c.name}</p>
            <p className="text-sm text-muted-foreground">
              {c.department} · {c.sections.length ? c.sections.join(', ') : 'whole department'} · You are {c.my_role === 'MEMBER' ? 'a member' : `the ${roleLabel(c.my_role)}`}
            </p>
          </div>
          {c.not_ready
            ? <Badge variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-200">Not ready: {c.not_ready.toLowerCase()}</Badge>
            : <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Ready</Badge>}
        </div>
        <ul className="flex flex-wrap gap-2 text-sm">
          {c.members.map((m) => (
            <li key={m.user_id} className="rounded-full border px-2.5 py-0.5">
              {m.full_name}{m.role !== 'MEMBER' && <span className="font-semibold"> · {roleLabel(m.role)}</span>}
            </li>
          ))}
        </ul>

        {/* The sitting in progress, or a way to start one. */}
        {c.sitting ? (
          <div className="flex flex-col gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-start gap-2">
              <CalendarCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <span className="font-medium">{c.sitting.status === 'OPEN' ? 'Sitting in progress' : 'Sitting closed, waiting for confirmations'}</span>
                {' '}· {day(c.sitting.held_on)} · {c.sitting.venue}
                {mustConfirm && <span className="block font-medium text-amber-800 dark:text-amber-300">Your confirmation is needed.</span>}
              </span>
            </span>
            <Button size="sm" asChild><Link to={`/committee/sitting/${c.sitting.id}`}>{mustConfirm ? 'Confirm' : 'Open the sitting'}</Link></Button>
          </div>
        ) : recorder && !c.not_ready ? (
          <div className="flex items-center justify-end gap-2">
            {!full.length && <span className="text-sm text-muted-foreground">Start a sitting once papers are waiting.</span>}
            <Button size="sm" onClick={() => setStarting(true)} disabled={!full.length}><PlayCircle className="mr-1 h-4 w-4" />Start a sitting</Button>
          </div>
        ) : null}

        <div>
          <p className="text-sm font-medium">Waiting for a sitting ({full.length})</p>
          {full.length ? (
            <ul className="mt-1 divide-y rounded-md border text-sm">
              {full.map((p) => (
                <li key={p.id} className="px-3 py-2">
                  <span className="font-semibold">{p.label}</span> · {p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''} · Class {p.class_code}
                  <span className="text-muted-foreground"> · submitted {day(p.submitted_at)}</span>
                  {p.correction_round ? <CorrectionBadge round={p.correction_round} className="ml-2" /> : null}
                  {p.mine && <div className="text-muted-foreground">Your own paper: you won't take part in deciding it.</div>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nothing waiting.</p>}
        </div>

        {recorder && (minor.data?.length ?? 0) > 0 && (
          <div>
            <p className="text-sm font-medium">Minor corrections to check ({minor.data!.length})</p>
            <ul className="mt-1 space-y-2">
              {minor.data!.map((m) => <MinorCheckRow key={m.id} m={m} />)}
            </ul>
          </div>
        )}

        {!!c.past?.length && (
          <div>
            <p className="flex items-center gap-1 text-sm font-medium"><History className="h-4 w-4" />Past sittings</p>
            <ul className="mt-1 divide-y rounded-md border text-sm">
              {c.past.map((p) => (
                <li key={p.id}>
                  <Link to={`/committee/sitting/${p.id}`} className="flex justify-between gap-2 px-3 py-2 hover:bg-muted/50">
                    <span>{day(p.held_on)} · {p.venue}</span>
                    <span className="text-muted-foreground">{p.papers} paper{p.papers === 1 ? '' : 's'} · reports</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>

      <Dialog open={starting} onOpenChange={setStarting}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Start a sitting of {c.name}</DialogTitle>
            <DialogDescription>
              Today, in person. Mark who is present; papers open once the whole committee is there. {full.length} paper{full.length === 1 ? '' : 's'} waiting.
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="venue">Venue</Label>
            <Input id="venue" value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="e.g. Department boardroom" className="mt-1" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStarting(false)}>Cancel</Button>
            <Button disabled={!venue.trim() || openSitting.isPending} onClick={() => void start()}>
              {openSitting.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** A paper back with minor corrections: the Chair or Secretary checks the action plan was done. */
function MinorCheckRow({ m }: { m: MinorCheck }) {
  const check = useCheckMinor();
  const { wording } = useWording();
  const [mode, setMode] = useState<'RETURNED' | 'FULL' | null>(null);
  const [note, setNote] = useState('');
  const run = async (outcome: 'PASSED' | 'RETURNED' | 'FULL') => {
    try {
      await check.mutateAsync({ tool_id: m.id, outcome, note });
      toast({
        title: outcome === 'PASSED' ? `${m.label} passed` : outcome === 'RETURNED' ? `${m.label} returned` : `${m.label} goes to the next sitting`,
        description: outcome === 'PASSED' ? `It goes to the ${wording.HOD.office} to ${wording.HOD.verb.toLowerCase()} and the trainer is told.`
          : outcome === 'RETURNED' ? 'The trainer is told what still needs correcting.' : 'The committee will validate it again in full.',
      });
      setMode(null); setNote('');
    } catch (e) { toast({ title: 'Not done', description: errText(e), variant: 'destructive' }); }
  };
  const files: PaperFile[] = [...(m.files || [])];
  if (m.review?.marked_copy_path) files.push({ storage_path: m.review.marked_copy_path, file_name: m.review.marked_copy_name || 'marked copy', label: 'Marked copy' });

  return (
    <li className="space-y-2 rounded-md border p-3 text-sm">
      <div>
        <span className="font-semibold">{m.label}</span> · {m.unit_code}{m.unit_name ? ` · ${m.unit_name}` : ''} · Class {m.class_code}
        <CorrectionBadge round={m.correction_round} className="ml-2" />
        <span className="block text-muted-foreground">{m.trainer || 'Trainer not found'} · resubmitted {day(m.submitted_at)}</span>
      </div>
      {m.correction ? <CorrectionPanel c={m.correction} /> : !!m.review?.actions.length && (
        <div>
          <p className="font-medium">Action plan to check</p>
          <ol className="list-decimal pl-5">{m.review.actions.map((a, i) => <li key={i}>{a}</li>)}</ol>
        </div>
      )}
      {files.length > 0 && <PaperFiles files={files} title={m.label} />}
      {m.mine ? (
        <p className="text-muted-foreground">Your own paper: the other recorder (Chair or Secretary) checks it.</p>
      ) : mode ? (
        <div className="space-y-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note to the trainer"
            placeholder={mode === 'RETURNED' ? 'What still needs correcting' : 'Why it needs the full committee'} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode(null)}>Cancel</Button>
            <Button size="sm" disabled={!note.trim() || check.isPending} onClick={() => void run(mode)}>
              {mode === 'RETURNED' ? 'Return to the trainer' : 'Send to the next sitting'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setMode('FULL')}>Needs the full committee</Button>
          <Button size="sm" variant="outline" onClick={() => setMode('RETURNED')}>Not yet corrected</Button>
          <Button size="sm" disabled={check.isPending} onClick={() => void run('PASSED')}>
            {check.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Corrections done: send to HOD
          </Button>
        </div>
      )}
    </li>
  );
}
