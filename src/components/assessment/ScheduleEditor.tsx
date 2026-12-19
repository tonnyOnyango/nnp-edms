// The Assessment Officer's formative schedule for one training session: the
// rounds and their dates (at least 3, plus the End of Training Session round),
// when papers are due, how early trainers are reminded, and the approved memo.
// Publishing tells every member of staff by notification and email.

import { useEffect, useMemo, useState } from 'react';
import { FileDown, Loader2, Megaphone, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { DEFAULT_SLOTS, useAssessmentSettings, useSavePeriod, type AssessmentPeriod, type DaySlot } from '@/hooks/useAssessment';
import {
  EOTS_ROUND, downloadStored, roundOrder, roundTitle, shortDay, usePeriodRounds, usePublishSchedule, useSaveRounds,
  useSetScheduleMemo, useSetSlots, type Round,
} from '@/hooks/useFormativeSchedule';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const REMINDER_DAYS = [3, 5, 7, 10, 14];
const MIN_ROUNDS = 3;
const sameRounds = (a: Round[], b: Round[]) =>
  a.length === b.length && a.every((r) => b.some((x) => x.round_no === r.round_no && x.starts_on === r.starts_on && x.ends_on === r.ends_on));

export type SchedulePeriod = AssessmentPeriod & {
  papers_due_on?: string | null; reminder_days?: number;
  schedule_path?: string | null; schedule_file_name?: string | null; schedule_uploaded_at?: string | null; schedule_uploaded_by_name?: string | null;
  schedule_published_at?: string | null; schedule_published_by_name?: string | null;
};

export function ScheduleEditor({ p }: { p: SchedulePeriod }) {
  const { data, isLoading } = usePeriodRounds(p.id);
  const saved = useMemo(() => data ?? [], [data]);
  const saveRounds = useSaveRounds();
  const savePeriod = useSavePeriod();
  const memo = useSetScheduleMemo();
  const publish = usePublishSchedule();
  const [rounds, setRounds] = useState<Round[]>([]);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setRounds(saved.map((r) => ({ ...r }))); }, [saved]);

  const ordinary = rounds.filter((r) => r.round_no !== EOTS_ROUND);
  const hasEots = rounds.some((r) => r.round_no === EOTS_ROUND);
  const dirty = !sameRounds(rounds, saved);
  const savedOrdinary = saved.filter((r) => r.round_no !== EOTS_ROUND).length;
  const sorted = useMemo(() => [...rounds].sort((a, b) => roundOrder(a.round_no) - roundOrder(b.round_no)), [rounds]);

  const set = (n: number, patch: Partial<Round>) => setRounds((rs) => rs.map((r) => (r.round_no === n ? { ...r, ...patch } : r)));
  const add = (n: number) => setRounds((rs) => [...rs, { round_no: n, starts_on: '', ends_on: '' }]);
  const nextNo = Math.max(0, ...ordinary.map((r) => r.round_no)) + 1;

  const saveAll = async () => {
    try { await saveRounds.mutateAsync({ periodId: p.id, rounds, before: saved }); toast({ title: 'Rounds saved' }); }
    catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); }
  };
  const setField = async (patch: Partial<SchedulePeriod>, done: string) => {
    try { await savePeriod.mutateAsync({ id: p.id, ...patch } as Partial<AssessmentPeriod>); toast({ title: done }); }
    catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); }
  };
  const setMemo = async (file: File | null) => {
    try { await memo.mutateAsync({ periodId: p.id, file }); toast({ title: file ? 'Memo uploaded' : 'Memo removed' }); }
    catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); }
  };
  const doPublish = async () => {
    try {
      const n = await publish.mutateAsync(p.id);
      toast({ title: p.schedule_published_at ? 'Schedule updated' : 'Schedule published', description: `${n} members of staff are told by notification and email.` });
    } catch (e) { toast({ title: 'Not published', description: errText(e), variant: 'destructive' }); }
    setConfirm(false);
  };

  if (isLoading) return <Loader2 className="h-4 w-4 animate-spin text-primary" />;

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">Formative schedule</p>
        <p className="text-sm text-muted-foreground">
          {p.schedule_published_at
            ? `Published ${shortDay(p.schedule_published_at.slice(0, 10), true)}${p.schedule_published_by_name ? ` by ${p.schedule_published_by_name}` : ''}`
            : 'Not published yet'}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        The weeks each round runs, for the whole institution. A paper's round is its number (FT1, FO1, FP1 are Formative 1).
        The End of Training Session paper is a formative paper too, covering the whole training session.
      </p>

      <ul className="space-y-2">
        {sorted.map((r) => (
          <li key={r.round_no} className="flex flex-col gap-2 rounded-md border bg-background p-2.5 sm:flex-row sm:items-center">
            <span className="text-sm font-medium sm:w-48">{roundTitle(r.round_no)}</span>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <Input type="date" className="h-9 w-[160px]" value={r.starts_on} aria-label={`${roundTitle(r.round_no)} starts`}
                onChange={(e) => set(r.round_no, { starts_on: e.target.value, ends_on: r.ends_on || e.target.value })} />
              <span className="text-sm text-muted-foreground">to</span>
              <Input type="date" className="h-9 w-[160px]" value={r.ends_on} min={r.starts_on || undefined} aria-label={`${roundTitle(r.round_no)} ends`}
                onChange={(e) => set(r.round_no, { ends_on: e.target.value })} />
            </div>
            <Button size="sm" variant="ghost" className="self-start text-muted-foreground sm:self-auto" aria-label={`Remove ${roundTitle(r.round_no)}`}
              onClick={() => setRounds((rs) => rs.filter((x) => x.round_no !== r.round_no))}>
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => add(nextNo)} disabled={nextNo > 20}><Plus className="mr-1 h-4 w-4" />Add {roundTitle(nextNo)}</Button>
        {!hasEots && <Button size="sm" variant="outline" onClick={() => add(EOTS_ROUND)}><Plus className="mr-1 h-4 w-4" />Add End of Training Session</Button>}
        {dirty && (
          <Button size="sm" onClick={saveAll} disabled={saveRounds.isPending}>
            {saveRounds.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save rounds
          </Button>
        )}
      </div>
      {ordinary.length < MIN_ROUNDS && (
        <p className="text-sm text-amber-800 dark:text-amber-300">At least {MIN_ROUNDS} formative rounds a training session.</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`due-${p.id}`}>Papers due by</Label>
          <Input id={`due-${p.id}`} type="date" className="mt-1.5 h-9" defaultValue={p.papers_due_on ?? ''}
            onBlur={(e) => { if ((e.target.value || null) !== (p.papers_due_on ?? null)) void setField({ papers_due_on: e.target.value || null }, 'Due date saved'); }} />
          <p className="mt-1 text-xs text-muted-foreground">Papers still missing after this date are shown as late. Trainers can still add them.</p>
        </div>
        <div>
          <Label>Remind trainers before each round</Label>
          <Select value={String(p.reminder_days ?? 7)} onValueChange={(v) => void setField({ reminder_days: Number(v) }, 'Reminder saved')}>
            <SelectTrigger className="mt-1.5 h-9" aria-label="Days before each round"><SelectValue /></SelectTrigger>
            <SelectContent>{REMINDER_DAYS.map((d) => <SelectItem key={d} value={String(d)}>{d} days before</SelectItem>)}</SelectContent>
          </Select>
          <p className="mt-1 text-xs text-muted-foreground">Trainers are told to download their department's timetable; HODs without one are told to upload it.</p>
        </div>
      </div>

      <SlotsEditor />

      <div className="flex flex-col gap-2 rounded-md border bg-background p-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
        <span>
          <span className="font-medium">Approved schedule memo (PDF)</span>
          <span className="block text-muted-foreground">
            {p.schedule_path ? `${p.schedule_file_name} · ${shortDay(p.schedule_uploaded_at?.slice(0, 10))}${p.schedule_uploaded_by_name ? ` · ${p.schedule_uploaded_by_name}` : ''}` : 'Staff download it from the portal.'}
          </span>
        </span>
        <div className="flex flex-wrap gap-2">
          {p.schedule_path && (
            <>
              <Button size="sm" variant="outline" onClick={() => downloadStored(p.schedule_path!, p.schedule_file_name || 'schedule.pdf').catch((e) => toast({ title: 'Could not open it', description: errText(e), variant: 'destructive' }))}>
                <FileDown className="mr-1 h-4 w-4" />Open
              </Button>
              <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={memo.isPending} onClick={() => void setMemo(null)} aria-label="Remove the memo">
                <Trash2 className="h-4 w-4" />
              </Button>
            </>
          )}
          <label className={cn('inline-flex cursor-pointer items-center gap-1 rounded-md border bg-background px-3 py-1.5 font-medium hover:bg-muted', memo.isPending && 'pointer-events-none opacity-60')}>
            {memo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{p.schedule_path ? 'Replace' : 'Upload memo'}
            <input type="file" className="sr-only" accept=".pdf,application/pdf" disabled={memo.isPending} aria-label="Upload the schedule memo"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void setMemo(f); e.target.value = ''; }} />
          </label>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {dirty ? 'Save the rounds before publishing.' : savedOrdinary < MIN_ROUNDS ? `Add at least ${MIN_ROUNDS} rounds to publish.` : 'Publishing tells all staff by notification and email.'}
        </p>
        <Button size="sm" disabled={dirty || savedOrdinary < MIN_ROUNDS || publish.isPending} onClick={() => setConfirm(true)}>
          {publish.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Megaphone className="mr-1 h-4 w-4" />}
          {p.schedule_published_at ? 'Publish the changes' : 'Publish the schedule'}
        </Button>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{p.schedule_published_at ? 'Publish the changed schedule?' : 'Publish the formative schedule?'}</AlertDialogTitle>
            <AlertDialogDescription>
              Every member of staff gets a notification and an email with the rounds and their dates{p.papers_due_on ? ' and the date papers are due' : ''}.
              {!p.schedule_path && ' No memo is attached yet.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doPublish()}>Publish</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The day's slots, for every department's day plan (the same each training session). */
function SlotsEditor() {
  const { data: settings } = useAssessmentSettings();
  const saved = useMemo(() => settings?.slots?.length ? settings.slots : DEFAULT_SLOTS, [settings]);
  const save = useSetSlots();
  const [slots, setSlots] = useState<DaySlot[]>(saved);
  useEffect(() => { setSlots(saved.map((x) => ({ ...x }))); }, [saved]);
  const dirty = JSON.stringify(slots) !== JSON.stringify(saved);
  const set = (i: number, patch: Partial<DaySlot>) => setSlots((ss) => ss.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-2 rounded-md border bg-background p-2.5 text-sm">
      <p><span className="font-medium">Slots in a day</span>
        <span className="block text-muted-foreground">HODs give each paper a day and one of these slots. The same for every training session.</span></p>
      <ul className="space-y-1.5">
        {slots.map((x, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <Input className="h-9 w-44" value={x.name} maxLength={30} onChange={(e) => set(i, { name: e.target.value })} aria-label={`Slot ${i + 1} name`} />
            <Input type="time" className="h-9 w-32" value={x.starts} onChange={(e) => set(i, { starts: e.target.value })} aria-label={`Slot ${i + 1} starts`} />
            {slots.length > 1 && (
              <Button size="sm" variant="ghost" className="text-muted-foreground" aria-label={`Remove slot ${i + 1}`}
                onClick={() => setSlots((ss) => ss.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {slots.length < 6 && <Button size="sm" variant="outline" onClick={() => setSlots((ss) => [...ss, { name: '', starts: '' }])}><Plus className="mr-1 h-4 w-4" />Add a slot</Button>}
        {dirty && (
          <Button size="sm" disabled={save.isPending} onClick={async () => {
            try { await save.mutateAsync(slots); toast({ title: 'Slots saved' }); }
            catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); }
          }}>{save.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save slots</Button>
        )}
      </div>
      {dirty && slots.length < saved.length && <p className="text-xs text-amber-800 dark:text-amber-300">Papers already planned in a removed slot keep it as "Slot {saved.length}" until replanned.</p>}
    </div>
  );
}
