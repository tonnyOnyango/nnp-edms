import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Loader2, Lock, Plus, Save, Settings2 } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { isDemoDepartment } from '@/lib/demo';
import { useAcademicSessions } from '@/hooks/useAcademicSession';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';
import {
  useAssessmentPeriods, useAssessmentSettings, useSavePeriod, useUpdateAssessmentSettings,
  type AssessmentPeriod, type AssessmentSettings, type TimetableMode,
} from '@/hooks/useAssessment';
import { CATEGORY, categoriesFor, type UnitType } from '@/lib/assessment';
import { TemplateCard, WordingCard } from '@/components/assessment/AssessmentTextSettings';
import { UNIT_DOC_CHOICES } from '@/hooks/useUnitDocuments';
import { ScheduleEditor, type SchedulePeriod } from '@/components/assessment/ScheduleEditor';

const LEVEL_CHOICES = [3, 4, 5, 6, 7];
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const toDateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const fromDateInput = (v: string, endOfDay = false) => (v ? new Date(`${v}T${endOfDay ? '23:59:59' : '00:00:00'}`).toISOString() : null);

export default function Assessments() {
  const { activeRole, currentUser } = useAuth();
  const allowed = activeRole === 'SUPER_ADMIN' || activeRole === 'EXAM_OFFICER';
  if (!allowed) {
    return (
      <div>
        <PageHeader title="Assessments" />
        <p className="text-sm text-muted-foreground">This page is for the system administrator and the Assessment Officer.</p>
      </div>
    );
  }
  const canEditSettings = activeRole === 'SUPER_ADMIN' && !isDemoDepartment(currentUser?.department);
  return (
    <div className="space-y-4">
      <PageHeader title="Assessments" subtitle="Formative assessment periods and the rules every unit is assessed by" />
      <PeriodsCard />
      <RulesCard />
      <SettingsCard canEdit={canEditSettings} />
      <WordingCard canEdit={canEditSettings} />
      <TemplateCard canEdit={canEditSettings} />
    </div>
  );
}

