import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Archive, CalendarDays, CalendarRange, CheckCircle2, Clock, FileDown, FileText, History, Loader2, PackageCheck,
  Printer, RotateCcw, Search, Send, Tag, UserRound, X,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { slotLabel, useAssessmentSettings, useWording, DEFAULT_SLOTS } from '@/hooks/useAssessment';
import { downloadStored, roundDates, roundTitle } from '@/hooks/useFormativeSchedule';
import { CorrectionBadge } from '@/components/assessment/CorrectionBadge';
import { ValidationReportButton } from '@/components/assessment/ValidationReportButton';
import { PaperFiles } from '@/components/assessment/PaperFiles';
import {
  fetchPrintPdf, logPaperDownload, printLabels, saveBlob, sheetsOf, useIssuePaper, usePlanDays, usePrintLog, usePrintRoom, useRecordPrinting,
  useStandIns, useUndoIssue, type LabelsPerPage, type PrintDepartment, type PrintPaper,
} from '@/hooks/usePrintRoom';
import { PrintPack } from '@/components/assessment/PrintPack';
import { getLabelsPerPage, printPdf, setLabelsPerPage } from '@/lib/printPdf';
import { CATEGORY, END_OF_SESSION_LABEL } from '@/lib/assessment';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';

type Filter = 'print' | 'stored' | 'issued' | 'all';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'print', label: 'To print' }, { key: 'stored', label: 'In store' }, { key: 'issued', label: 'Issued' }, { key: 'all', label: 'All' },
];
const inFilter = (p: PrintPaper, f: Filter) =>
  f === 'all' || (f === 'print' ? !p.print_status : f === 'stored' ? p.print_status === 'STORED' : p.print_status === 'ISSUED');

/** All rounds, or one round's papers. */
type RoundPick = 'all' | number;
const roundOf = (p: PrintPaper) => (p.end_of_session ? 0 : p.round ?? 0);

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Date().toLocaleDateString('en-CA');
const day = (iso: string | null | undefined, weekday = false) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { weekday: weekday ? 'long' : undefined, day: 'numeric', month: 'short', year: 'numeric' }) : '';
const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

const REPRINT_REASONS = ['Spoilt copies', 'More candidates than planned', 'Copies lost', 'Pages missing or unclear'];
const STAND_IN_REASONS = ['Trainer away on official duty', 'Trainer unwell', 'Trainer on leave'];
const UNDO_REASONS = ['Issued to the wrong person', 'Issued on the wrong day', 'Assessment postponed'];

/**
 * The Assessment Officer's print room (TVET CDACC Assessment Centre Guide):
 * approved papers by department, the department timetable first; set the
 * dates, print ahead in batches, seal and store them, issue each on the day to
 * the trainer (or a named stand-in), who confirms receipt.
 */
