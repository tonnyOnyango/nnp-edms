import { useMemo, useState } from 'react';
import {
  AlertTriangle, CalendarRange, CheckCircle2, FileDown, Loader2, Printer, Stamp, Undo2, Upload, UserRound,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { ValidationReportButton } from '@/components/assessment/ValidationReportButton';
import { PaperFiles } from '@/components/assessment/PaperFiles';
import {
  openTimetable, timetableExt, useEndorse, useEndorsementOverview, useSendBack, useUploadTimetable,
  type EndorseDepartment, type EndorsePaper, type EndorseStage,
} from '@/hooks/useEndorsement';
import { CATEGORY, END_OF_SESSION_LABEL, PAPERS } from '@/lib/assessment';
import { useWording } from '@/hooks/useAssessment';
import { lastVerb } from '@/lib/wording';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';
import { CorrectionBadge } from '@/components/assessment/CorrectionBadge';

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const SEND_BACK_REASONS = [
  'Content goes beyond the unit.',
  'Not at the level of the qualification.',
  'The marking guide or checklist is incomplete.',
  'Errors remain in the paper.',
  'Does not match the department timetable.',
];

/**
 * Papers past validation for the HOD to recommend, the IQAO to verify and the
 * DP to approve (as the administrator words them), and for the Assessment Officer to follow.
 */
export default function Endorse() {
  const { activeRole } = useAuth();
  const { data: session, isLoading: sLoading } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term as SessionTerm | undefined;
  const { data, isLoading, error } = useEndorsementOverview(year, term);
  const endorse = useEndorse();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [onlyMine, setOnlyMine] = useState(true);
  const [sendBack, setSendBack] = useState<EndorsePaper | null>(null);

  const endorser = activeRole === 'HOD' || activeRole === 'IQA' || activeRole === 'DP_ACADEMICS';
  const { wording, dpOn } = useWording();
  const myStage: EndorseStage | null = activeRole === 'HOD' ? 'HOD' : activeRole === 'IQA' ? 'IQA' : activeRole === 'DP_ACADEMICS' ? 'DP' : null;
  // The action of this office: Recommend, Verify (and approve, with no DP step) or Approve.
  const verb = myStage === 'IQA' ? lastVerb(wording, dpOn) : myStage ? wording[myStage].verb : '';
  const done = (myStage === 'IQA' && !dpOn ? wording.DP.done : myStage ? wording[myStage].done : '').toLowerCase();
  const departments = useMemo(() => data?.departments ?? [], [data]);
  const waiting = useMemo(() => departments.flatMap((d) => d.papers.filter((p) => p.my_stage)), [departments]);
  const shown = (d: EndorseDepartment) => (endorser && onlyMine ? d.papers.filter((p) => p.my_stage) : d.papers);

  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const doEndorse = async (ids: string[]) => {
    try {
      const r = await endorse.mutateAsync(ids);
      setSelected(new Set());
      toast({
        title: r.endorsed ? `${r.endorsed} paper${r.endorsed === 1 ? '' : 's'} ${done}` : `Nothing ${done}`,
        description: r.skipped.length ? `Not ${done}: ${r.skipped.map((x) => `${x.tool} (${x.reason})`).join('; ')}` : 'They move on to the next office.',
        variant: r.skipped.length && !r.endorsed ? 'destructive' : undefined,
      });
    } catch (e) { toast({ title: `Not ${done}`, description: errText(e), variant: 'destructive' }); }
  };

  if (sLoading || isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4 pb-20">
      <PageHeader
        title={endorser ? `${verb} assessments` : 'Formative papers'}
        subtitle={year && term ? `${sessionLabel(year, term)} · each department's timetable first, then its papers by trainer` : undefined}
      />
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {data && !data.period && <p className="text-sm text-muted-foreground">Formative assessments are not open for this term.</p>}

      {endorser && data?.period && (
        <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2"><Stamp className="mt-0.5 h-4 w-4 shrink-0" />
            {waiting.length ? `${waiting.length} paper${waiting.length === 1 ? '' : 's'} waiting for you to ${verb.toLowerCase()}.` : `Nothing is waiting for you to ${verb.toLowerCase()}.`}
            {' '}Order: {wording.HOD.office} ({wording.HOD.verb.toLowerCase()}), {wording.IQA.office} ({lastVerb(wording, data.dp_stage).toLowerCase()}){data.dp_stage ? `, ${wording.DP.office} (${wording.DP.verb.toLowerCase()})` : ''}, then the {wording.AO.office}. Sending a paper back returns it to the trainer for full validation again.
          </span>
          <div className="inline-flex shrink-0 overflow-hidden rounded-md border" role="group" aria-label="Show">
            {[true, false].map((v) => (
              <button key={String(v)} type="button" aria-pressed={onlyMine === v} onClick={() => setOnlyMine(v)}
                className={cn('px-3 py-1 text-sm', onlyMine === v ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                {v ? `Waiting for me (${waiting.length})` : 'All papers'}
              </button>
            ))}
          </div>
        </div>
      )}
      {data?.period?.eots_enabled && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><CalendarRange className="h-4 w-4" />
          End of Training Session papers are open this term{data.period.eots_from ? `: ${day(data.period.eots_from)}${data.period.eots_to ? ` to ${day(data.period.eots_to)}` : ''}` : ''}.
        </p>
      )}

      {data?.period && !departments.length && (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No department has papers past validation yet.</CardContent></Card>
      )}

      {data?.period && departments.map((d) => (
        <DepartmentCard key={d.department} d={d} papers={shown(d)} year={year!} term={term!} mode={data.period!.timetable_mode}
          selected={selected} onToggle={toggle} onSendBack={setSendBack} endorser={endorser} hodVerb={wording.HOD.verb.toLowerCase()} />
      ))}

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 flex justify-center px-3 lg:bottom-4">
          <div className="flex items-center gap-3 rounded-full border bg-background px-4 py-2 shadow-lg">
            <span className="text-sm">{selected.size} selected</span>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button size="sm" disabled={endorse.isPending} onClick={() => void doEndorse([...selected])}>
              {endorse.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}{verb}
            </Button>
          </div>
        </div>
      )}

      {sendBack && <SendBackDialog paper={sendBack} onClose={() => setSendBack(null)} />}
    </div>
  );
}

