import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarRange, CheckCircle2, Eye, FileDown, FileText, Loader2, Lock, PackageCheck, Plus, Send, Trash2, Upload, UserCog } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { PdfViewerDialog } from '@/components/common/PdfViewer';
import { UnitTypeLevelChip } from '@/components/assessment/UnitTypeLevelFields';
import { ReviewFeedback } from '@/components/assessment/ReviewFeedback';
import { tickCorrections, useOpenCorrection } from '@/hooks/useCorrections';
import type { CorrectionItem } from '@/lib/corrections';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { useMyUnitConfigs, type UnitSessionConfigRow } from '@/hooks/useUnitSessionConfig';
import { DEFAULT_SLOTS, slotLabel, useAssessmentPeriods, useAssessmentSettings, useUnitDetails, useWording, type AssessmentPeriod } from '@/hooks/useAssessment';
import {
  isPdfFile, isWordFile, paperPageCount, toolLabel, useDeleteDraftTool, vaultDownloadUrl, useMyAssessmentTools, useSaveAssessmentTool, vaultRef,
  useSubmitDrafts,
  type AssessmentTool, type PaperInput,
} from '@/hooks/useAssessmentTools';
import { useProfileGaps } from '@/components/common/ProfileGapBanner';
import {
  CATEGORY, END_OF_SESSION_LABEL, TOOL_STATUS, defaultCopies, describeRequirement, normalizeUnitCode, papersFor, toolProgress,
  type AssessmentCategory, type PaperKind,
} from '@/lib/assessment';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';
import { printStateLabel } from '@/lib/wording';
import { useMyIssuedPapers } from '@/hooks/usePrintRoom';
import { unitDocUploadLink, useMissingUnitDocs } from '@/hooks/useUnitDocuments';
import { CorrectionBadge } from '@/components/assessment/CorrectionBadge';
import { downloadStored, paperRound, roundDates, roundTitle, shortDay, useTimetablesOverview } from '@/hooks/useFormativeSchedule';

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const today = () => new Date().toLocaleDateString('en-CA');
/** End of Training Session submissions open now (set by the Assessment Officer). */
const isEotsOpen = (p: AssessmentPeriod | undefined) =>
  !!p?.eots_enabled && (!p.eots_from || p.eots_from <= today()) && (!p.eots_to || p.eots_to >= today());
const isOpen = (p: AssessmentPeriod | undefined) =>
  !!p && p.status === 'OPEN' && new Date(p.opens_at) <= new Date() && (!p.closes_at || new Date(p.closes_at) >= new Date());

