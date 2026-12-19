import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarCheck, CheckCircle2, FileDown, Loader2, Search, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { slotLabel } from '@/hooks/useAssessment';
import { usePlanDays, saveBlob } from '@/hooks/usePrintRoom';
import { makeTimetable, shortDay, useMakeTimetable, useRoundPlan, type PlanPaper, type Round } from '@/hooks/useFormativeSchedule';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Date().toLocaleDateString('en-CA');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const STATUS: Record<string, string> = {
  DRAFT: 'draft', SUBMITTED: 'in validation', RETURNED: 'returned for correction', VALIDATED: 'with the HOD',
  HOD_ENDORSED: 'being approved', IQA_ENDORSED: 'being approved',
};

/** The round's days, from start to end. */
function daysOf(r: Pick<Round, 'starts_on' | 'ends_on'>) {
  const out: string[] = [];
  const d = new Date(`${r.starts_on}T12:00:00`);
  const end = new Date(`${r.ends_on}T12:00:00`);
  while (d <= end && out.length < 31) { out.push(d.toLocaleDateString('en-CA')); d.setDate(d.getDate() + 1); }
  return out;
}

type DayChoice = { date: string | null; slot: number | null };
type View = 'all' | 'none' | 'clash';

/**
 * The HOD gives each of the department's papers for a round a day and a slot,
 * picked from the round's days: nothing typed, the unit codes come from the
 * papers. Then the app makes the department timetable (PDF) from the plan.
 */
