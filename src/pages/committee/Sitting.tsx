import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, CheckCircle2, CircleDashed, Info, Loader2, Lock, MonitorUp, Plus, Upload, X,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { ValidationReportButton } from '@/components/assessment/ValidationReportButton';
import { CorrectionBadge } from '@/components/assessment/CorrectionBadge';
import { CorrectionPanel } from '@/components/assessment/CorrectionPanel';
import { flaggedCount, type Flagged } from '@/lib/corrections';
import { PaperFiles } from '@/components/assessment/PaperFiles';
import { roleLabel } from '@/hooks/useCommittees';
import { useWording } from '@/hooks/useAssessment';
import { DOCX_TYPE, VAULT, isPaperFile, isWordFile } from '@/hooks/useAssessmentTools';
import {
  isRecorder, saveReview, useSittingActions, useSittingView,
  type SittingPaper, type SittingView,
} from '@/hooks/useSittings';
import {
  DECISIONS, decisionLabel, defaultDueDate, itemNumber, resolveTemplate,
  hasNoAnswer, suggestDecision, unansweredCount, suggestedActions, toReviewData, type Decision, type ReviewData, type ValidationTemplate,
} from '@/lib/validation';

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function DecisionBadge({ decision }: { decision: Decision | null | undefined }) {
  if (!decision) return <Badge variant="outline" className="text-muted-foreground">Not decided</Badge>;
  return (
    <Badge variant="outline" className={cn(
      decision === 'NO_CHANGE' && 'border-emerald-400 text-emerald-800 dark:text-emerald-200',
      decision === 'MINOR' && 'border-amber-400 text-amber-800 dark:text-amber-200',
      decision === 'SIGNIFICANT' && 'border-red-400 text-red-800 dark:text-red-200',
    )}>{decisionLabel(decision)}</Badge>
  );
}