export default function MyAssessments() {
  const { data: session, isLoading: sessionLoading } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term as SessionTerm | undefined;
  const { data: units = [], isLoading: unitsLoading } = useMyUnitConfigs(year, term);
  const { data: tools = [], isLoading: toolsLoading } = useMyAssessmentTools(year, term);
  const { data: periods = [] } = useAssessmentPeriods();
  const { data: settings } = useAssessmentSettings();
  const { data: details = {} } = useUnitDetails(units.map((u) => u.unit_code));
  const { gap } = useProfileGaps();
  const period = periods.find((p) => p.kind === 'FORMATIVE' && p.session_year === year && p.session_term === term);
  const open = isOpen(period);
  const minimum = settings?.minimum_per_category ?? 3;

  const eotsOpen = isEotsOpen(period);
  const missingDocs = useMissingUnitDocs(year, term);
  const [editing, setEditing] = useState<{ unit: UnitSessionConfigRow; category: AssessmentCategory; tool: AssessmentTool | null; eots: boolean } | null>(null);

  if (sessionLoading || unitsLoading || toolsLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Formative assessments"
        subtitle={year && term ? `Your assessment tools for ${sessionLabel(year, term)}, sent to the validation committee` : undefined}
      />

      <PeriodNotice period={period} open={open} />
      <ScheduleNotice year={year} term={term} />
      <CollectedNotice />
      <SubmitAllBar tools={tools} />
      {eotsOpen && period && (
        <div className="flex items-start gap-2 rounded-lg border border-violet-300 bg-violet-50 p-3 text-sm text-violet-950 dark:bg-violet-950 dark:text-violet-100">
          <CalendarRange className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span><strong>Open for End of Training Session papers</strong>{period.eots_to ? ` until ${day(period.eots_to)}` : ''}. Add one complete paper for each unit and class, covering the whole training session. It counts like any other formative paper.</span>
        </div>
      )}

      {gap && gap !== 'unknown' && (
        <Card className="border-sky-300 bg-sky-50 dark:bg-sky-950">
          <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <UserCog className="h-5 w-5 shrink-0" aria-hidden />
            <span className="flex-1 min-w-0">
              {gap === 'section'
                ? 'Your department has sections. Choose yours before adding assessments, so they go to the right validation committee.'
                : 'Choose your department before adding assessments.'}
            </span>
            <Button asChild size="sm"><Link to="/profile">Open my profile</Link></Button>
          </CardContent>
        </Card>
      )}

      {!units.length ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">
          You have no units for this term yet. Add them in <Link to="/teaching" className="font-medium text-primary underline underline-offset-2">My teaching</Link> first.
        </CardContent></Card>
      ) : (
        units.map((u) => (
          <UnitCard
            key={u.id}
            unit={u}
            details={details[normalizeUnitCode(u.unit_code)]}
            tools={tools.filter((t) => t.unit_config_id === u.id || (t.unit_code === u.unit_code && t.class_code === u.class_code))}
            minimum={minimum}
            docsMissing={missingDocs(u.unit_code)}
            canAdd={open && !gap && !missingDocs(u.unit_code).length}
            canAddEots={eotsOpen && !gap && !missingDocs(u.unit_code).length}
            onOpen={(category, tool, eots = false) => setEditing({ unit: u, category, tool, eots: tool ? tool.end_of_session : eots })}
          />
        ))
      )}

      {editing && (
        <ToolDialog
          key={editing.tool?.id ?? `${editing.unit.id}-${editing.category}`}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          unit={editing.unit}
          category={editing.category}
          tool={editing.tool}
          nextNumber={tools.filter((t) => t.unit_config_id === editing.unit.id && t.category === editing.category).length + 1}
          canEdit={!editing.tool || editing.tool.status === 'RETURNED' || (editing.tool.status === 'DRAFT' && (editing.eots ? eotsOpen : open))}
          eots={editing.eots}
          docsMissing={missingDocs(editing.unit.unit_code)}
          spare={settings?.spare_copies ?? 1}
        />
      )}
    </div>
  );
}

/** Sealed papers issued to me that I have not yet confirmed receiving. */
function CollectedNotice() {
  const { data = [] } = useMyIssuedPapers();
  const waiting = data.filter((p) => !p.received_at);
  if (!waiting.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-start gap-2"><PackageCheck className="mt-0.5 h-4 w-4 shrink-0" />
        {waiting.map((p) => `${p.label} ${p.unit_code}`).join(', ')}: issued to you. Confirm you received {waiting.length === 1 ? 'it' : 'them'}.</span>
      <Button asChild size="sm"><Link to="/assessments/received">Confirm</Link></Button>
    </div>
  );
}