export function DayPlanner({ department, year, term, round, onClose }: {
  department: string; year: number; term: string; round: Round & { title?: string }; onClose: () => void;
}) {
  const args = { department, year, term, round: round.round_no };
  const { data: plan, isLoading, error } = useRoundPlan(args);
  const save = usePlanDays();
  const make = useMakeTimetable();
  const [picks, setPicks] = useState<Record<string, DayChoice>>({});
  const [search, setSearch] = useState('');
  const [view, setView] = useState<View>('all');
  const [previewing, setPreviewing] = useState(false);
  const [confirmMake, setConfirmMake] = useState(false);

  // Start from what is saved.
  useEffect(() => {
    if (!plan) return;
    setPicks(Object.fromEntries(plan.papers.map((p) => [p.id, { date: p.administer_on, slot: p.administer_slot }])));
  }, [plan]);

  const papers = useMemo(() => plan?.papers ?? [], [plan]);
  const slots = plan?.slots ?? [];
  const days = plan ? daysOf(plan.round) : [];
  const pickOf = (p: PlanPaper): DayChoice => picks[p.id] ?? { date: p.administer_on, slot: p.administer_slot };
  const changed = papers.filter((p) => { const k = pickOf(p); return k.date !== p.administer_on || k.slot !== p.administer_slot; });

  // Clashes: a class twice in one slot; a trainer in two places at once.
  const clashes = useMemo(() => {
    const byClass = new Map<string, PlanPaper[]>(), byTrainer = new Map<string, PlanPaper[]>();
    for (const p of papers) {
      const k = picks[p.id] ?? { date: p.administer_on, slot: p.administer_slot };
      if (!k.date || !k.slot) continue;
      const c = `${p.class_code}|${k.date}|${k.slot}`, t = `${p.trainer_id}|${k.date}|${k.slot}`;
      byClass.set(c, [...(byClass.get(c) ?? []), p]);
      byTrainer.set(t, [...(byTrainer.get(t) ?? []), p]);
    }
    const out = new Map<string, string>();
    for (const list of byClass.values()) {
      if (list.length > 1) for (const p of list) out.set(p.id, `Clash: class ${p.class_code} also has ${list.filter((x) => x !== p).map((x) => `${x.label} ${x.unit_code}`).join(', ')} in this slot.`);
    }
    // Classes sitting the same unit together with one trainer are fine.
    for (const list of byTrainer.values()) {
      for (const p of list) {
        const others = list.filter((x) => x.unit_code !== p.unit_code);
        if (others.length && !out.has(p.id)) out.set(p.id, `${p.trainer ?? 'The trainer'} also has ${others.map((x) => `${x.label} ${x.unit_code} with ${x.class_code}`).join(', ')} in this slot.`);
      }
    }
    return out;
  }, [papers, picks]);

  const q = search.trim().toLowerCase();
  const shown = papers.filter((p) => {
    const k = pickOf(p);
    if (view === 'none' && k.date) return false;
    if (view === 'clash' && !clashes.has(p.id)) return false;
    return !q || [p.unit_code, p.unit_name, p.class_code, p.section, p.trainer, p.label].some((x) => x?.toLowerCase().includes(q));
  });
  // By section, then class.
  const groups = useMemo(() => {
    const m = new Map<string, Map<string, PlanPaper[]>>();
    for (const p of shown) {
      const s = p.section || 'No section';
      if (!m.has(s)) m.set(s, new Map());
      const c = m.get(s)!;
      c.set(p.class_code, [...(c.get(p.class_code) ?? []), p]);
    }
    return [...m.entries()];
  }, [shown]);
  const withoutDay = papers.filter((p) => !pickOf(p).date).length;
  const stale = !!plan?.timetable?.generated && papers.some((p) => p.planned_at && p.planned_at > plan.timetable!.uploaded_at);

  const set = (id: string, k: Partial<DayChoice>) => setPicks((s) => {
    const cur = s[id] ?? { date: null, slot: null };
    const next = { ...cur, ...k };
    if (!next.date) next.slot = null;
    return { ...s, [id]: next };
  });
  const setClass = (list: PlanPaper[], date: string) => setPicks((s) => {
    const n = { ...s };
    for (const p of list) if (p.print_status !== 'ISSUED') n[p.id] = { date: date || null, slot: date ? (n[p.id]?.slot ?? null) : null };
    return n;
  });

  const saveAll = async () => {
    if (!changed.length) return true;
    try {
      const n = await save.mutateAsync(changed.map((p) => ({ id: p.id, ...pickOf(p) })));
      toast({ title: `${plural(n, 'paper')} saved` });
      return true;
    } catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); return false; }
  };
  const preview = async () => {
    if (!(await saveAll())) return;
    setPreviewing(true);
    try {
      const r = await makeTimetable({ ...args, save: false });
      if ('pdf' in r) saveBlob(r.pdf, `${department} ${plan?.round.title ?? ''} timetable (preview).pdf`);
    } catch (e) { toast({ title: 'Could not make it', description: errText(e), variant: 'destructive' }); }
    finally { setPreviewing(false); }
  };
  const makeIt = async () => {
    setConfirmMake(false);
    if (!(await saveAll())) return;
    try {
      const r = await make.mutateAsync(args);
      toast({ title: 'Timetable saved', description: `${r.file_name}: the offices and the department's trainers are told.` });
    } catch (e) { toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }); }
  };

  const selectCls = 'h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-60';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-4xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Plan days · {plan?.round.title ?? round.title} · {department}</DialogTitle>
          <DialogDescription>
            {plan ? `${shortDay(plan.round.starts_on)} to ${shortDay(plan.round.ends_on, true)}. ` : ''}
            Pick a day and a slot for each paper, then make the timetable. Trainers see their day, and it goes on the envelope label.
          </DialogDescription>
        </DialogHeader>

        {isLoading && <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />}
        {error && <p className="text-sm text-destructive">{errText(error)}</p>}
        {plan && (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative sm:w-72">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Unit, class, section or trainer" aria-label="Find a paper" className="pl-8" />
                {search && <button type="button" aria-label="Clear" className="absolute right-2 top-2.5" onClick={() => setSearch('')}><X className="h-4 w-4" /></button>}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
                {([['all', `All (${papers.length})`], ['none', `No day yet (${withoutDay})`], ['clash', `Clashes (${clashes.size})`]] as [View, string][]).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
                    className={cn('rounded-full border px-3 py-1 text-sm', view === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                      k === 'clash' && clashes.size > 0 && view !== k && 'border-destructive text-destructive')}>{label}</button>
                ))}
              </div>
            </div>

            <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
              {!papers.length && <p className="text-sm text-muted-foreground">No papers for this round in {department} yet.</p>}
              {papers.length > 0 && !shown.length && <p className="text-sm text-muted-foreground">Nothing here in this view.</p>}
              {groups.map(([section, classes]) => (
                <section key={section} className="space-y-2">
                  <h3 className="text-sm font-semibold text-primary">{section}</h3>
                  {[...classes.entries()].map(([cls, list]) => (
                    <div key={cls} className="rounded-md border">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
                        <span className="text-sm font-medium">Class {cls} · {plural(list.length, 'paper')}</span>
                        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
                          Same day for all
                          <select className={selectCls} value="" onChange={(e) => setClass(list, e.target.value)} aria-label={`Same day for all papers of ${cls}`}>
                            <option value="">Choose…</option>
                            {days.map((d) => <option key={d} value={d} disabled={d < today()}>{shortDay(d)}</option>)}
                          </select>
                        </label>
                      </div>
                      <ul className="divide-y">
                        {list.map((p) => {
                          const k = pickOf(p);
                          const issued = p.print_status === 'ISSUED';
                          const dayOptions = k.date && !days.includes(k.date) ? [k.date, ...days] : days;
                          return (
                            <li key={p.id} className="flex flex-col gap-2 p-3 text-sm md:flex-row md:items-center">
                              <div className="min-w-0 flex-1">
                                <p><span className="font-semibold">{p.label}</span> {p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''}</p>
                                <p className="text-muted-foreground">
                                  {p.trainer ?? 'Trainer not found'} · {p.candidates} candidates
                                  {p.status !== 'ENDORSED' && <> · <span className="text-amber-700 dark:text-amber-300">{STATUS[p.status] ?? 'not yet approved'}</span></>}
                                  {issued && ' · already issued'}
                                </p>
                                {clashes.has(p.id) && (
                                  <p className="flex items-start gap-1 text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{clashes.get(p.id)}</p>
                                )}
                              </div>
                              <div className="flex shrink-0 gap-2">
                                <select className={cn(selectCls, 'w-36')} value={k.date ?? ''} disabled={issued}
                                  onChange={(e) => set(p.id, { date: e.target.value || null, slot: e.target.value ? (k.slot ?? (slots.length === 1 ? 1 : null)) : null })}
                                  aria-label={`Day for ${p.label} ${p.unit_code} ${p.class_code}`}>
                                  <option value="">No day</option>
                                  {dayOptions.map((d) => <option key={d} value={d} disabled={d < today() && d !== p.administer_on}>{shortDay(d)}</option>)}
                                </select>
                                <select className={cn(selectCls, 'w-40')} value={k.slot ?? ''} disabled={issued || !k.date}
                                  onChange={(e) => set(p.id, { slot: e.target.value ? Number(e.target.value) : null })}
                                  aria-label={`Slot for ${p.label} ${p.unit_code} ${p.class_code}`}>
                                  <option value="">Slot…</option>
                                  {slots.map((_, i) => <option key={i} value={i + 1}>{slotLabel(slots, i + 1)}</option>)}
                                </select>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </section>
              ))}
            </div>

            <div className="space-y-2 border-t pt-3">
              <p className="text-sm text-muted-foreground [&>svg]:mr-1.5 [&>svg]:inline [&>svg]:-mt-0.5">
                {plan.timetable?.generated && !stale && !changed.length
                  ? <><CheckCircle2 className="h-4 w-4 text-emerald-600" />Timetable made {shortDay(plan.timetable.uploaded_at.slice(0, 10))}{plan.timetable.uploaded_by ? ` by ${plan.timetable.uploaded_by}` : ''}.</>
                  : plan.timetable && (stale || changed.length > 0)
                    ? <><AlertTriangle className="h-4 w-4 text-amber-600" />The plan changed since the timetable was {plan.timetable.generated ? 'made' : 'uploaded'}: make it again so trainers see the new days.</>
                    : plan.timetable
                      ? <>A timetable file was uploaded {shortDay(plan.timetable.uploaded_at.slice(0, 10))}. Making one here replaces it.</>
                      : <>No timetable for this round yet.</>}
                {withoutDay > 0 && <span> {plural(withoutDay, 'paper')} without a day.</span>}
              </p>
              {confirmMake && (
                <div className="flex flex-col gap-2 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30 sm:flex-row sm:items-center">
                  <span className="flex-1">
                    {clashes.size > 0 && <>{plural(clashes.size, 'paper')} {clashes.size === 1 ? 'shares' : 'share'} a slot with another paper of the same class or trainer. </>}
                    {withoutDay > 0 && <>{plural(withoutDay, 'paper')} {withoutDay === 1 ? 'has' : 'have'} no day yet ({withoutDay === 1 ? 'it is' : 'they are'} listed at the end). </>}
                    Make the timetable anyway?
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setConfirmMake(false)}>Not yet</Button>
                    <Button size="sm" onClick={() => void makeIt()}>Make it</Button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={onClose}>Close</Button>
                <Button variant="outline" disabled={!changed.length || save.isPending} onClick={() => void saveAll()}>
                  {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save{changed.length ? ` (${changed.length})` : ''}
                </Button>
                <Button variant="outline" disabled={previewing || !papers.length} onClick={() => void preview()}>
                  {previewing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileDown className="mr-1 h-4 w-4" />}Preview
                </Button>
                <Button disabled={make.isPending || !papers.length}
                  onClick={() => (withoutDay || clashes.size ? setConfirmMake(true) : void makeIt())}>
                  {make.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CalendarCheck className="mr-1 h-4 w-4" />}Make the timetable
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