export default function PrintRoom() {
  const { activeRole } = useAuth();
  const { wording } = useWording();
  const allowed = activeRole === 'SUPER_ADMIN' || activeRole === 'EXAM_OFFICER';
  const { data: session, isLoading: sLoading } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term as SessionTerm | undefined;
  const { data, isLoading, error } = usePrintRoom(allowed ? year : undefined, term);
  const [params, setParams] = useSearchParams();
  const code = params.get('code');
  const [filter, setFilter] = useState<Filter>(code ? 'all' : 'print');
  const [round, setRound] = useState<RoundPick>('all');
  const [search, setSearch] = useState(code ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'' | 'list' | 'labels'>('');
  const [perPage, setPerPage] = useState<LabelsPerPage>(getLabelsPerPage());
  const [dialog, setDialog] = useState<
    | { kind: 'store' | 'date'; ids: string[] }
    | { kind: 'reprint' | 'issue' | 'undo' | 'log'; paper: PrintPaper }
    | { kind: 'pack'; papers: PrintPaper[] }
    | null>(null);

  const departments = useMemo(() => data?.departments ?? [], [data]);
  const all = useMemo(() => departments.flatMap((d) => d.papers), [departments]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, all.filter((p) => inFilter(p, f.key)).length])) as Record<Filter, number>, [all]);
  const q = search.trim().toLowerCase();
  const rounds = data?.rounds ?? [];
  const picked = round === 'all' ? null : rounds.find((r) => r.round_no === round) ?? null;
  const shown = (p: PrintPaper) => inFilter(p, filter) && (round === 'all' || roundOf(p) === round) && (!q || [p.issue_code, p.label, p.unit_code, p.unit_name, p.class_code, p.trainer]
    .some((x) => x?.toLowerCase().includes(q)));
  const toPrint = all.filter((p) => !p.print_status && (round === 'all' || roundOf(p) === round));
  const sheetsToPrint = toPrint.reduce((n, p) => n + (sheetsOf(p) ?? 0), 0);

  // A scanned issue card opens its paper, ready to issue.
  const opened = useRef(false);
  useEffect(() => {
    if (!code || opened.current || !all.length) return;
    opened.current = true;
    const p = all.find((x) => x.issue_code?.toLowerCase() === code.toLowerCase());
    if (!p) { toast({ title: `No paper with code ${code} this term`, variant: 'destructive' }); return; }
    if (p.print_status === 'STORED') setDialog({ kind: 'issue', paper: p });
  }, [code, all]);

  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  // The print list and envelope labels open in the browser's print window.
  // Download is the backup when the browser's print window does not open.
  const pdf = async (kind: 'list' | 'labels', ids: string[], n: LabelsPerPage = perPage, download = false) => {
    setBusy(kind);
    try {
      if (download) saveBlob(await fetchPrintPdf(kind, ids, n), kind === 'labels' ? 'envelope-labels.pdf' : 'print-list.pdf');
      else if (kind === 'labels') await printLabels(ids, n);
      else await printPdf(await fetchPrintPdf('list', ids));
    } catch (e) { toast({ title: 'Not made', description: errText(e), variant: 'destructive' }); }
    finally { setBusy(''); }
  };
  const pack = (ids: string[]) => {
    const papers = all.filter((p) => ids.includes(p.id) && !p.print_status);
    if (!papers.length) { toast({ title: 'Already printed', description: 'Use Reprint on a paper to print it again, with a reason.' }); return; }
    setDialog({ kind: 'pack', papers });
  };

  if (!allowed) {
    return (<div><PageHeader title="Print room" /><p className="text-sm text-muted-foreground">The print room is for the {wording.AO.office} and the system administrator.</p></div>);
  }
  if (sLoading || isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4 pb-24">
      <PageHeader title="Print room"
        subtitle={year && term ? `${sessionLabel(year, term)} · approved formative papers: print ahead, seal and store, issue on the day` : undefined} />
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {data && !data.period && <p className="text-sm text-muted-foreground">Formative assessments are not open for this term.</p>}

      {data?.period && (
        <>
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3 text-sm lg:flex-row lg:items-center lg:justify-between">
            <span className="flex items-start gap-2">
              <Printer className="mt-0.5 h-4 w-4 shrink-0" />
              {toPrint.length
                ? <span><span className="font-medium">{plural(toPrint.length, 'paper')} to print</span> · about {sheetsToPrint} sheets. Print a round ahead: each paper, then its envelope label. Seal and store it until its day.</span>
                : <span>Nothing waiting to be printed.</span>}
            </span>
            <div className="relative lg:w-72">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => { setSearch(e.target.value); if (code) setParams({}, { replace: true }); }}
                placeholder="Code, unit, class or trainer" aria-label="Find a paper" className="pl-8" />
              {search && <button type="button" aria-label="Clear" className="absolute right-2 top-2.5" onClick={() => { setSearch(''); setParams({}, { replace: true }); }}><X className="h-4 w-4" /></button>}
            </div>
          </div>

          {rounds.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Round">
                {[{ key: 'all' as RoundPick, label: 'All rounds' }, ...rounds.map((r) => ({ key: r.round_no as RoundPick, label: `${r.title} · ${r.approved} of ${r.papers} approved` }))].map((r) => (
                  <button key={String(r.key)} type="button" aria-pressed={round === r.key} onClick={() => setRound(r.key)}
                    className={cn('rounded-full border px-3 py-1 text-sm', round === r.key ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                    {r.label}
                  </button>
                ))}
              </div>
              {picked && (
                <p className="text-sm text-muted-foreground">
                  {picked.title} runs {roundDates(picked)}: {plural(picked.papers, 'paper')} submitted, {picked.approved} approved
                  {picked.papers > picked.approved ? `, ${picked.papers - picked.approved} still in validation or approval` : ''}.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
                className={cn('rounded-full border px-3 py-1 text-sm', filter === f.key ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                {f.label} ({counts[f.key]})
              </button>
            ))}
          </div>

          {!departments.length && <Card><CardContent className="p-6 text-sm text-muted-foreground">No approved papers yet this term.</CardContent></Card>}
          {departments.map((d) => (
            <DepartmentCard key={d.department} d={d} papers={d.papers.filter(shown)} round={round} selected={selected} onToggle={toggle}
              onAction={(kind, paper) => (kind === 'store' ? setDialog({ kind, ids: [paper.id] }) : kind === 'print' ? pack([paper.id]) : setDialog({ kind, paper }))}
              onCard={(p) => void pdf('labels', [p.id], 1)} />
          ))}
        </>
      )}

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 flex justify-center px-3 lg:bottom-4">
          <div className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border bg-background px-3 py-2 shadow-lg">
            <span className="text-sm">{selected.size} selected</span>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button size="sm" onClick={() => pack([...selected])}><Printer className="mr-1 h-4 w-4" />Print papers</Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void pdf('list', [...selected])}>
              {busy === 'list' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileText className="mr-1 h-4 w-4" />}Print list
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void pdf('list', [...selected], perPage, true)}
              aria-label="Download the print list" title="Download the print list"><FileDown className="h-4 w-4" /></Button>
            <span className="inline-flex items-center overflow-hidden rounded-md border">
              <Button size="sm" variant="ghost" className="rounded-none" disabled={!!busy} onClick={() => void pdf('labels', [...selected])}>
                {busy === 'labels' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Tag className="mr-1 h-4 w-4" />}Labels
              </Button>
              <select className="h-9 border-l bg-background px-1.5 text-sm" value={perPage} aria-label="Labels on each A4 page"
                onChange={(e) => { const n = Number(e.target.value) as LabelsPerPage; setPerPage(n); setLabelsPerPage(n); }}>
                <option value={1}>1 a page</option><option value={2}>2 a page</option><option value={4}>4 a page</option>
              </select>
              <Button size="sm" variant="ghost" className="rounded-none border-l" disabled={!!busy} onClick={() => void pdf('labels', [...selected], perPage, true)}
                aria-label="Download the labels" title="Download the labels"><FileDown className="h-4 w-4" /></Button>
            </span>
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'date', ids: [...selected] })}><CalendarDays className="mr-1 h-4 w-4" />Set day</Button>
            <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'store', ids: [...selected].filter((id) => !all.find((p) => p.id === id)?.print_status) })}>
              <PackageCheck className="mr-1 h-4 w-4" />Printed and stored
            </Button>
          </div>
        </div>
      )}

      {dialog?.kind === 'store' && <StoreDialog ids={dialog.ids} papers={all} onClose={() => setDialog(null)} onDone={() => setSelected(new Set())} />}
      {dialog?.kind === 'date' && <DateDialog ids={dialog.ids} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'reprint' && <ReprintDialog paper={dialog.paper} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'issue' && <IssueDialog paper={dialog.paper} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'undo' && <UndoDialog paper={dialog.paper} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'log' && <LogDialog paper={dialog.paper} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'pack' && <PrintPack papers={dialog.papers} onClose={() => { setDialog(null); setSelected(new Set()); }} />}
    </div>
  );
}