function PeriodsCard() {
  const { data: periods = [], isLoading } = useAssessmentPeriods();
  const { data: sessions = [] } = useAcademicSessions();
  const save = useSavePeriod();
  const [open, setOpen] = useState(false);
  const current = sessions.find((s) => s.is_current) ?? sessions[0];
  const [termKey, setTermKey] = useState('');
  const [opens, setOpens] = useState(new Date().toISOString().slice(0, 10));
  const [closes, setCloses] = useState('');
  const [notes, setNotes] = useState('');
  useEffect(() => { if (!termKey && current) setTermKey(`${current.session_year}|${current.session_term}`); }, [current, termKey]);

  const create = async () => {
    const [y, t] = termKey.split('|');
    if (!y || !t) { toast({ title: 'Choose the term', variant: 'destructive' }); return; }
    if (closes && closes < opens) { toast({ title: 'The closing date is before the opening date', variant: 'destructive' }); return; }
    try {
      await save.mutateAsync({
        session_year: Number(y), session_term: t, kind: 'FORMATIVE',
        title: `Formative assessments, ${sessionLabel(Number(y), t as SessionTerm)}`,
        opens_at: fromDateInput(opens)!, closes_at: fromDateInput(closes, true), notes: notes.trim() || null, status: 'OPEN',
      });
      toast({ title: 'Period opened', description: 'Trainers can submit formative assessment tools for this term.' });
      setOpen(false); setCloses(''); setNotes('');
    } catch (e) {
      toast({ title: 'Could not open the period', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };
  const setStatus = async (p: AssessmentPeriod, status: 'OPEN' | 'CLOSED') => {
    try {
      await save.mutateAsync({ id: p.id, status });
      toast({ title: status === 'OPEN' ? 'Period reopened' : 'Period closed' });
    } catch (e) {
      toast({ title: 'Could not change the period', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };
  const setCloseDate = async (p: AssessmentPeriod, v: string) => {
    try { await save.mutateAsync({ id: p.id, closes_at: fromDateInput(v, true) }); toast({ title: 'Closing date saved' }); }
    catch (e) { toast({ title: 'Could not save the date', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
  };

  return (
    <Card>
      <CardHeader className="pb-3 flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base flex items-center gap-2"><CalendarRange className="w-4 h-4 text-primary" />Formative assessment periods</CardTitle>
          <p className="text-sm text-muted-foreground mt-1">One period per training session, with its formative schedule. Trainers submit as many oral (FO), written (FT) and practical (FP) assessments as they need.</p>
        </div>
        {!open && <Button size="sm" onClick={() => setOpen(true)}><Plus className="w-4 h-4 mr-1" />Open a period</Button>}
      </CardHeader>
      <CardContent className="space-y-3">
        {open && (
          <div className="rounded-lg border p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label>Term</Label>
                <Select value={termKey} onValueChange={setTermKey}>
                  <SelectTrigger className="mt-1.5"><SelectValue placeholder="Choose the term" /></SelectTrigger>
                  <SelectContent>
                    {sessions.map((s) => (
                      <SelectItem key={s.id} value={`${s.session_year}|${s.session_term}`}>
                        {sessionLabel(s.session_year, s.session_term)}{s.is_current ? ' (current)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Opens</Label><Input className="mt-1.5" type="date" value={opens} onChange={(e) => setOpens(e.target.value)} /></div>
              <div><Label>Submissions close (optional)</Label><Input className="mt-1.5" type="date" value={closes} onChange={(e) => setCloses(e.target.value)} /></div>
            </div>
            <div><Label>Notes for trainers (optional)</Label><Textarea className="mt-1.5" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Submit FT1 and FO1 tools by the end of week 4." /></div>
            <div className="flex gap-2">
              <Button size="sm" onClick={create} disabled={save.isPending}>{save.isPending && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}Open period</Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
        {isLoading ? <Loader2 className="w-5 h-5 animate-spin text-primary" /> : periods.length === 0 ? (
          <p className="text-sm text-muted-foreground">No period opened yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {periods.map((p) => (
              <li key={p.id} className="p-3 space-y-3">
                <div className="flex flex-col xl:flex-row xl:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-medium flex items-center gap-2 flex-wrap">
                    {p.title}
                    <Badge variant={p.status === 'OPEN' ? 'default' : 'secondary'}>{p.status === 'OPEN' ? 'Open' : 'Closed'}</Badge>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Opened {day(p.opens_at)}{p.created_by_name ? ` by ${p.created_by_name}` : ''}{p.closes_at ? ` · closes ${day(p.closes_at)}` : ' · no closing date'}
                  </p>
                  {p.notes && <p className="text-sm text-muted-foreground mt-0.5">{p.notes}</p>}
                </div>
                <TermOptions p={p} />
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">Closes
                    <Input type="date" className="h-9 w-[160px]" aria-label="Closing date" defaultValue={toDateInput(p.closes_at)}
                      onBlur={(e) => { if (e.target.value !== toDateInput(p.closes_at)) setCloseDate(p, e.target.value); }} />
                  </label>
                  {p.status === 'OPEN'
                    ? <Button size="sm" variant="outline" onClick={() => setStatus(p, 'CLOSED')} disabled={save.isPending}>Close</Button>
                    : <Button size="sm" variant="outline" onClick={() => setStatus(p, 'OPEN')} disabled={save.isPending}>Reopen</Button>}
                </div>
                </div>
                {p.status === 'OPEN' && <ScheduleEditor p={p as SchedulePeriod} />}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RulesCard() {
  const { data: s } = useAssessmentSettings();
  const levels = s?.levels ?? [4, 5, 6];
  const min = s?.minimum_per_category ?? 3;
  const cell = (t: UnitType, l: number) => categoriesFor(t, l).map((c) => `${CATEGORY[c].label} (${CATEGORY[c].code})`).join(' + ');
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">How each unit is assessed</CardTitle>
        <p className="text-sm text-muted-foreground">Trainers confirm each unit's type and level once, when they register the unit. Each unit needs at least {min} theory assessments per class each term (oral at Level 4, written from Level 5). Core units also need practicals: at least {min}, and the same number as theory (3 and 3, 4 and 4).</p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted-foreground"><th className="py-2 pr-3 font-medium">Unit type</th>{levels.map((l) => <th key={l} className="py-2 pr-3 font-medium">Level {l}</th>)}</tr></thead>
          <tbody className="divide-y">
            {(['BASIC', 'COMMON', 'CORE'] as UnitType[]).map((t) => (
              <tr key={t}><td className="py-2 pr-3 font-medium">{t[0] + t.slice(1).toLowerCase()}</td>{levels.map((l) => <td key={l} className="py-2 pr-3">{cell(t, l)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function SettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data: s, isLoading } = useAssessmentSettings();
  const update = useUpdateAssessmentSettings();
  const [form, setForm] = useState<AssessmentSettings | null>(null);
  useEffect(() => { if (s) setForm(s); }, [s]);
  const dirty = useMemo(() => !!s && !!form && JSON.stringify(form) !== JSON.stringify(s), [s, form]);
  if (isLoading || !form) return null;

  const num = (k: keyof AssessmentSettings) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) || 0 });
  const toggleLevel = (l: number) => setForm({ ...form, levels: form.levels.includes(l) ? form.levels.filter((x) => x !== l) : [...form.levels, l].sort() });
  const saveAll = async () => {
    if (!form.levels.length) { toast({ title: 'Keep at least one level', variant: 'destructive' }); return; }
    if (form.minimum_committee_size < 3 || form.minimum_committee_size % 2 === 0) { toast({ title: 'Committee size must be an odd number, 3 or more', variant: 'destructive' }); return; }
    try {
      await update.mutateAsync({
        dp_stage_enabled: form.dp_stage_enabled, spare_copies: form.spare_copies,
        minimum_per_category: form.minimum_per_category, minimum_committee_size: form.minimum_committee_size, levels: form.levels,
        required_unit_docs: form.required_unit_docs,
      });
      toast({ title: 'Assessment settings saved' });
    } catch (e) {
      toast({ title: 'Could not save', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><Settings2 className="w-4 h-4 text-primary" />Assessment settings</CardTitle>
        {!canEdit && <p className="text-sm text-muted-foreground flex items-center gap-1"><Lock className="w-3.5 h-3.5" />Only the system administrator can change these.</p>}
      </CardHeader>
      <CardContent>
        <fieldset disabled={!canEdit} className="space-y-4">
          <label className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <span>
              <span className="font-medium block">Deputy Principal (Academics) step</span>
              <span className="text-sm text-muted-foreground">When off, papers go from the IQAO straight to the Assessment Officer, and the IQAO's step becomes both (for example "Verify and approve"). The validation committee report always reaches the DP either way.</span>
            </span>
            <Switch checked={form.dp_stage_enabled} onCheckedChange={(v) => setForm({ ...form, dp_stage_enabled: v })} disabled={!canEdit} />
          </label>
          <div className="rounded-lg border p-3 space-y-2">
            <span className="font-medium block">Unit documents before formative assessments</span>
            <span className="text-sm text-muted-foreground block">A trainer adds and submits formative assessments for a unit only after uploading these for the unit this term (any state but rejected).</span>
            {UNIT_DOC_CHOICES.map((d) => (
              <label key={d} className="flex items-center justify-between gap-4 text-sm">
                <span>{d}</span>
                <Switch checked={form.required_unit_docs.includes(d)} disabled={!canEdit}
                  onCheckedChange={(v) => setForm({ ...form, required_unit_docs: v ? UNIT_DOC_CHOICES.filter((x) => x === d || form.required_unit_docs.includes(x)) : form.required_unit_docs.filter((x) => x !== d) })} />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-xl">
            <div><Label>Minimum per unit each term</Label><Input className="mt-1.5" type="number" min={1} max={20} value={form.minimum_per_category} onChange={num('minimum_per_category')} /></div>
            <div><Label>Spare copies per paper</Label><Input className="mt-1.5" type="number" min={0} max={20} value={form.spare_copies} onChange={num('spare_copies')} /></div>
            <div><Label>Smallest validation committee</Label><Input className="mt-1.5" type="number" min={3} max={15} step={2} value={form.minimum_committee_size} onChange={num('minimum_committee_size')} />
              <p className="mt-1 text-sm text-muted-foreground">An odd number, so decisions can't tie.</p></div>
          </div>
          <div>
            <Label>Levels offered</Label>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {LEVEL_CHOICES.map((l) => (
                <Button key={l} type="button" size="sm" variant={form.levels.includes(l) ? 'default' : 'outline'} onClick={() => toggleLevel(l)}>Level {l}</Button>
              ))}
            </div>
          </div>
                    {canEdit && (
            <Button onClick={saveAll} disabled={!dirty || update.isPending}>
              {update.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}Save settings
            </Button>
          )}
        </fieldset>
      </CardContent>
    </Card>
  );
}

const TIMETABLE_MODES = [
  { key: 'OFF', label: 'Not collected' },
  { key: 'OPTIONAL', label: 'Optional' },
  { key: 'MANDATORY', label: 'Expected' },
] as const;

/** Per term: the department timetable and End of Training Session papers. */
function TermOptions({ p }: { p: AssessmentPeriod }) {
  const save = useSavePeriod();
  const set = async (patch: Partial<AssessmentPeriod>, done: string) => {
    try { await save.mutateAsync({ id: p.id, ...patch }); toast({ title: done }); }
    catch (e) { toast({ title: 'Not saved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
  };
  return (
    <div className="flex flex-col gap-2 text-sm xl:w-[26rem]">
      <label className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">Department timetables (one per round)</span>
        <Select value={p.timetable_mode} onValueChange={(v) => set({ timetable_mode: v as TimetableMode },
          v === 'MANDATORY' ? 'Department timetables expected: HODs are reminded before each round, and missing ones are flagged' : v === 'OFF' ? 'Department timetables not collected' : 'Department timetables optional: no reminders')}>
          <SelectTrigger className="h-9 w-[150px]" aria-label="Department timetable"><SelectValue /></SelectTrigger>
          <SelectContent>{TIMETABLE_MODES.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      <label className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">End of Training Session submissions</span>
        <Switch checked={p.eots_enabled} disabled={save.isPending} aria-label="End of Training Session papers"
          onCheckedChange={(v) => set({ eots_enabled: v }, v ? 'End of Training Session submissions open' : 'End of Training Session submissions closed')} />
      </label>
      {p.eots_changed_by_name && (
        <p className="text-right text-muted-foreground">
          {p.eots_enabled ? 'Opened' : 'Closed'} by {p.eots_changed_by_name}{p.eots_changed_at ? `, ${day(p.eots_changed_at)}` : ''}
        </p>
      )}
      {p.eots_enabled && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-muted-foreground">Trainers submit between (optional)</span>
          <Input type="date" className="h-9 w-[150px]" aria-label="End of Training Session from" defaultValue={p.eots_from ?? ''}
            onBlur={(e) => { if ((e.target.value || null) !== p.eots_from) set({ eots_from: e.target.value || null }, 'Date saved'); }} />
          <Input type="date" className="h-9 w-[150px]" aria-label="End of Training Session to" defaultValue={p.eots_to ?? ''}
            onBlur={(e) => { if ((e.target.value || null) !== p.eots_to) set({ eots_to: e.target.value || null }, 'Date saved'); }} />
        </div>
      )}
    </div>
  );
}