/** The formative schedule: rounds and dates, when papers are due, the memo. */
function ScheduleNotice({ year, term }: { year?: number; term?: string }) {
  const { data } = useTimetablesOverview(year, term);
  const p = data?.period;
  if (!p || !p.published_at || !data.rounds.length) return null;
  const late = p.papers_due_on && p.papers_due_on < today();
  return (
    <Card>
      <CardContent className="space-y-2 p-3 text-sm sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-semibold"><CalendarRange className="h-4 w-4 text-primary" />Formative schedule</p>
          <div className="flex flex-wrap gap-2">
            {p.schedule_path && (
              <Button size="sm" variant="outline" onClick={() => downloadStored(p.schedule_path!, p.schedule_file_name || 'schedule.pdf').catch((e) => toast({ title: 'Could not open it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }))}>
                <FileDown className="mr-1 h-4 w-4" />Schedule memo
              </Button>
            )}
            <Button size="sm" variant="ghost" asChild><Link to="/assessments/timetables">Department timetables</Link></Button>
          </div>
        </div>
        {p.papers_due_on && (
          <p className={cn(late ? 'font-medium text-amber-800 dark:text-amber-300' : 'text-muted-foreground')}>
            {late ? `Papers were due on ${shortDay(p.papers_due_on, true)}: submit any still missing as soon as you can.` : `Prepare and submit all your papers by ${shortDay(p.papers_due_on, true)}, so they are validated, approved and stored before their round.`}
          </p>
        )}
        <ul className="flex flex-wrap gap-1.5">
          {data.rounds.map((r) => (
            <li key={r.round_no} className={cn('rounded-full border px-2.5 py-0.5', r.ends_on < today() && 'opacity-60')}>
              <span className="font-medium">{r.title}</span> · {roundDates(r)}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">A paper's round is its number: FT1, FO1 and FP1 are Formative 1. The End of Training Session paper covers the whole training session.</p>
      </CardContent>
    </Card>
  );
}

/** Submits every ready draft at once: for trainers who prepare all their papers together. */
function SubmitAllBar({ tools }: { tools: AssessmentTool[] }) {
  const submit = useSubmitDrafts();
  const [confirm, setConfirm] = useState(false);
  const drafts = tools.filter((t) => t.status === 'DRAFT');
  if (drafts.length < 2) return null;
  const go = async () => {
    setConfirm(false);
    try {
      const r = await submit.mutateAsync(drafts);
      toast({
        title: r.done.length ? `${r.done.length} paper${r.done.length === 1 ? '' : 's'} submitted for validation` : 'Nothing submitted',
        description: r.kept.length ? `Still drafts: ${r.kept.map((k) => `${k.label} (${k.reason})`).join('; ')}` : 'They go to your validation committee.',
        variant: r.kept.length && !r.done.length ? 'destructive' : undefined,
      });
    } catch (e) { toast({ title: 'Not submitted', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span>You have {drafts.length} drafts. Submit all the ready ones together; any still missing a paper stays a draft.</span>
      <Button size="sm" disabled={submit.isPending} onClick={() => setConfirm(true)}>
        {submit.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}Submit all ready papers
      </Button>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit all ready papers?</AlertDialogTitle>
            <AlertDialogDescription>
              {drafts.map((t) => `${toolLabel(t)} ${t.unit_code}`).join(', ')}. After submitting you can view them but not change them. Check the papers first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Check again</AlertDialogCancel>
            <AlertDialogAction onClick={() => void go()}>Submit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PeriodNotice({ period, open }: { period: AssessmentPeriod | undefined; open: boolean }) {
  if (open && period) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100">
        <CalendarRange className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span><strong>Open for submissions</strong>{period.closes_at ? ` until ${day(period.closes_at)}` : ''}. Once you submit an assessment you can view it, but not change it.</span>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 rounded-lg border bg-muted/50 p-3 text-sm">
      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {period && period.status === 'OPEN' && new Date(period.opens_at) > new Date()
          ? `Submissions open on ${day(period.opens_at)}.`
          : period ? 'Submissions for this term are closed.' : 'Submissions are not open yet. The Assessment Officer opens them for the term.'}
        {' '}You can still view what you have submitted.
      </span>
    </div>
  );
}

function UnitCard({ unit, details, tools, minimum, docsMissing, canAdd, canAddEots, onOpen }: {
  unit: UnitSessionConfigRow;
  /** Required unit documents (Learning Plan, Course Outline) not uploaded yet. */
  docsMissing: string[];
  details?: { unit_type: string; level: number };
  tools: AssessmentTool[];
  minimum: number;
  canAdd: boolean;
  canAddEots: boolean;
  onOpen: (category: AssessmentCategory, tool: AssessmentTool | null, eots?: boolean) => void;
}) {
  const { statusLabel: stageLabel, wording } = useWording();
  const { data: settings } = useAssessmentSettings();
  const slots = settings?.slots?.length ? settings.slots : DEFAULT_SLOTS;
  // Past approval, where the paper is in the print room.
  const statusLabel = (t: AssessmentTool) => printStateLabel(t, wording) ?? stageLabel(t.status);
  const hasEots = tools.some((t) => t.end_of_session);
  const type = details?.unit_type as 'BASIC' | 'COMMON' | 'CORE' | undefined;
  const submitted = tools.filter((t) => t.status !== 'DRAFT');
  const prog = toolProgress(type, details?.level, submitted, minimum);
  const drafts = tools.filter((t) => t.status === 'DRAFT').length;

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">{unit.unit_code}{unit.unit_name ? ` · ${unit.unit_name}` : ''}</p>
            <p className="text-sm text-muted-foreground">Class {unit.class_code || 'not set'}</p>
          </div>
          <UnitTypeLevelChip unitCode={unit.unit_code} unitName={unit.unit_name} />
        </div>

        {docsMissing.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            <p className="flex items-start gap-1.5"><FileText className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Upload this unit's {docsMissing.join(' and ')} first. Formative assessments for a unit follow its learning plan and course outline.</span></p>
            <div className="flex flex-wrap gap-2">
              {docsMissing.map((d) => (
                <Button key={d} asChild size="sm" variant="outline"><Link to={unitDocUploadLink(d, unit.unit_code)}><Upload className="mr-1 h-4 w-4" />Upload {d}</Link></Button>
              ))}
            </div>
          </div>
        )}

        {details ? (
          <>
            <p className="text-sm text-muted-foreground">{describeRequirement(type, details.level, minimum)}.</p>
            <div className="flex flex-wrap gap-2 text-sm">
              {prog.cats.map((c) => (
                <span key={c} className={cn('rounded-full border px-2.5 py-0.5',
                  prog.counts[c] >= minimum ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100' : 'bg-muted/50')}>
                  {CATEGORY[c].label}: {prog.counts[c]} of {minimum}
                </span>
              ))}
              {prog.done && <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" />Requirement met</span>}
              {drafts > 0 && <span className="text-muted-foreground">{drafts} draft{drafts > 1 ? 's' : ''} not submitted</span>}
            </div>
            {prog.unequal && prog.cats.every((c) => prog.counts[c] > 0) && (
              <p className="flex items-start gap-1.5 text-sm text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Theory and practical must end up equal: {prog.counts[prog.cats[0]]} and {prog.counts[prog.cats[1]]} so far.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-amber-800 dark:text-amber-300">Set the unit type and level first. They decide which assessments this unit takes.</p>
        )}

        {tools.length > 0 && (
          <ul className="divide-y rounded-md border">
            {tools.map((t) => {
              const st = { ...TOOL_STATUS[t.status], label: statusLabel(t) };
              return (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpen(t.category, t)}
                    className="flex w-full flex-col gap-1 px-3 py-2 text-left text-sm hover:bg-muted/50 sm:flex-row sm:items-center sm:gap-3">
                    <span className="font-semibold sm:w-12">{toolLabel(t)}</span>
                    <span className="min-w-0 text-muted-foreground sm:flex-1 sm:truncate">
                      {roundTitle(paperRound(t))} · {t.administer_on ? `${day(t.administer_on)}${t.administer_slot ? `, ${slotLabel(slots, t.administer_slot, false)}` : ''} · ` : ''}{t.candidates} candidates{t.special_printing ? ' · special printing' : ''}{t.covers ? ` · ${t.covers}` : ''}
                    </span>
                    <Badge variant="outline" className={cn('w-fit',
                      st.tone === 'info' && 'border-sky-300 text-sky-800 dark:text-sky-200',
                      st.tone === 'warn' && 'border-amber-400 text-amber-800 dark:text-amber-200',
                      st.tone === 'ok' && 'border-emerald-400 text-emerald-800 dark:text-emerald-200',
                    )}>{st.label}</Badge>
                    <CorrectionBadge round={t.correction_round} active={t.status === 'SUBMITTED'} className="w-fit" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {details && (canAdd || (canAddEots && !hasEots)) && (
          <div className="flex flex-wrap gap-2">
            {canAdd && prog.cats.map((c) => {
              const n = tools.filter((t) => t.category === c).length + 1;
              return (
                <Button key={c} size="sm" variant="outline" onClick={() => onOpen(c, null)}>
                  <Plus className="mr-1 h-4 w-4" />Add {CATEGORY[c].label.toLowerCase()} ({CATEGORY[c].code}{n})
                </Button>
              );
            })}
            {canAddEots && !hasEots && prog.cats.map((c) => (
              <Button key={`eots-${c}`} size="sm" variant="outline" className="border-violet-400" onClick={() => onOpen(c, null, true)}>
                <Plus className="mr-1 h-4 w-4" />Add End of Training Session paper{prog.cats.length > 1 ? ` (${CATEGORY[c].label.toLowerCase()})` : ''}
              </Button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** askPages: the page count couldn't be read from the file, so the trainer enters it. */
type PaperState = { copies: number; touched: boolean; file: File | null; pages: number | null; askPages: boolean };

function ToolDialog({ open, onOpenChange, unit, category, tool, nextNumber, canEdit, spare, eots, docsMissing }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  unit: UnitSessionConfigRow;
  category: AssessmentCategory;
  tool: AssessmentTool | null;
  nextNumber: number;
  canEdit: boolean;
  spare: number;
  /** Required unit documents not uploaded yet: the paper can't be submitted. */
  docsMissing: string[];
  /** An End of Training Session paper (fixed when it is added). */
  eots: boolean;
}) {
  const { statusLabel: stageLabel, wording } = useWording();
  // Past approval, where the paper is in the print room.
  const statusLabel = (t: AssessmentTool) => printStateLabel(t, wording) ?? stageLabel(t.status);
  const save = useSaveAssessmentTool();
  const del = useDeleteDraftTool();
  const papers = papersFor(category);
  const label = tool ? toolLabel(tool) : `${CATEGORY[category].code}${nextNumber}`;
  const [covers, setCovers] = useState(tool?.covers ?? '');
  const [special, setSpecial] = useState(tool?.special_printing ?? false);
  const [notes, setNotes] = useState(tool?.printing_notes ?? '');
  const [candidates, setCandidates] = useState<number | ''>(tool?.candidates ?? '');
  const [state, setState] = useState<Record<PaperKind, PaperState>>(() => Object.fromEntries(papers.map(({ kind }) => {
    const cur = tool?.papers.find((p) => p.kind === kind);
    return [kind, { copies: cur?.copies ?? 0, touched: !!cur, file: null, pages: cur?.pages ?? null, askPages: !!cur && !cur.pages }];
  })) as Record<PaperKind, PaperState>);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [viewing, setViewing] = useState<{ path: string; title: string; name: string } | null>(null);
  // A returned paper: the trainer ticks each correction as done before submitting again.
  const returned = tool?.status === 'RETURNED';
  const { data: corr } = useOpenCorrection(tool?.id, open && returned);
  const [ticks, setTicks] = useState<CorrectionItem[]>([]);
  useEffect(() => { setTicks(corr?.items ?? []); }, [corr]);
  const unticked = returned && canEdit ? ticks.filter((i) => !i.done).length : 0;

  // Suggested copies follow the number of candidates until the trainer changes them.
  useEffect(() => {
    setState((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k,
      v.touched ? v : { ...v, copies: defaultCopies(k as PaperKind, Number(candidates) || 0, spare) }])) as Record<PaperKind, PaperState>);
  }, [candidates, spare]);

  const current = (kind: PaperKind) => tool?.papers.find((p) => p.kind === kind);
  const attached = (kind: PaperKind) => !!state[kind]?.file || !!current(kind);
  const missing = papers.filter((p) => !attached(p.kind)).map((p) => p.label);
  const totalPages = papers.reduce((sum, p) => {
    const st = state[p.kind];
    return attached(p.kind) && st?.pages ? sum + st.pages * st.copies : sum;
  }, 0);
  const detailsOk = Number(candidates) >= 1 && (!special || !!notes.trim());
  const noPages = papers.filter((p) => attached(p.kind) && !state[p.kind]?.pages).map((p) => p.label);

  const pick = async (kind: PaperKind, file: File | null) => {
    if (file && !isPdfFile(file.name)) {
      toast({
        title: 'Attach the paper as a PDF',
        description: /\.docx?$/i.test(file.name)
          ? 'In Word: File, Save As, choose PDF as the type, then attach the PDF. Papers are printed from the PDF exactly as you see it.'
          : 'Papers are attached as PDF files. In Word: File, Save As, then choose PDF.',
        variant: 'destructive',
      });
      return;
    }
    if (file && file.size > 25 * 1024 * 1024) {
      toast({ title: 'File too large', description: 'Each paper can be up to 25 MB.', variant: 'destructive' });
      return;
    }
    const pages = file ? await paperPageCount(file) : current(kind)?.pages ?? null;
    setState((s) => ({ ...s, [kind]: { ...s[kind], file, pages, askPages: !!file && !pages } }));
  };

  const download = async (path: string, name: string) => {
    try { window.location.assign(await vaultDownloadUrl(path, name)); }
    catch (e) { toast({ title: 'Could not open the file', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
  };

  const run = async (submit: boolean) => {
    const input: PaperInput[] = papers
      .filter((p) => attached(p.kind))
      .map((p) => ({ kind: p.kind, copies: state[p.kind].copies, file: state[p.kind].file, pages: state[p.kind].pages }));
    try {
      if (returned && corr && tool) await tickCorrections(tool.id, ticks);
      const saved = await save.mutateAsync({
        id: tool?.id, unit_config_id: unit.id, category, covers, special_printing: special, printing_notes: notes,
        candidates: Number(candidates), papers: input, submit,
        ...(!tool && eots ? { end_of_session: true } : {}),
      });
      toast({
        title: submit ? `${toolLabel(saved)} submitted` : `${toolLabel(saved)} saved as a draft`,
        description: submit ? 'It now waits for the validation committee. You can view it but not change it.' : 'Submit it when all the papers are attached.',
      });
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'Not saved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  const busy = save.isPending || del.isPending;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{label} · {eots ? END_OF_SESSION_LABEL : `${CATEGORY[category].label} assessment`}</DialogTitle>
            <DialogDescription>
              {unit.unit_code}{unit.unit_name ? ` · ${unit.unit_name}` : ''} · Class {unit.class_code}
              {tool && <> · <span className="font-medium">{statusLabel(tool)}</span></>}
            </DialogDescription>
          </DialogHeader>

          {!canEdit && tool && (
            <div className="flex items-start gap-2 rounded-md border bg-muted/50 p-3 text-sm">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              {tool.status === 'DRAFT'
                ? 'Submissions are closed, so this draft can no longer be changed.'
                : ['VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED', 'ENDORSED'].includes(tool.status)
                  ? `${statusLabel(tool)}. It can no longer be changed.`
                  : tool.review_mode === 'MINOR_CHECK'
                    ? `Corrections submitted on ${day(tool.submitted_at)}. The Chair or Secretary is checking them.`
                    : `Submitted on ${day(tool.submitted_at)}. You can view it, but not change it.`}
            </div>
          )}

          {tool?.last_review_id && (
            <ReviewFeedback toolId={tool.id} reviewId={tool.last_review_id} label={`${label} ${unit.unit_code} ${unit.class_code}`} status={tool.status} />
          )}

          {returned && corr && ticks.length > 0 && (
            <div className="space-y-2 rounded-md border border-amber-400 p-3 text-sm">
              <p className="font-medium">Correction {corr.round}: tick each one once it is done</p>
              <p className="text-muted-foreground">The committee sees your ticks and notes, and checks those parts again.</p>
              <ul className="space-y-2">
                {ticks.map((it, i) => (
                  <li key={i} className="space-y-1">
                    <label className="flex items-start gap-2">
                      <Checkbox className="mt-0.5" checked={!!it.done} disabled={!canEdit}
                        onCheckedChange={(v) => setTicks((t) => t.map((x, j) => (j === i ? { ...x, done: !!v } : x)))} />
                      <span>{it.action}</span>
                    </label>
                    {canEdit && (
                      <Input className="ml-6 h-8 w-[calc(100%-1.5rem)]" value={it.note ?? ''} maxLength={300} aria-label={`Note on: ${it.action}`}
                        placeholder="Optional: where or how (e.g. page 2, question 4)"
                        onChange={(e) => setTicks((t) => t.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="covers">What it covers <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Textarea id="covers" rows={2} value={covers} disabled={!canEdit} onChange={(e) => setCovers(e.target.value)}
                placeholder="e.g. Learning outcome 2: prepare financial statements" className="mt-1" />
            </div>
            <div>
              <Label htmlFor="cand">Number of candidates</Label>
              <Input id="cand" type="number" inputMode="numeric" min={1} max={500} value={candidates} disabled={!canEdit}
                onChange={(e) => setCandidates(e.target.value === '' ? '' : Math.max(0, Math.min(500, Number(e.target.value))))} className="mt-1" />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold">Papers <span className="font-normal text-muted-foreground">(PDF: in Word, File, Save As, PDF)</span></p>
            {papers.map(({ kind, label: paperLabel, hint }) => {
              const cur = current(kind);
              const st = state[kind];
              return (
                <div key={kind} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{paperLabel}</p>
                      <p className="text-sm text-muted-foreground">{hint}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Label htmlFor={`copies-${kind}`} className="text-sm font-normal text-muted-foreground">Copies</Label>
                      <Input id={`copies-${kind}`} type="number" min={0} max={1000} className="h-9 w-20" value={st.copies} disabled={!canEdit}
                        onChange={(e) => setState((s) => ({ ...s, [kind]: { ...s[kind], copies: Math.max(0, Math.min(1000, Number(e.target.value) || 0)), touched: true } }))} />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    {st.file ? (
                      <span className="inline-flex min-w-0 items-center gap-1"><FileText className="h-4 w-4 shrink-0" /><span className="truncate">{st.file.name}</span>
                        <span className="text-muted-foreground">{st.pages && !st.askPages ? ` · ${st.pages} page${st.pages > 1 ? 's' : ''}` : ''} · new</span></span>
                    ) : cur ? (
                      <Button type="button" size="sm" variant="ghost" className="h-8 px-2"
                        onClick={() => (isWordFile(cur.file_name) ? download(cur.storage_path, cur.file_name)
                          : setViewing({ path: cur.storage_path, title: `${label} · ${paperLabel}`, name: cur.file_name }))}>
                        <Eye className="mr-1 h-4 w-4" />{cur.file_name}{cur.pages && !st.askPages ? ` · ${cur.pages} page${cur.pages > 1 ? 's' : ''}` : ''}
                      </Button>
                    ) : (
                      <span className="text-muted-foreground">Not attached</span>
                    )}
                    {canEdit && (
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 hover:bg-muted">
                        <Upload className="h-4 w-4" />{cur || st.file ? 'Replace' : 'Attach'}
                        <input type="file" accept="application/pdf,.pdf" className="sr-only"
                          onChange={(e) => { void pick(kind, e.target.files?.[0] ?? null); e.target.value = ''; }} />
                      </label>
                    )}
                  </div>
                  {st.askPages && attached(kind) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <Label htmlFor={`pages-${kind}`} className="font-normal">The page count couldn't be read from this file. Pages in it:</Label>
                      <Input id={`pages-${kind}`} type="number" min={1} max={500} className="h-9 w-20" value={st.pages ?? ''} disabled={!canEdit}
                        onChange={(e) => setState((s) => ({ ...s, [kind]: { ...s[kind], pages: e.target.value === '' ? null : Math.max(1, Math.min(500, Number(e.target.value) || 1)) } }))} />
                    </div>
                  )}
                </div>
              );
            })}
            {totalPages > 0 && (
              <p className="text-sm text-muted-foreground">
                About {totalPages} pages to print{noPages.length ? ', once the missing page counts are entered' : ''}.
              </p>
            )}
          </div>

          {eots && (
            <p className="rounded-md border border-violet-300 bg-violet-50 p-3 text-sm text-violet-950 dark:bg-violet-950 dark:text-violet-100">
              <strong>{END_OF_SESSION_LABEL}.</strong> The complete paper covering the whole training session. It counts like any other formative paper.
            </p>
          )}

          <div className="rounded-md border p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor="special" className="text-sm font-medium">Special printing needs</Label>
                <p className="text-sm text-muted-foreground">Only if something must be printed a particular way. The Assessment Officer chooses the paper size.</p>
              </div>
              <Switch id="special" checked={special} disabled={!canEdit} onCheckedChange={setSpecial} />
            </div>
            {special && (
              <Textarea rows={2} value={notes} disabled={!canEdit} onChange={(e) => setNotes(e.target.value)} className="mt-2"
                aria-label="Special printing needs" placeholder="e.g. Print the drawing on page 3 in colour" />
            )}
          </div>

          {canEdit && (
            <DialogFooter className="gap-2 sm:justify-between">
              <div>
                {tool?.status === 'DRAFT' && (
                  <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="mr-1 h-4 w-4" />Delete draft
                  </Button>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button type="button" variant="outline" disabled={busy || !detailsOk} onClick={() => run(false)}>Save as draft</Button>
                <Button type="button" disabled={busy || !detailsOk || missing.length > 0 || noPages.length > 0 || docsMissing.length > 0 || unticked > 0} onClick={() => setConfirmSubmit(true)}>
                  {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{tool?.status === 'RETURNED' ? 'Submit corrections' : 'Submit for validation'}
                </Button>
              </div>
            </DialogFooter>
          )}
          {unticked > 0 && (
            <p className="text-right text-sm text-amber-800 dark:text-amber-300">
              Tick {unticked === 1 ? 'the last correction' : `the ${unticked} corrections`} above as done before submitting.
            </p>
          )}
          {canEdit && docsMissing.length > 0 && (
            <p className="text-right text-sm text-amber-800 dark:text-amber-300">
              Upload this unit's {docsMissing.join(' and ')} (My documents) before submitting.
            </p>
          )}
          {canEdit && (!detailsOk || missing.length > 0 || noPages.length > 0) && (
            <p className="text-right text-sm text-muted-foreground">
              {!detailsOk
                ? (special && !notes.trim() ? 'Explain the special printing needs, or switch them off.' : 'Enter the number of candidates.')
                : missing.length ? `Attach the ${missing.join(' and ').toLowerCase()} to submit.`
                : `Enter the number of pages for the ${noPages.join(' and ').toLowerCase()} to submit.`}
            </p>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit {label} for validation?</AlertDialogTitle>
            <AlertDialogDescription>
              After submitting you can view {label} but not change it, replace its papers or withdraw it. Check the papers first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Check again</AlertDialogCancel>
            <AlertDialogAction onClick={() => run(true)}>Submit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the draft {label}?</AlertDialogTitle>
            <AlertDialogDescription>Its papers are removed too. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                try { await del.mutateAsync(tool!); toast({ title: `Draft ${label} deleted` }); onOpenChange(false); }
                catch (e) { toast({ title: 'Not deleted', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
              }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PdfViewerDialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}
        fileRef={viewing ? vaultRef(viewing.path) : null} title={viewing?.title} fileName={viewing?.name} />
    </>
  );
}