/** The shared workspace of a validation sitting. */
export default function Sitting() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: s, isLoading, error } = useSittingView(id);
  const act = useSittingActions(id);
  const [picked, setPicked] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (error || !s) {
    return (
      <div className="space-y-3">
        <PageHeader title="Validation sitting" />
        <p className="text-sm text-destructive">{error ? errText(error) : 'Sitting not found.'}</p>
        <Button variant="outline" asChild><Link to="/committee"><ArrowLeft className="mr-1 h-4 w-4" />Back</Link></Button>
      </div>
    );
  }

  const recorder = isRecorder(s.my_role);
  const open = s.status === 'OPEN';
  // While open, everyone follows the paper on screen; afterwards each picks their own.
  const selectedId = open ? s.current_tool_id : (picked ?? s.papers[0]?.id ?? null);
  const paper = s.papers.find((p) => p.id === selectedId) ?? null;
  const me = s.members.find((m) => m.me);
  const decided = s.papers.filter((p) => p.review?.decision).length;
  const confirmed = s.members.filter((m) => m.present && m.confirmed_at).length;
  const present = s.members.filter((m) => m.present).length;

  const run = async (p: Promise<unknown>, ok?: string) => {
    try { await p; if (ok) toast({ title: ok }); } catch (e) { toast({ title: 'Not done', description: errText(e), variant: 'destructive' }); }
  };

  const close = async () => {
    try {
      const r = await act.close.mutateAsync(undefined);
      if (r === 'CANCELLED') { toast({ title: 'Sitting cancelled', description: 'No paper was decided, so nothing was recorded.' }); navigate('/committee'); }
      else toast({ title: 'Sitting closed', description: 'Each member present now confirms the decisions.' });
    } catch (e) { toast({ title: 'Not closed', description: errText(e), variant: 'destructive' }); }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={s.committee}
        subtitle={`Validation sitting · ${day(s.held_on)} · ${s.venue}`}
        action={<Button variant="outline" size="sm" asChild><Link to="/committee"><ArrowLeft className="mr-1 h-4 w-4" />Committee</Link></Button>}
      />

      <StatusBanner s={s} recorder={recorder} decided={decided} confirmed={confirmed} present={present}
        canConfirm={!!me?.present && !me.confirmed_at}
        onConfirm={() => run(act.confirm.mutateAsync(undefined).then((r) =>
          toast({ title: r === 'FINAL' ? 'Sitting finished' : 'Confirmed', description: r === 'FINAL' ? 'The decisions now apply and the trainers are being told.' : 'Waiting for the other members.' })))}
        onReopen={() => run(act.reopen.mutateAsync(undefined), 'Sitting reopened')}
        onClose={() => setConfirmClose(true)}
        busy={act.confirm.isPending || act.reopen.isPending || act.close.isPending} />

      <div className="grid gap-4 lg:grid-cols-[minmax(16rem,20rem)_1fr]">
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-2 p-4">
              <p className="text-sm font-semibold">Attendance ({present} of {s.members.length})</p>
              <ul className="space-y-1.5">
                {s.members.map((m) => (
                  <li key={m.user_id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate">{m.full_name}{m.me ? ' (you)' : ''}</span>
                      <span className="text-muted-foreground">{roleLabel(m.role)}</span>
                    </span>
                    {open && recorder ? (
                      <Switch checked={m.present} aria-label={`${m.full_name} present`} disabled={act.attendance.isPending}
                        onCheckedChange={(v) => run(act.attendance.mutateAsync({ user_id: m.user_id, present: v }))} />
                    ) : open ? (
                      <span className={cn('text-sm', m.present ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground')}>{m.present ? 'Present' : 'Not yet'}</span>
                    ) : (
                      <span className={cn('inline-flex items-center gap-1 text-sm', m.confirmed_at ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground')}>
                        {!m.present ? 'Absent' : m.confirmed_at ? <><CheckCircle2 className="h-4 w-4" />Confirmed</> : <><CircleDashed className="h-4 w-4" />To confirm</>}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2 p-4">
              <p className="text-sm font-semibold">Papers ({s.papers.length}){open ? '' : ` · ${decided} decided`}</p>
              {!s.papers.length && <p className="text-sm text-muted-foreground">No papers are waiting for this committee.</p>}
              <ul className="space-y-1.5">
                {s.papers.map((p) => {
                  const active = p.id === selectedId;
                  const clickable = open ? recorder && s.in_session : true;
                  return (
                    <li key={p.id}>
                      <button type="button" disabled={!clickable || (open && act.show.isPending)}
                        onClick={() => (open ? run(act.show.mutateAsync(active ? null : p.id)) : setPicked(p.id))}
                        className={cn('w-full rounded-md border px-3 py-2 text-left text-sm transition-colors',
                          active ? 'border-primary bg-primary/5' : clickable && 'hover:bg-muted/60',
                          !clickable && 'cursor-default')}>
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{p.label} · {p.unit_code}</span>
                          <DecisionBadge decision={p.review?.decision} />
                        </span>
                        {p.correction_round ? <span className="flex"><CorrectionBadge round={p.correction_round} active={open} className="mt-1" /></span> : null}
                        <span className="block truncate text-muted-foreground">{p.unit_name ? `${p.unit_name} · ` : ''}Class {p.class_code}</span>
                        <span className="block text-muted-foreground">{p.trainer || 'Trainer not found'}{p.mine ? ' (your paper)' : ''}</span>
                        {open && active && <span className="mt-1 inline-flex items-center gap-1 text-primary"><MonitorUp className="h-3.5 w-3.5" />On screen</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {open && recorder && s.in_session && <p className="text-sm text-muted-foreground">Choose a paper to put it on everyone's screen.</p>}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0">
          {paper ? (
            <PaperPanel key={paper.id} s={s} paper={paper} recorder={recorder} />
          ) : (
            <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">
              {open
                ? (s.in_session
                  ? (recorder ? 'Choose a paper on the left to start.' : 'Waiting for the Chair or Secretary to put a paper on screen.')
                  : 'Papers open once everyone on the committee is marked present.')
                : 'Choose a paper to see its decision.'}
            </CardContent></Card>
          )}
        </div>
      </div>

      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close the sitting?</AlertDialogTitle>
            <AlertDialogDescription>
              {decided} paper{decided === 1 ? '' : 's'} decided.
              {s.papers.length > decided ? ` ${s.papers.length - decided} without a decision stay waiting for the next sitting.` : ''}
              {' '}Each member present then confirms the decisions, which signs the validation reports. You can reopen it until everyone has confirmed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => void close()}>{decided ? 'Close the sitting' : 'Cancel the sitting'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatusBanner({ s, recorder, decided, confirmed, present, canConfirm, onConfirm, onReopen, onClose, busy }: {
  s: SittingView; recorder: boolean; decided: number; confirmed: number; present: number; canConfirm: boolean;
  onConfirm: () => void; onReopen: () => void; onClose: () => void; busy: boolean;
}) {
  let text: string;
  if (s.status === 'OPEN') {
    text = !s.in_session
      ? (recorder ? 'Mark who is present. Papers open once the whole committee is here.' : 'Waiting for the whole committee to be marked present.')
      : recorder ? `In session. ${decided} of ${s.papers.length} decided. Your answers save as you go.`
      : 'In session. You see the paper the Chair or Secretary has on screen.';
  } else if (s.status === 'CLOSED') {
    text = `Closed. ${confirmed} of ${present} members present have confirmed. The decisions apply once everyone has confirmed.`;
  } else {
    text = 'Finished. The decisions apply and the trainers have been told. Download each paper\'s validation report below.';
  }
  return (
    <div className={cn('flex flex-col gap-3 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between',
      s.status === 'CLOSED' && canConfirm ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30' : 'bg-muted/40')}>
      <span className="flex items-start gap-2"><Info className="mt-0.5 h-4 w-4 shrink-0" />{text}</span>
      <div className="flex flex-wrap gap-2">
        {s.status === 'OPEN' && recorder && <Button size="sm" onClick={onClose} disabled={busy}>Close the sitting</Button>}
        {s.status === 'CLOSED' && recorder && <Button size="sm" variant="outline" onClick={onReopen} disabled={busy}>Reopen</Button>}
        {s.status === 'CLOSED' && canConfirm && (
          <Button size="sm" onClick={onConfirm} disabled={busy}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}<Check className="mr-1 h-4 w-4" />Confirm and sign</Button>
        )}
      </div>
    </div>
  );
}

function PaperPanel({ s, paper, recorder }: { s: SittingView; paper: SittingPaper; recorder: boolean }) {
  const editable = s.status === 'OPEN' && s.in_session && recorder && !paper.mine && !!paper.review;
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">{paper.label} · {paper.unit_code}<CorrectionBadge round={paper.correction_round} active={s.status === 'OPEN'} /></p>
            <p className="text-sm text-muted-foreground">
              {paper.unit_name ? `${paper.unit_name} · ` : ''}Class {paper.class_code}{paper.level ? ` · Level ${paper.level}` : ''} · {paper.candidates} candidates · {paper.trainer || 'Trainer not found'}
            </p>
            {paper.covers && <p className="text-sm">Covers: {paper.covers}</p>}
          </div>
          {s.status === 'FINAL' && paper.review && (
            <ValidationReportButton reviewId={paper.review.id} name={`${paper.label} ${paper.unit_code} ${paper.class_code}`} />
          )}
        </div>
        {paper.correction && (s.status === 'OPEN' || !!paper.review?.previous_review_id) && (
          <CorrectionPanel c={paper.correction} flagged={flaggedCount(paper.review?.flagged)} />
        )}
        {paper.files?.length ? <PaperFiles files={paper.files} title={paper.label} /> : null}
        {s.status === 'OPEN' && recorder && paper.mine && (
          <p className="flex items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm"><Lock className="h-4 w-4" />Your own paper: the other recorder (Chair or Secretary) records the committee's view.</p>
        )}
        {paper.review
          ? (editable
            ? <ReviewEditor sittingId={s.id} paper={paper} />
            : <ReviewForm value={toReviewData(paper.review, reviewTemplate(paper))} template={reviewTemplate(paper)} readOnly flagged={paper.review.flagged} />)
          : <p className="text-sm text-muted-foreground">Not reviewed at this sitting.</p>}
      </CardContent>
    </Card>
  );
}

/** A report heading without its code, for the form ("A3. Documents availed" gives "Documents availed"). */
const plain = (h: string) => h.replace(/^[A-Z]?\d*\.\s*/, '');

/** The template a review was filled in with (none stored: the built-in one). */
const reviewTemplate = (paper: SittingPaper) => resolveTemplate(paper.review?.template);

/** The recorder's form: keeps its own copy and saves shortly after each change. */
function ReviewEditor({ sittingId, paper }: { sittingId: string; paper: SittingPaper }) {
  const t = reviewTemplate(paper);
  const [value, setValue] = useState<ReviewData>(() => toReviewData(paper.review, t));
  const [state, setState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [err, setErr] = useState('');
  const pending = useRef<ReviewData | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const flush = async () => {
    const v = pending.current;
    if (!v) return;
    pending.current = null;
    // A change is recorded only with actions and a due date; until then the decision stays open.
    const complete = v.decision === 'NO_CHANGE' || (!!v.decision && v.actions.length > 0 && !!v.due_on);
    setState('saving');
    try {
      await saveReview(sittingId, paper.id, {
        documents: v.documents, checklist: v.checklist, dimensions: v.dimensions, comments: v.comments,
        actions: v.actions, due_on: v.due_on, decision: complete ? v.decision : null,
        marked_copy_path: v.marked_copy_path ?? null, marked_copy_name: v.marked_copy_name ?? null,
      });
      setState('saved'); setErr('');
    } catch (e) { setState('error'); setErr(errText(e)); }
  };
  useEffect(() => () => { clearTimeout(timer.current); void flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The Chair and the Secretary can both record: take in what the other one
  // saved, unless there are changes here not yet saved.
  const { user } = useAuth();
  const serverAt = paper.review?.updated_at;
  const serverBy = (paper.review as { updated_by?: string } | null)?.updated_by;
  useEffect(() => {
    if (!paper.review || serverBy === user?.id || pending.current || state === 'saving') return;
    setValue(toReviewData(paper.review, t));
  }, [serverAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (v: ReviewData) => {
    setValue(v);
    pending.current = v;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  };

  return (
    <div className="space-y-3">
      <ReviewForm value={value} template={t} onChange={change} toolId={paper.id} flagged={paper.review?.flagged} />
      <p className={cn('text-right text-sm', state === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
        {state === 'saving' ? 'Saving…' : state === 'error' ? `Not saved: ${err}` : 'Saved'}
      </p>
    </div>
  );
}

function YesNo({ value, onChange, readOnly, yes = 'Yes', no = 'No', label }: {
  value: boolean | undefined; onChange?: (v: boolean) => void; readOnly?: boolean; yes?: string; no?: string; label: string;
}) {
  if (readOnly) {
    return <span className={cn('shrink-0 text-sm font-medium', value === false && 'text-red-700 dark:text-red-300', value === undefined && 'text-muted-foreground')}>
      {value === undefined ? '—' : value ? yes : no}</span>;
  }
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-md border" role="group" aria-label={label}>
      {[true, false].map((v) => (
        <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange?.(v)}
          className={cn('px-3 py-1 text-sm', value === v
            ? (v ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white')
            : 'hover:bg-muted')}>{v ? yes : no}</button>
      ))}
    </div>
  );
}

function Step({ n, title, children, action }: { n: number; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">{n}</span>{title}</p>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The five parts of the validation report. Read-only for members and after the sitting. */
function ReviewForm({ value: v, template: t, onChange, readOnly, toolId, flagged }: {
  value: ReviewData; template: ValidationTemplate; onChange?: (v: ReviewData) => void; readOnly?: boolean; toolId?: string;
  /** A corrected paper: the items answered No / Not met last time, to check again. */
  flagged?: Flagged | null;
}) {
  const isFlagged = (kind: keyof Flagged, key: string) => !!flagged?.[kind]?.includes(key);
  const row = (on: boolean, align = 'items-center') => cn('flex justify-between gap-3 text-sm', align,
    on && '-mx-2 rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 dark:bg-amber-950/30');
  const tag = (on: boolean, was = 'No') => on
    ? <span className="mt-0.5 block text-xs font-medium text-amber-800 dark:text-amber-200">{was} last time: check the correction</span> : null;
  // A No or Not met answer rules out "No change": a decision already chosen is cleared.
  const set = (patch: Partial<ReviewData>) => {
    const next = { ...v, ...patch };
    onChange?.(next.decision === 'NO_CHANGE' && hasNoAnswer(next) ? { ...next, decision: null } : next);
  };
  const blocked = hasNoAnswer(v);
  const left = unansweredCount(v, t);
  const [comment, setComment] = useState('');
  const [action, setAction] = useState('');
  const [uploading, setUploading] = useState(false);
  const { wording } = useWording();
  const suggestion = suggestDecision(v, t);
  const suggestions = suggestedActions(v, t).filter((a) => !v.actions.includes(a));
  const quick = (suggestion === 'NO_CHANGE' ? t.quick_comments.pass : t.quick_comments.change).filter((c) => !v.comments.includes(c));

  const choose = (d: Decision) => set({
    decision: d,
    due_on: d === 'NO_CHANGE' ? null : (v.due_on || defaultDueDate()),
    actions: d === 'NO_CHANGE' ? [] : (v.actions.length ? v.actions : suggestedActions(v, t)),
  });

  const uploadMarked = async (file: File) => {
    if (!toolId) return;
    if (!isPaperFile(file.name)) { toast({ title: 'PDF or Word only', variant: 'destructive' }); return; }
    setUploading(true);
    try {
      const word = isWordFile(file.name);
      const path = `${toolId}/marked-${Date.now()}.${word ? 'docx' : 'pdf'}`;
      const up = await supabase.storage.from(VAULT).upload(path, file, { contentType: word ? DOCX_TYPE : 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      set({ marked_copy_path: path, marked_copy_name: file.name });
    } catch (e) { toast({ title: 'Not uploaded', description: errText(e), variant: 'destructive' }); }
    finally { setUploading(false); }
  };

  return (
    <div className="space-y-3">
      <Step n={1} title={plain(t.sections.documents)}>
        <ul className="space-y-1.5">
          {t.documents.map((d) => (
            <li key={d.key} className={row(isFlagged('documents', d.key))}>
              <span>{d.label}{tag(isFlagged('documents', d.key), 'Not availed')}</span>
              <YesNo label={d.label} readOnly={readOnly} value={v.documents[d.key]} onChange={(x) => set({ documents: { ...v.documents, [d.key]: x } })} />
            </li>
          ))}
        </ul>
      </Step>

      <Step n={2} title={plain(t.sections.checklist)}>
        {t.parts.map((part, pi) => (
          <div key={pi} className="space-y-1.5">
            {part.title && <p className="text-sm font-medium text-muted-foreground">{part.title}</p>}
            <ul className="space-y-1.5">
              {part.items.map((c, ci) => (
                <li key={c.key} className={row(isFlagged('checklist', c.key))}>
                  <span><span className="mr-1 text-muted-foreground">{itemNumber(pi, ci)}</span>{c.text}{tag(isFlagged('checklist', c.key))}</span>
                  <YesNo label={c.text} readOnly={readOnly} value={v.checklist[c.key]} onChange={(x) => set({ checklist: { ...v.checklist, [c.key]: x } })} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Step>

      <Step n={3} title={plain(t.sections.quality)}>
        <ul className="space-y-2">
          {t.dimensions.map((d) => (
            <li key={d.key} className={row(isFlagged('dimensions', d.key), 'items-start')}>
              <span>
                <span className="font-medium">{d.label}</span>{tag(isFlagged('dimensions', d.key), 'Not met')}
                {v.dimensions[d.key] !== undefined && <span className="block text-muted-foreground">{v.dimensions[d.key] ? d.met : d.notMet}</span>}
              </span>
              <YesNo label={d.label} yes="Met" no="Not met" readOnly={readOnly} value={v.dimensions[d.key]} onChange={(x) => set({ dimensions: { ...v.dimensions, [d.key]: x } })} />
            </li>
          ))}
        </ul>
      </Step>

      <Step n={4} title={plain(t.sections.comments)}>
        {v.comments.length > 0 ? (
          <ul className="space-y-1">
            {v.comments.map((c, i) => (
              <li key={i} className="flex items-start justify-between gap-2 rounded bg-muted/50 px-2 py-1 text-sm">
                <span>{c}</span>
                {!readOnly && <button type="button" aria-label="Remove comment" onClick={() => set({ comments: v.comments.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No comments.</p>}
        {!readOnly && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {quick.map((c) => (
                <button key={c} type="button" onClick={() => set({ comments: [...v.comments, c] })}
                  className="rounded-full border px-2.5 py-0.5 text-left text-sm hover:bg-muted"><Plus className="mr-0.5 inline h-3.5 w-3.5" />{c}</button>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) { set({ comments: [...v.comments, comment.trim()] }); setComment(''); } }}>
              <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Another comment" aria-label="Another comment" />
              <Button type="submit" variant="outline" disabled={!comment.trim()}>Add</Button>
            </form>
          </>
        )}
        {(v.marked_copy_path || (!readOnly && toolId)) && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {v.marked_copy_path && <PaperFiles files={[{ storage_path: v.marked_copy_path, file_name: v.marked_copy_name || 'marked copy', label: 'Marked copy' }]} title="Marked copy" />}
            {!readOnly && (
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 hover:bg-muted">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {v.marked_copy_path ? 'Replace the marked copy' : 'Add a marked copy (optional)'}
                <input type="file" accept="application/pdf,.pdf,.docx" className="sr-only" disabled={uploading}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadMarked(f); e.target.value = ''; }} />
              </label>
            )}
          </div>
        )}
      </Step>

      <Step n={5} title={plain(t.sections.decision)}>
        {!readOnly && (
          <p className="text-sm text-muted-foreground">
            {suggestion ? <>The answers point to <span className="font-medium text-foreground">{decisionLabel(suggestion)}</span>. The committee decides.</>
              : `Answer every question above first: ${left} left.`}
          </p>
        )}
        {readOnly ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <DecisionBadge decision={v.decision} />
            {v.due_on && <span>Corrections due {day(v.due_on)}</span>}
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            {DECISIONS.map((d) => {
              const off = left > 0 || (d.key === 'NO_CHANGE' && blocked);
              return (
                <button key={d.key} type="button" aria-pressed={v.decision === d.key} onClick={() => choose(d.key)} disabled={off}
                  className={cn('rounded-md border p-2 text-left text-sm', off ? 'cursor-not-allowed bg-muted/40 opacity-60'
                    : v.decision === d.key ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
                  <span className="font-medium">{d.label}{suggestion === d.key ? ' · suggested' : ''}</span>
                  <span className="block text-muted-foreground">{left > 0 ? 'Available once every question is answered.'
                    : off ? 'Not available: an answer above is No or Not met.'
                    : d.key === 'NO_CHANGE' ? `Passes validation and goes to the ${wording.HOD.office} to ${wording.HOD.verb.toLowerCase()}.` : d.hint}</span>
                </button>
              );
            })}
          </div>
        )}
        {v.decision && v.decision !== 'NO_CHANGE' && (
          <div className="space-y-2">
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="due" className="text-sm">Corrections due</Label>
                <Input id="due" type="date" className="h-9 w-44" value={v.due_on ?? ''} min={defaultDueDate(0)} onChange={(e) => set({ due_on: e.target.value || null })} />
              </div>
            )}
            <p className="text-sm font-medium">Action plan (the trainer is responsible)</p>
            {v.actions.length ? (
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {v.actions.map((a, i) => (
                  <li key={i}><span className="flex items-start justify-between gap-2">
                    <span>{a}</span>
                    {!readOnly && <button type="button" aria-label="Remove action" onClick={() => set({ actions: v.actions.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>}
                  </span></li>
                ))}
              </ol>
            ) : <p className="text-sm text-amber-800 dark:text-amber-300">Add at least one action.</p>}
            {!readOnly && (
              <>
                {suggestions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {suggestions.map((a) => (
                      <button key={a} type="button" onClick={() => set({ actions: [...v.actions, a] })}
                        className="rounded-full border px-2.5 py-0.5 text-left text-sm hover:bg-muted"><Plus className="mr-0.5 inline h-3.5 w-3.5" />{a}</button>
                    ))}
                  </div>
                )}
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (action.trim()) { set({ actions: [...v.actions, action.trim()] }); setAction(''); } }}>
                  <Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="Another action" aria-label="Another action" />
                  <Button type="submit" variant="outline" disabled={!action.trim()}>Add</Button>
                </form>
                {(!v.actions.length || !v.due_on) && <p className="text-sm text-amber-800 dark:text-amber-300">The decision is recorded once it has an action and a due date.</p>}
              </>
            )}
          </div>
        )}
      </Step>
    </div>
  );
}