/** "6 papers · 2 needed corrections (3 rounds)": how often papers went back before passing. */
function corrections(list: EndorsePaper[]) {
  const corrected = list.filter((p) => (p.correction_round || 0) > 0);
  const rounds = corrected.reduce((n, p) => n + (p.correction_round || 0), 0);
  const papers = `${list.length} paper${list.length === 1 ? '' : 's'} past validation`;
  if (!corrected.length) return `${papers} · none needed corrections`;
  return `${papers} · ${corrected.length} needed corrections (${rounds} round${rounds === 1 ? '' : 's'})`;
}

function DepartmentCard({ d, papers, year, term, mode, selected, onToggle, onSendBack, endorser, hodVerb }: {
  d: EndorseDepartment; papers: EndorsePaper[]; year: number; term: string; mode: 'OFF' | 'OPTIONAL' | 'MANDATORY';
  selected: Set<string>; onToggle: (id: string, on: boolean) => void; onSendBack: (p: EndorsePaper) => void; endorser: boolean; hodVerb: string;
}) {
  const upload = useUploadTimetable();
  const missing = mode === 'MANDATORY' && !d.timetable;
  const byTrainer = useMemo(() => {
    const m = new Map<string, EndorsePaper[]>();
    for (const p of papers) { const k = p.trainer || 'Trainer not found'; m.set(k, [...(m.get(k) || []), p]); }
    return [...m.entries()];
  }, [papers]);
  const mine = papers.filter((p) => p.my_stage);
  const allOn = mine.length > 0 && mine.every((p) => selected.has(p.id));

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!timetableExt(file.name)) { toast({ title: 'PDF, Word or Excel only', variant: 'destructive' }); return; }
    try { await upload.mutateAsync({ department: d.department, year, term, file }); toast({ title: 'Timetable uploaded' }); }
    catch (e) { toast({ title: 'Not uploaded', description: errText(e), variant: 'destructive' }); }
  };

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold">{d.department}</p>
            <p className="text-xs text-muted-foreground">{corrections(d.papers)}</p>
          </div>
          {mine.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={allOn} onCheckedChange={(v) => mine.forEach((p) => onToggle(p.id, !!v))} aria-label={`Select all waiting in ${d.department}`} />
              Select all waiting ({mine.length})
            </label>
          )}
        </div>

        {/* The timetable comes first: the Assessment Officer plans printing from it. */}
        {mode !== 'OFF' && (
          <div className={cn('flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between',
            missing && 'border-amber-400 bg-amber-50 dark:bg-amber-950/30')}>
            <span className="flex items-start gap-2">
              <CalendarRange className="mt-0.5 h-4 w-4 shrink-0" />
              {d.timetable ? (
                <span>
                  <span className="font-medium">Formative assessment timetable</span>
                  <span className="block text-muted-foreground">{d.timetable.file_name} · uploaded {day(d.timetable.uploaded_at)}{d.timetable.uploaded_by ? ` by ${d.timetable.uploaded_by}` : ''}</span>
                </span>
              ) : (
                <span>
                  <span className="font-medium">No formative assessment timetable yet</span>
                  <span className="block text-muted-foreground">
                    {mode === 'MANDATORY' ? (d.i_head ? `Required: upload it before you ${hodVerb} this term's papers.` : `Required from the HOD before the papers go on.`) : 'Optional this term.'}
                  </span>
                </span>
              )}
            </span>
            <div className="flex flex-wrap gap-2">
              {d.timetable && (
                <Button size="sm" variant="outline" onClick={() => openTimetable(d.timetable!).catch((e) => toast({ title: 'Could not open it', description: errText(e), variant: 'destructive' }))}>
                  <FileDown className="mr-1 h-4 w-4" />Open
                </Button>
              )}
              {d.i_head && (
                <label className={cn('inline-flex cursor-pointer items-center gap-1 rounded-md border bg-background px-3 py-1.5 font-medium hover:bg-muted', upload.isPending && 'opacity-60')}>
                  {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {d.timetable ? 'Replace' : 'Upload timetable'}
                  <input type="file" className="sr-only" disabled={upload.isPending}
                    accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              )}
            </div>
          </div>
        )}

        {!papers.length ? (
          <p className="text-sm text-muted-foreground">{endorser ? 'Nothing waiting for you here.' : 'No papers past validation yet.'}</p>
        ) : byTrainer.map(([trainer, list]) => (
          <div key={trainer} className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-sm font-medium"><UserRound className="h-4 w-4" />{trainer}</p>
            <ul className="divide-y rounded-md border">
              {list.map((p) => <PaperRow key={p.id} p={p} checked={selected.has(p.id)} onToggle={onToggle} onSendBack={onSendBack} blocked={missing && p.my_stage === 'HOD'} hodVerb={hodVerb} />)}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function PaperRow({ p, checked, onToggle, onSendBack, blocked, hodVerb }: {
  p: EndorsePaper; checked: boolean; onToggle: (id: string, on: boolean) => void; onSendBack: (p: EndorsePaper) => void; blocked: boolean; hodVerb: string;
}) {
  const { wording, statusLabel } = useWording();
  const printing = (p.files || []).map((f) => `${PAPERS[f.kind]?.label ?? f.kind}: ${f.copies} × ${f.pages ?? '?'} p`).join(' · ');
  return (
    <li className="flex gap-3 p-3 text-sm">
      {p.my_stage ? (
        <Checkbox className="mt-0.5" checked={checked} disabled={blocked} onCheckedChange={(v) => onToggle(p.id, !!v)} aria-label={`Select ${p.label} ${p.unit_code}`} />
      ) : <span className="w-4 shrink-0" />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold">{p.label}</span>
          <span>{p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''} · Class {p.class_code}</span>
          {p.end_of_session && <Badge variant="outline" className="border-violet-400 text-violet-800 dark:text-violet-200">{END_OF_SESSION_LABEL}</Badge>}
          <CorrectionBadge round={p.correction_round} active={false} />
        </div>
        <p className="text-muted-foreground">
          {CATEGORY[p.category]?.label} · {p.candidates} candidates{p.validated_at ? ` · validated ${day(p.validated_at)}` : ''}
          {' · '}<span className={cn(p.my_stage && 'font-medium text-foreground')}>{p.my_stage ? `Waiting for you (${wording[p.my_stage].office})` : statusLabel(p.status)}</span>
        </p>
        {printing && <p className="flex items-start gap-1 text-muted-foreground"><Printer className="mt-0.5 h-3.5 w-3.5 shrink-0" />{printing}{p.special_printing ? ` · Special: ${p.printing_notes}` : ''}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {p.files?.length ? <PaperFiles files={p.files} title={`${p.label} ${p.unit_code}`} /> : null}
          {p.last_review_id && (
            <ValidationReportButton reviewId={p.last_review_id} name={`${p.label} ${p.unit_code} ${p.class_code}`} />
          )}
          {p.my_stage && (
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onSendBack(p)}><Undo2 className="mr-1 h-4 w-4" />Send back</Button>
          )}
        </div>
        {blocked && <p className="flex items-center gap-1 text-amber-800 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5" />Upload the department timetable to {hodVerb} papers.</p>}
      </div>
    </li>
  );
}

function SendBackDialog({ paper, onClose }: { paper: EndorsePaper; onClose: () => void }) {
  const send = useSendBack();
  const [reason, setReason] = useState('');
  const add = (r: string) => setReason((cur) => (cur.includes(r) ? cur : `${cur.trim()} ${r}`.trim()));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send back {paper.label} · {paper.unit_code}?</DialogTitle>
          <DialogDescription>It returns to {paper.trainer || 'the trainer'} to correct, then the validation committee validates it again in full. The reason goes on the validation report.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {SEND_BACK_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => add(r)} className="rounded-full border px-2.5 py-0.5 text-left text-sm hover:bg-muted">+ {r}</button>
          ))}
        </div>
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is sent back" aria-label="Why it is sent back" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={!reason.trim() || send.isPending} onClick={async () => {
            try { await send.mutateAsync({ id: paper.id, reason }); toast({ title: `${paper.label} sent back`, description: 'The trainer is told by notification and email.' }); onClose(); }
            catch (e) { toast({ title: 'Not sent back', description: errText(e), variant: 'destructive' }); }
          }}>{send.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send back</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