type Action = 'store' | 'print' | 'reprint' | 'issue' | 'undo' | 'log';

function DepartmentCard({ d, papers, round, selected, onToggle, onAction, onCard }: {
  d: PrintDepartment; papers: PrintPaper[]; round: RoundPick; selected: Set<string>; onToggle: (id: string, on: boolean) => void;
  onAction: (k: Action, p: PrintPaper) => void; onCard: (p: PrintPaper) => void;
}) {
  // Papers by assessment day (then slot); those without one last.
  const groups = useMemo(() => {
    const m = new Map<string, PrintPaper[]>();
    for (const p of papers) { const k = p.administer_on ?? ''; m.set(k, [...(m.get(k) ?? []), p]); }
    for (const list of m.values()) list.sort((a, b) => (a.administer_slot ?? 99) - (b.administer_slot ?? 99));
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [papers]);
  const allOn = papers.length > 0 && papers.every((p) => selected.has(p.id));
  const timetables = d.timetables.filter((t) => round === 'all' || t.round_no === round);

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{d.department}</h2>
          {papers.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={allOn} onCheckedChange={(v) => papers.forEach((p) => onToggle(p.id, !!v))} aria-label={`Select all papers of ${d.department}`} />Select all
            </label>
          )}
        </div>
        {/* The department's timetable for the round: the day for each paper. */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">
          <CalendarRange className="h-4 w-4 shrink-0" />
          {timetables.length ? timetables.map((t) => (
            <Button key={t.round_no} size="sm" variant="outline"
              onClick={() => downloadStored(t.storage_path, t.file_name).catch((e) => toast({ title: 'Could not open it', description: errText(e), variant: 'destructive' }))}>
              <FileDown className="mr-1 h-4 w-4" />{roundTitle(t.round_no)} timetable
            </Button>
          )) : <span className="text-muted-foreground">{round === 'all' ? 'No timetables from the department yet.' : `No ${roundTitle(round)} timetable from the department yet.`}</span>}
        </div>
        {!papers.length ? <p className="text-sm text-muted-foreground">Nothing here in this view.</p> : groups.map(([date, list]) => (
          <div key={date || 'none'} className="space-y-1.5">
            <p className={cn('flex items-center gap-1.5 text-sm font-medium', date === today() && 'text-primary')}>
              <CalendarDays className="h-4 w-4" />{date ? `${day(date, true)}${date === today() ? ' · today' : ''}` : 'No day yet: the HOD plans it on the timetables page'}
            </p>
            <ul className="divide-y rounded-md border">
              {list.map((p) => <PaperRow key={p.id} p={p} checked={selected.has(p.id)} onToggle={onToggle} onAction={onAction} onCard={onCard} />)}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function PaperRow({ p, checked, onToggle, onAction, onCard }: {
  p: PrintPaper; checked: boolean; onToggle: (id: string, on: boolean) => void; onAction: (k: Action, p: PrintPaper) => void; onCard: (p: PrintPaper) => void;
}) {
  const plan = usePlanDays();
  const { data: settings } = useAssessmentSettings();
  const slots = settings?.slots?.length ? settings.slots : DEFAULT_SLOTS;
  const sheets = sheetsOf(p);
  const setDay = async (date: string | null, slot: number | null) => {
    try {
      await plan.mutateAsync([{ id: p.id, date, slot: date ? slot : null }]);
      toast({ title: date ? `${p.label} set for ${day(date, true)}${slot ? `, ${slotLabel(slots, slot)}` : ''}` : `${p.label}: day cleared` });
    } catch (e) { toast({ title: 'Day not set', description: errText(e), variant: 'destructive' }); }
  };
  return (
    <li className="flex gap-3 p-3 text-sm">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(v) => onToggle(p.id, !!v)} aria-label={`Select ${p.label} ${p.unit_code}`} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold">{p.label}</span>
          <span className="min-w-0 break-words">{p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''} · Class {p.class_code}</span>
          {p.end_of_session && <Badge variant="outline" className="border-violet-400 text-violet-800 dark:text-violet-200">{END_OF_SESSION_LABEL}</Badge>}
          {p.special_printing && <Badge variant="outline" className="border-amber-500 text-amber-800 dark:text-amber-200">Special printing</Badge>}
          <CorrectionBadge round={p.correction_round} active={false} />
        </div>
        <p className="text-muted-foreground">
          <UserRound className="mr-1 inline h-3.5 w-3.5" />{p.trainer || 'Trainer not found'} · {CATEGORY[p.category]?.label} · {p.candidates} candidates
          {' · '}{sheets === null ? <span className="text-amber-700 dark:text-amber-300">page count missing</span> : `${sheets} sheets`}
          {p.issue_code && <> · code <span className="font-mono">{p.issue_code}</span></>}
        </p>
        <p className="text-muted-foreground">
          {(p.files || []).map((f) => `${f.kind === 'CANDIDATE_TOOL' ? "Candidate's tool" : f.kind === 'ASSESSOR_GUIDE' ? "Assessor's guide" : 'Checklist'} ${f.copies} × ${f.pages ?? '?'} p`).join(' · ')}
          {p.special_printing && p.printing_notes ? <span className="block font-medium text-amber-800 dark:text-amber-300">Special: {p.printing_notes}</span> : null}
        </p>
        {p.files?.length || p.last_review_id ? (
          <div className="flex flex-wrap items-center gap-2">
            {p.files?.length ? (
              <PaperFiles files={p.files} title={`${p.label} ${p.unit_code}`}
                onOpen={(f) => void logPaperDownload(p.id, f.file_name).catch(() => undefined)} />
            ) : null}
            {p.last_review_id && <ValidationReportButton reviewId={p.last_review_id} name={`${p.label} ${p.unit_code} ${p.class_code}`} />}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <StatusLine p={p} />
          {p.print_status !== 'ISSUED' && (
            <span className="ml-auto flex flex-wrap items-center gap-1.5 text-muted-foreground">
              <CalendarDays className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Day</span>
              <Input type="date" className="h-8 w-40" value={p.administer_on ?? ''} min={today()} disabled={plan.isPending}
                onChange={(e) => void setDay(e.target.value || null, p.administer_slot)} aria-label={`Assessment day of ${p.label} ${p.unit_code}`} />
              <select className="h-8 rounded-md border bg-background px-1.5 text-sm text-foreground disabled:opacity-60" value={p.administer_slot ?? ''}
                disabled={plan.isPending || !p.administer_on} aria-label={`Slot of ${p.label} ${p.unit_code}`}
                onChange={(e) => void setDay(p.administer_on, e.target.value ? Number(e.target.value) : null)}>
                <option value="">Slot…</option>
                {slots.map((_, i) => <option key={i} value={i + 1}>{slotLabel(slots, i + 1)}</option>)}
              </select>
            </span>
          )}
        </div>
        {p.print_status === 'STORED' && p.administer_on && p.administer_on !== today() && (
          <p className="flex items-center gap-1 text-muted-foreground"><Clock className="h-3.5 w-3.5" />Issue on {day(p.administer_on, true)}{p.slot ? `, ${p.slot}` : ''}.</p>
        )}

        <div className="flex flex-wrap gap-2">
          {!p.print_status && <Button size="sm" onClick={() => onAction('print', p)}><Printer className="mr-1 h-4 w-4" />Print</Button>}
          {p.print_status === 'STORED' && <Button size="sm" onClick={() => onAction('issue', p)}><Send className="mr-1 h-4 w-4" />Issue</Button>}
          {p.print_status === 'ISSUED' && !p.received_at && <Button size="sm" variant="outline" onClick={() => onAction('undo', p)}><RotateCcw className="mr-1 h-4 w-4" />Undo issue</Button>}
          <Button size="sm" variant="outline" onClick={() => onCard(p)}><Tag className="mr-1 h-4 w-4" />Envelope label</Button>
          {p.print_status && <Button size="sm" variant="ghost" onClick={() => onAction('reprint', p)}><Printer className="mr-1 h-4 w-4" />Reprint</Button>}
          <Button size="sm" variant="ghost" onClick={() => onAction('log', p)}><History className="mr-1 h-4 w-4" />History</Button>
        </div>
      </div>
    </li>
  );
}

function StatusLine({ p }: { p: PrintPaper }) {
  if (!p.print_status) return <Badge variant="outline" className="border-sky-300 text-sky-800 dark:text-sky-200">To print</Badge>;
  if (p.print_status === 'STORED') {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200"><Archive className="mr-1 h-3.5 w-3.5" />In store</Badge>
        <span className="text-muted-foreground">{p.store_location ? `${p.store_location} · ` : ''}{time(p.stored_at)}{p.print_count > 1 ? ` · printed ${p.print_count} times` : ''}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge variant="outline" className="border-emerald-500 text-emerald-800 dark:text-emerald-200"><Send className="mr-1 h-3.5 w-3.5" />Issued</Badge>
      <span>to <span className="font-medium">{p.issued_to_name}</span> · {time(p.issued_at)}{p.stand_in_reason ? ` · ${p.stand_in_reason}` : ''}</span>
      {p.received_at
        ? <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" />Receipt confirmed</span>
        : <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><AlertTriangle className="h-3.5 w-3.5" />Not yet confirmed</span>}
    </span>
  );
}

function Chips({ options, onPick }: { options: string[]; onPick: (s: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((r) => <button key={r} type="button" onClick={() => onPick(r)} className="rounded-full border px-2.5 py-0.5 text-left text-sm hover:bg-muted">{r}</button>)}
    </div>
  );
}

function StoreDialog({ ids, papers, onClose, onDone }: { ids: string[]; papers: PrintPaper[]; onClose: () => void; onDone: () => void }) {
  const rec = useRecordPrinting();
  const [location, setLocation] = useState('');
  const chosen = papers.filter((p) => ids.includes(p.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{chosen.length ? `${plural(chosen.length, 'paper')} printed, sealed and stored?` : 'Nothing to record'}</DialogTitle>
          <DialogDescription>
            {chosen.length ? 'Each paper is sealed in its envelope with its label. The trainers are told the papers are ready to collect on the day.'
              : 'The papers chosen are already printed. Use Reprint on a paper to print it again, with a reason.'}
          </DialogDescription>
        </DialogHeader>
        {chosen.length > 0 && (
          <>
            <ul className="max-h-40 overflow-y-auto rounded-md border text-sm">
              {chosen.map((p) => <li key={p.id} className="border-b px-3 py-1.5 last:border-0"><span className="font-medium">{p.label}</span> {p.unit_code} · {p.class_code}</li>)}
            </ul>
            <div><Label htmlFor="store-at">Where they are stored (optional)</Label>
              <Input id="store-at" className="mt-1" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="For example: Strong room, cabinet 2" /></div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {chosen.length > 0 && (
            <Button disabled={rec.isPending} onClick={async () => {
              try {
                const r = await rec.mutateAsync({ ids: chosen.map((p) => p.id), location });
                toast({ title: `${plural(r.done, 'paper')} in store`, description: r.skipped.length ? `Not recorded: ${r.skipped.map((x) => `${x.tool} (${x.reason})`).join('; ')}` : 'The trainers are told.' });
                onDone(); onClose();
              } catch (e) { toast({ title: 'Not recorded', description: errText(e), variant: 'destructive' }); }
            }}>{rec.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Printed and stored</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DateDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const plan = usePlanDays();
  const { data: settings } = useAssessmentSettings();
  const slots = settings?.slots?.length ? settings.slots : DEFAULT_SLOTS;
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Day for {plural(ids.length, 'paper')}</DialogTitle>
          <DialogDescription>Normally the HOD plans the days. Set them here only to correct one.</DialogDescription>
        </DialogHeader>
        <Input type="date" value={date} min={today()} onChange={(e) => setDate(e.target.value)} aria-label="Assessment day" />
        <select className="h-10 rounded-md border bg-background px-2 text-sm" value={slot} onChange={(e) => setSlot(e.target.value)} aria-label="Slot">
          <option value="">No slot</option>
          {slots.map((_, i) => <option key={i} value={i + 1}>{slotLabel(slots, i + 1)}</option>)}
        </select>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!date || plan.isPending} onClick={async () => {
            try {
              const n = await plan.mutateAsync(ids.map((id) => ({ id, date, slot: slot ? Number(slot) : null })));
              toast({ title: `${plural(n, 'paper')} set for ${day(date, true)}` }); onClose();
            } catch (e) { toast({ title: 'Day not set', description: errText(e), variant: 'destructive' }); }
          }}>{plan.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Set day</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReprintDialog({ paper, onClose }: { paper: PrintPaper; onClose: () => void }) {
  const rec = useRecordPrinting();
  const [reason, setReason] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Reprint {paper.label} · {paper.unit_code}?</DialogTitle>
          <DialogDescription>A reprint is recorded in the paper's history with its reason. Destroy spoilt copies.</DialogDescription>
        </DialogHeader>
        <Chips options={REPRINT_REASONS} onPick={(r) => setReason(r)} />
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is printed again" aria-label="Why it is printed again" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!reason.trim() || rec.isPending} onClick={async () => {
            try { await rec.mutateAsync({ ids: [paper.id], reprintReason: reason }); toast({ title: `${paper.label} reprint recorded` }); onClose(); }
            catch (e) { toast({ title: 'Not recorded', description: errText(e), variant: 'destructive' }); }
          }}>{rec.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Record reprint</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IssueDialog({ paper, onClose }: { paper: PrintPaper; onClose: () => void }) {
  const issue = useIssuePaper();
  const [other, setOther] = useState(false);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const { data: staff = [], isLoading } = useStandIns(other ? paper.id : null);
  const notToday = paper.administer_on && paper.administer_on !== today();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Issue {paper.label} · {paper.unit_code}</DialogTitle>
          <DialogDescription>Class {paper.class_code} · {paper.candidates} candidates{paper.issue_code ? ` · code ${paper.issue_code}` : ''}. The collector signs the department's issue register and confirms receipt in the system.</DialogDescription>
        </DialogHeader>
        {notToday && (
          <p className="flex items-start gap-2 rounded-md border border-amber-400 bg-amber-50 p-2 text-sm dark:bg-amber-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />This paper is set for {day(paper.administer_on, true)}{paper.slot ? `, ${paper.slot}` : ''}. Papers are normally collected on the day of the assessment.
          </p>
        )}
        <div className="inline-flex w-fit overflow-hidden rounded-md border" role="group" aria-label="Collected by">
          {[false, true].map((v) => (
            <button key={String(v)} type="button" aria-pressed={other === v} onClick={() => setOther(v)}
              className={cn('px-3 py-1.5 text-sm', other === v ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {v ? 'Someone else' : `The trainer: ${paper.trainer ?? ''}`}
            </button>
          ))}
        </div>
        {other && (
          <div className="space-y-2">
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger aria-label="Who collects it"><SelectValue placeholder={isLoading ? 'Loading staff…' : `Staff of ${paper.department}`} /></SelectTrigger>
              <SelectContent>{staff.map((s) => <SelectItem key={s.user_id} value={s.user_id}>{s.full_name}</SelectItem>)}</SelectContent>
            </Select>
            <Chips options={STAND_IN_REASONS} onPick={(r) => setReason(r)} />
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the trainer is not collecting it" aria-label="Why the trainer is not collecting it" />
            <p className="text-sm text-muted-foreground">The trainer is told who collected it.</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={issue.isPending || (other && (!to || !reason.trim()))} onClick={async () => {
            try {
              await issue.mutateAsync({ id: paper.id, to: other ? to : null, reason: other ? reason : undefined });
              toast({ title: `${paper.label} issued`, description: 'They are asked to confirm receipt.' });
              onClose();
            } catch (e) { toast({ title: 'Not issued', description: errText(e), variant: 'destructive' }); }
          }}>{issue.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Issue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UndoDialog({ paper, onClose }: { paper: PrintPaper; onClose: () => void }) {
  const undo = useUndoIssue();
  const [reason, setReason] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Undo the issue of {paper.label}?</DialogTitle>
          <DialogDescription>It goes back to the store. Only before {paper.issued_to_name ?? 'the collector'} confirms receiving it.</DialogDescription>
        </DialogHeader>
        <Chips options={UNDO_REASONS} onPick={(r) => setReason(r)} />
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" aria-label="Why the issue is undone" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!reason.trim() || undo.isPending} onClick={async () => {
            try { await undo.mutateAsync({ id: paper.id, reason }); toast({ title: `${paper.label} back in store` }); onClose(); }
            catch (e) { toast({ title: 'Not undone', description: errText(e), variant: 'destructive' }); }
          }}>{undo.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Undo issue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const LOG_LABEL: Record<string, string> = {
  DATE_SET: 'Day set', DOWNLOADED: 'File opened', PRINTED: 'Printed, sealed and stored', REPRINTED: 'Reprinted',
  ISSUED: 'Issued', ISSUE_UNDONE: 'Issue undone', RECEIVED: 'Receipt confirmed',
};
function LogDialog({ paper, onClose }: { paper: PrintPaper; onClose: () => void }) {
  const { data = [], isLoading } = usePrintLog(paper.id);
  const detail = (e: { action: string; detail: Record<string, unknown> }) => {
    const d = e.detail || {};
    if (e.action === 'DATE_SET') return d.date ? `${day(String(d.date), true)}${d.slot ? `, ${String(d.slot)}` : ''}` : 'cleared';
    if (e.action === 'DOWNLOADED') return String(d.file ?? '');
    if (e.action === 'ISSUED') return `to ${String(d.to ?? '')}`;
    if (e.action === 'PRINTED' && d.location) return String(d.location);
    return '';
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>History of {paper.label} · {paper.unit_code}</DialogTitle>
          <DialogDescription>Class {paper.class_code}{paper.issue_code ? ` · code ${paper.issue_code}` : ''}</DialogDescription>
        </DialogHeader>
        {isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : !data.length ? <p className="text-sm text-muted-foreground">Nothing recorded yet.</p> : (
          <ol className="space-y-2 text-sm">
            {data.map((e) => (
              <li key={e.id} className="rounded-md border p-2">
                <span className="font-medium">{LOG_LABEL[e.action] ?? e.action}</span>{detail(e) ? ` · ${detail(e)}` : ''}
                {e.reason && <span className="block">{e.reason}</span>}
                <span className="block text-muted-foreground">{time(e.at)}{e.actor_name ? ` · ${e.actor_name}` : ''}</span>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
