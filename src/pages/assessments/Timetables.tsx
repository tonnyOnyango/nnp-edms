import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, CalendarRange, CheckCircle2, FileDown, Loader2, Search, Upload } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';
import { DayPlanner } from '@/components/assessment/DayPlanner';
import {
  downloadStored, roundDates, shortDay, useTimetablesOverview, useUploadRoundTimetable,
  type Round, type RoundTimetable, type TimetablesOverview,
} from '@/hooks/useFormativeSchedule';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Date().toLocaleDateString('en-CA');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const download = (path: string, name: string) =>
  downloadStored(path, name).catch((e) => toast({ title: 'Could not open it', description: errText(e), variant: 'destructive' }));

/**
 * The training session's formative schedule and each department's timetable
 * per round. HODs upload their departments'; the Assessment Officer and the
 * system admin can upload for any department. Everyone who may see a
 * department's timetable can download it here.
 */
export default function Timetables() {
  const { data: session, isLoading: sLoading } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term as SessionTerm | undefined;
  const { data, isLoading, error } = useTimetablesOverview(year, term);
  const [search, setSearch] = useState('');

  const rounds = useMemo(() => data?.rounds ?? [], [data]);
  // The next round, or the one on now: highlighted.
  const current = rounds.find((r) => r.ends_on >= today());
  const q = search.trim().toLowerCase();
  const departments = (data?.departments ?? []).filter((d) => !q || d.department.toLowerCase().includes(q));

  if (sLoading || isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4 pb-20">
      <PageHeader title="Formative timetables"
        subtitle={year && term ? `${sessionLabel(year, term)} · the formative schedule and each department's timetable per round` : undefined} />
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {data && !data.period && <p className="text-sm text-muted-foreground">Formative assessments are not open for this training session.</p>}

      {data?.period && <ScheduleCard data={data} current={current} />}

      {data?.period && data.period.timetable_mode === 'OFF' && (
        <p className="text-sm text-muted-foreground">Department timetables are not collected this training session.</p>
      )}

      {data?.period && data.period.timetable_mode !== 'OFF' && rounds.length > 0 && (
        <>
          {(data.departments.length > 6) && (
            <div className="relative sm:w-72">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a department" aria-label="Find a department" className="pl-8" />
            </div>
          )}
          {!departments.length && <p className="text-sm text-muted-foreground">No department to show.</p>}
          {departments.map((d) => (
            <DepartmentCard key={d.department} d={d} rounds={rounds} current={current} year={year!} term={term!} />
          ))}
        </>
      )}
    </div>
  );
}

function ScheduleCard({ data, current }: { data: TimetablesOverview; current?: Round }) {
  const p = data.period!;
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="flex items-center gap-2 font-semibold"><CalendarRange className="h-4 w-4 text-primary" />Formative schedule</p>
            <p className="text-sm text-muted-foreground">
              {p.published_at ? `Published ${shortDay(p.published_at.slice(0, 10), true)}${p.published_by ? ` by ${p.published_by}` : ''}` : 'Not published yet.'}
              {p.papers_due_on ? ` · papers due by ${shortDay(p.papers_due_on, true)}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {p.schedule_path && (
              <Button size="sm" variant="outline" onClick={() => void download(p.schedule_path!, p.schedule_file_name || 'schedule.pdf')}>
                <FileDown className="mr-1 h-4 w-4" />Schedule memo
              </Button>
            )}
            {data.can_manage && <Button size="sm" variant="ghost" asChild><Link to="/assessments">Edit the schedule</Link></Button>}
          </div>
        </div>
        {data.rounds.length === 0 ? (
          <p className="text-sm text-muted-foreground">The rounds and their dates are not set yet.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {data.rounds.map((r) => {
              const now = r.starts_on <= today() && r.ends_on >= today();
              const past = r.ends_on < today();
              return (
                <li key={r.round_no} className={cn('rounded-md border p-2.5 text-sm', r.round_no === current?.round_no && 'border-primary bg-primary/5', past && 'opacity-60')}>
                  <p className="font-medium">{r.title}{now ? ' · on now' : ''}</p>
                  <p className="text-muted-foreground">{roundDates(r)}</p>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function DepartmentCard({ d, rounds, current, year, term }: {
  d: TimetablesOverview['departments'][number]; rounds: Round[]; current?: Round; year: number; term: string;
}) {
  const upload = useUploadRoundTimetable();
  const [busyRound, setBusyRound] = useState<number | null>(null);
  const [planning, setPlanning] = useState<Round | null>(null);
  const byRound = new Map<number, RoundTimetable>(d.timetables.map((t) => [t.round_no, t]));
  const pick = async (round: number, file: File | undefined) => {
    if (!file) return;
    setBusyRound(round);
    try {
      await upload.mutateAsync({ department: d.department, year, term, round, file });
      toast({ title: 'Timetable uploaded', description: 'The offices and the department\'s trainers are told.' });
    } catch (e) { toast({ title: 'Not uploaded', description: errText(e), variant: 'destructive' }); }
    finally { setBusyRound(null); }
  };

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <p className="font-semibold">{d.department}</p>
        <ul className="divide-y rounded-md border">
          {rounds.map((r) => {
            const t = byRound.get(r.round_no);
            const n = d.papers[String(r.round_no)] || 0;
            const late = !t && r.starts_on <= today() && r.ends_on >= today() && n > 0;
            return (
              <li key={r.round_no} className={cn('flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center', r.round_no === current?.round_no && 'bg-primary/5')}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.title} <span className="font-normal text-muted-foreground">· {roundDates(r)} · {plural(n, 'paper')}</span></p>
                  {t ? (
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span className="truncate">{t.file_name} · {shortDay(t.uploaded_at.slice(0, 10))}{t.uploaded_by ? ` · ${t.uploaded_by}` : ''}</span>
                    </p>
                  ) : (
                    <p className={late ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}>
                      {late ? 'Not uploaded, and the round is on.' : 'Not uploaded yet.'}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {d.can_upload && n > 0 && r.ends_on >= today() && (
                    <Button size="sm" onClick={() => setPlanning(r)}><CalendarCheck className="mr-1 h-4 w-4" />Plan days</Button>
                  )}
                  {t && (
                    <Button size="sm" variant="outline" onClick={() => void download(t.storage_path, t.file_name)}>
                      <FileDown className="mr-1 h-4 w-4" />Download
                    </Button>
                  )}
                  {d.can_upload && (
                    <label className={cn('inline-flex cursor-pointer items-center gap-1 rounded-md border bg-background px-3 py-1.5 font-medium hover:bg-muted',
                      busyRound !== null && 'pointer-events-none opacity-60')}>
                      {busyRound === r.round_no ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {t ? 'Replace' : 'Upload'}{n > 0 ? ' a file' : ''}
                      <input type="file" className="sr-only" disabled={busyRound !== null}
                        aria-label={`Upload the ${r.title} timetable for ${d.department}`}
                        accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        onChange={(e) => { void pick(r.round_no, e.target.files?.[0]); e.target.value = ''; }} />
                    </label>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {d.can_upload && (
          <p className="text-sm text-muted-foreground">Plan days: pick a day and slot for each paper and the app makes the timetable. Or upload your own file.</p>
        )}
        {planning && <DayPlanner department={d.department} year={year} term={term} round={planning} onClose={() => setPlanning(null)} />}
      </CardContent>
    </Card>
  );
}
