import { toCode, toTitleCase, toUnitCode } from '@/lib/textCase';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { unitCoverage, type ReportDoc } from '@/lib/reportMetrics';
import { AlertTriangle, BookOpen, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, FileText, Loader2, Paperclip, Plus, Save, Upload } from 'lucide-react';

import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useMyDocumentsBySession } from '@/hooks/useDocuments';
import { useMyUnitConfigs, useUpsertUnitConfig } from '@/hooks/useUnitSessionConfig';
import { useConfirmUnitDetails, useUnitDetails } from '@/hooks/useAssessment';
import { useTrainerDue } from '@/hooks/useTrainerDue';
import { normalizeUnitCode } from '@/lib/assessment';
import { EMPTY_UNIT_VALUE, UnitTypeLevelChip, UnitTypeLevelFields, saveUnitTypeLevel, type UnitTypeLevelValue } from '@/components/assessment/UnitTypeLevelFields';
import { useCourses } from '@/hooks/useCourses';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import {
  ONE_TIME_DOC_TYPES,
  WEEKLY_DOC_TYPES,
  SESSION_LEVEL_DOC_TYPES,
  COURSE_TYPES,
  MODULE_NUMBERS,
  getCurrentSession,
  getSessionOptions,
  sessionLabel,
  type SessionTerm,
  type CourseType,
} from '@/lib/sessions';
import { useDepartments } from '@/hooks/useDepartments';
import { DEMO_DEPARTMENT, isDemoDepartment } from '@/lib/demo';

export default function MyTeaching() {
  const { active: realDepartments } = useDepartments();
  const { currentUser } = useAuth();
  // Demo accounts work only in the Demo department, which the list of real departments leaves out.
  const demo = isDemoDepartment(currentUser?.department);
  const DEPARTMENTS = demo ? [DEMO_DEPARTMENT] : realDepartments;
  const current = getCurrentSession();
  const sessionOptions = useMemo(() => getSessionOptions(), []);
  const { data: adminSession } = useCurrentSession();
  const [year, setYear] = useState<number>(current.year);
  const [term, setTerm] = useState<SessionTerm>(current.term);

  useEffect(() => {
    if (!adminSession) return;
    setYear(adminSession.session_year);
    setTerm(adminSession.session_term as SessionTerm);
  }, [adminSession]);

  const { data: docs, isLoading } = useMyDocumentsBySession(year, term);
  const { data: configs = [] } = useMyUnitConfigs(year, term);
  const upsertConfig = useUpsertUnitConfig();
  const due = useTrainerDue();

  // --- Add / edit a unit (course-linked) ---
  const [showForm, setShowForm] = useState(false);
  const [department, setDepartment] = useState(currentUser?.department || '');
  const [courseId, setCourseId] = useState('');
  const [unitCode, setUnitCode] = useState('');
  const [unitName, setUnitName] = useState('');
  const [classCode, setClassCode] = useState('');
  const [sessionsPerWeek, setSessionsPerWeek] = useState(1);
  const [courseType, setCourseType] = useState<CourseType>('MODULAR');
  const [termNumber, setTermNumber] = useState(1);
  const [moduleNumber, setModuleNumber] = useState(1);
  const [unitTL, setUnitTL] = useState<UnitTypeLevelValue>(EMPTY_UNIT_VALUE);
  const confirmUnit = useConfirmUnitDetails();
  const { data: unitDetails } = useUnitDetails(unitCode.trim().length >= 4 ? [unitCode] : []);
  const storedUnit = unitDetails?.[normalizeUnitCode(unitCode)] ?? null;

  const { data: courses = [] } = useCourses(department || null);

  useEffect(() => {
    if (!department && currentUser?.department) setDepartment(currentUser.department);
  }, [currentUser?.department, department]);

  const resetForm = () => {
    setCourseId('');
    setUnitCode('');
    setUnitName('');
    setClassCode('');
    setSessionsPerWeek(1);
    setCourseType('MODULAR');
    setTermNumber(1);
    setModuleNumber(1);
    setUnitTL(EMPTY_UNIT_VALUE);
  };

  const saveUnit = async () => {
    if (!department || !courseId || !unitCode.trim() || !unitName.trim() || !classCode.trim()) {
      toast({ title: 'Missing details', description: 'Department, course, unit code, unit name and class code are all required.', variant: 'destructive' });
      return;
    }
    if (unitTL.needsSave && (!unitTL.type || !unitTL.level || !unitTL.confirmed)) {
      toast({ title: 'Confirm the unit type and level', description: 'Choose Basic, Common or Core and the level, then tick the confirmation.', variant: 'destructive' });
      return;
    }
    try {
      if (!(await saveUnitTypeLevel(confirmUnit, unitCode.trim(), unitName.trim(), unitTL))) return;
      await upsertConfig.mutateAsync({
        department,
        course_id: courseId,
        unit_code: toUnitCode(unitCode),
        unit_name: toTitleCase(unitName),
        class_code: toCode(classCode),
        session_year: year,
        session_term: term,
        sessions_per_week: sessionsPerWeek,
        course_type: courseType,
        term_number: courseType === 'MODULAR' ? null : termNumber,
        module_number: courseType === 'MODULAR' ? moduleNumber : null,
      });
      toast({ title: 'Unit saved', description: `${unitCode} is now available in the Upload tab.` });
      resetForm();
      setShowForm(false);
    } catch (e) {
      toast({ title: 'Could not save unit', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    }
  };

  if (isLoading) {
    return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }

  const allDocs = (docs || []) as unknown as Array<Record<string, unknown> & {
    id: string;
    document_type: string;
    week_number: number | null;
  }>;

  const courseName = (id: string | null) => courses.find((c) => c.id === id)?.name || null;

  const unitMap = new Map<string, {
    unit_code: string;
    unit_name: string;
    class_code: string;
    sessionsPerWeek: number;
    termNumber: number | null;
    course_id: string | null;
    docs: typeof allDocs;
  }>();

  configs.forEach((c) => {
    unitMap.set(c.unit_code, {
      unit_code: c.unit_code,
      unit_name: c.unit_name || '',
      class_code: c.class_code || '',
      sessionsPerWeek: c.sessions_per_week,
      termNumber: c.term_number,
      course_id: c.course_id ?? null,
      docs: [],
    });
  });

  allDocs.forEach((d) => {
    // Session documents (workload, timetable) have no unit: they are shown in
    // the session documents box, not as a unit.
    if (!d.unit_code) return;
    const code = d.unit_code as string;
    if (!unitMap.has(code)) {
      unitMap.set(code, {
        unit_code: code,
        unit_name: (d.unit_name as string) || '',
        class_code: (d.class_code as string) || '',
        sessionsPerWeek: (d.sessions_per_week as number) || 1,
        termNumber: (d.term_number as number) ?? null,
        course_id: (d.course_id as string) ?? null,
        docs: [],
      });
    }
    unitMap.get(code)!.docs.push(d);
  });

  const units = Array.from(unitMap.values()).sort((a, b) => a.unit_code.localeCompare(b.unit_code));

  return (
    <div className="pb-8">
      <PageHeader
        title="My teaching"
        subtitle={`${sessionLabel(year, term)} • ${units.length} unit(s)`}
        action={<Button asChild variant="outline" size="sm"><Link to="/assessments/mine"><ClipboardCheck className="mr-1 h-4 w-4" />Formative assessments</Link></Button>}
      />

      <div className="flex items-center gap-3 mb-4">
        {adminSession ? (
          <div className="flex-1 rounded-md border bg-muted/40 px-3 py-2">
            <p className="text-sm font-semibold">{sessionLabel(year, term)}</p>
            <p className="text-xs text-muted-foreground">Open training session set by the administrator.</p>
          </div>
        ) : (
          <Select
            value={`${year}_${term}`}
            onValueChange={(v) => {
              setYear(Number(v.split('_')[0]));
              setTerm(v.substring(v.indexOf('_') + 1) as SessionTerm);
            }}
          >
            <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sessionOptions.map((o) => (
                <SelectItem key={`${o.year}_${o.term}`} value={`${o.year}_${o.term}`}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button size="sm" onClick={() => setShowForm((s) => !s)}>
          <Plus className="w-4 h-4 mr-1" /> Add unit
        </Button>
      </div>

      <p className="text-xs text-muted-foreground mb-3">
        Manage the units you teach and complete the documents attached to each unit. Start uploads from the specific document action so the system carries the unit details forward automatically.
      </p>

      {showForm && (
        <Card className="mb-4">
          <CardContent className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-sm font-medium">Department</Label>
                <Select value={department} onValueChange={(v) => { setDepartment(v); setCourseId(''); }} disabled={demo}>
                  <SelectTrigger className="mt-1.5"><SelectValue placeholder="Select department" /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-sm font-medium">Course</Label>
                <Select value={courseId} onValueChange={setCourseId} disabled={!department}>
                  <SelectTrigger className="mt-1.5">
                    <SelectValue placeholder={department ? 'Select course' : 'Pick a department first'} />
                  </SelectTrigger>
                  <SelectContent>
                    {courses.filter((c) => c.active).map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.code} — {c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {department && courses.length === 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                    No courses set up for this department yet — ask the administrator to add them.
                  </p>
                )}
              </div>
              <div>
                <Label className="text-sm font-medium">Unit code</Label>
                <Input className="mt-1.5" value={unitCode} onChange={(e) => setUnitCode(e.target.value)} onBlur={() => setUnitCode(toUnitCode(unitCode))} placeholder="e.g. ICT/CU/CS/CR/01/6" />
              </div>
              <div>
                <Label className="text-sm font-medium">Unit name</Label>
                <Input className="mt-1.5" value={unitName} onChange={(e) => setUnitName(e.target.value)} onBlur={() => setUnitName(toTitleCase(unitName))} placeholder="e.g. Computer Networks" />
              </div>
              <div>
                <Label className="text-sm font-medium">Class code</Label>
                <Input className="mt-1.5" value={classCode} onChange={(e) => setClassCode(e.target.value)} onBlur={() => setClassCode(toCode(classCode))} placeholder="e.g. DICT 2A" />
              </div>
              <div>
                <Label className="text-sm font-medium">Sessions per week</Label>
                <Input className="mt-1.5" type="number" min={1} max={7} value={sessionsPerWeek}
                  onChange={(e) => setSessionsPerWeek(Math.max(1, Math.min(7, Number(e.target.value) || 1)))} />
              </div>
              <div>
                <Label className="text-sm font-medium">Course type</Label>
                <Select value={courseType} onValueChange={(v) => setCourseType(v as CourseType)}>
                  <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {COURSE_TYPES.map((c) => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {courseType === 'MODULAR' ? (
                <div>
                  <Label className="text-sm font-medium">Module</Label>
                  <Select value={String(moduleNumber)} onValueChange={(v) => setModuleNumber(Number(v))}>
                    <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODULE_NUMBERS.map((n) => <SelectItem key={n} value={String(n)}>Module {n}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div>
                  <Label className="text-sm font-medium">Term of study</Label>
                  <Input className="mt-1.5" type="number" min={1} max={9} value={termNumber}
                    onChange={(e) => setTermNumber(Math.max(1, Number(e.target.value) || 1))} />
                </div>
              )}
            </div>
            {unitCode.trim().length >= 4 && (
              <UnitTypeLevelFields unitCode={unitCode} stored={storedUnit} value={unitTL} onChange={setUnitTL} />
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={saveUnit} disabled={upsertConfig.isPending || confirmUnit.isPending}>
                {upsertConfig.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
                Save unit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { resetForm(); setShowForm(false); }}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {(() => {
        const sessionDocs = SESSION_LEVEL_DOC_TYPES.map((type) => {
          const doc = allDocs.find((d) => d.document_type === type && d.status !== 'REJECTED');
          const rejected = allDocs.find((d) => d.document_type === type && d.status === 'REJECTED');
          return { type, doc, rejected };
        });
        return (
          <Card className="mb-4">
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <p className="font-semibold text-sm">Current session documents</p>
                  <p className="text-xs text-muted-foreground mt-0.5">One-time documents for {sessionLabel(year, term)}. They apply across all your units.</p>
                </div>
                <CalendarDays className="w-5 h-5 text-primary shrink-0" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {sessionDocs.map(({ type, doc, rejected }) => {
                  const done = !!doc;
                  return (
                    <div key={type} className="rounded-lg border p-3 flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${done ? 'bg-emerald-500/10' : 'bg-amber-500/10'}`}>
                        {type === 'Personal Timetable' ? <CalendarDays className={`w-4 h-4 ${done ? 'text-emerald-600' : 'text-amber-600'}`} /> : <ClipboardCheck className={`w-4 h-4 ${done ? 'text-emerald-600' : 'text-amber-600'}`} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{type}</p>
                        <p className="text-xs text-muted-foreground">{done ? (doc?.status === 'SUBMITTED' ? 'Awaiting approval' : 'On file') : rejected ? 'Returned for correction' : 'Not submitted yet'}</p>
                      </div>
                      {done ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : (
                        <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                          <Link to={rejected ? `/fix/${rejected.id}` : `/upload?type=${encodeURIComponent(type)}`}>{rejected ? 'Review & fix' : <><Upload className="w-3.5 h-3.5 mr-1" />Upload</>}</Link>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        );
      })()}

      <div className="space-y-3">
        {units.map((u) => {
          const cov = unitCoverage(u.docs as unknown as ReportDoc[], u.unit_code);
          const weeklyKeys = new Set<string>();
          u.docs.forEach((d) => {
            if (WEEKLY_DOC_TYPES.includes(d.document_type as typeof WEEKLY_DOC_TYPES[number]) && d.week_number) {
              weeklyKeys.add(`${d.document_type}_${d.week_number}_${d.session_index || 1}`);
            }
          });
          const rocCount = new Set(
            u.docs.filter((d) => d.document_type === 'Records of Work Covered' && d.status !== 'REJECTED' && d.session_index)
              .map((d) => d.session_index),
          ).size;
          const complete = cov.missing.length === 0;


          return (
            <Card key={u.unit_code} className={complete ? 'border-emerald-500/40' : undefined}>
              <CardContent className="p-4">
                <div className="block">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${complete ? 'bg-emerald-500/10' : 'bg-primary/10'}`}>
                        <BookOpen className={`w-5 h-5 ${complete ? 'text-emerald-600' : 'text-primary'}`} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-sm truncate">{u.unit_code}{u.unit_name ? ` — ${u.unit_name}` : ''}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {courseName(u.course_id) ? `${courseName(u.course_id)} • ` : ''}
                          {u.class_code || '—'} • {u.sessionsPerWeek} session(s)/week
                          {u.termNumber ? ` • Term ${u.termNumber}` : ''}
                        </p>
                        <div className="mt-1"><UnitTypeLevelChip unitCode={u.unit_code} unitName={u.unit_name} /></div>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                  </div>
                </div>

                <div className="mt-3">
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-muted-foreground">Required documents</span>
                    <span className="font-medium">{cov.done}/{cov.total}</span>
                  </div>
                  <Progress value={cov.pct} className="h-2" />
                  <p className="text-xs text-muted-foreground mt-1">
                    {due.ready && due.progress[u.unit_code]
                      ? `Session plans ${due.progress[u.unit_code].plansOnFile}/${due.progress[u.unit_code].weeksSoFar} weeks so far · Class attendance ${due.progress[u.unit_code].attendanceOnFile}/3 · Records of work ${due.progress[u.unit_code].recordsOnFile}/2`
                      : `${weeklyKeys.size} session plan week(s) on file · Records of work ${rocCount}/2`}
                  </p>
                  {due.items.filter((it) => it.unit_code === u.unit_code).map((it) => (
                    <Link key={it.type + it.label} to={it.link}
                      className={`mt-1.5 flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm hover:bg-muted/50 ${it.overdue ? 'border-destructive/40' : 'border-amber-500/40'}`}>
                      <CalendarDays className={`w-3.5 h-3.5 shrink-0 ${it.overdue ? 'text-destructive' : 'text-amber-600'}`} />
                      <span className="flex-1 min-w-0 truncate">{it.type === 'Session Plan' ? 'Session plans' : 'Class attendance'}: {it.label}{it.overdue ? ' (overdue)' : ''}</span>
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                    </Link>
                  ))}
                </div>

                {complete ? (
                  <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" /> All required documents submitted
                  </p>
                ) : (
                  <ul className="mt-2.5 divide-y rounded-md border">
                    {cov.missing.map((t) => {
                      const rej = cov.rejected.includes(t)
                        ? u.docs.find((d) => d.document_type === t && d.status === 'REJECTED')
                        : undefined;
                      return (
                        <li key={t} className="flex items-center gap-2 px-2.5 py-1.5">
                          {rej
                            ? <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            : <span className="w-3.5 h-3.5 rounded-full border-2 border-muted-foreground/40 shrink-0" aria-hidden />}
                          <span className="text-sm flex-1 min-w-0 truncate">{t}{rej ? ' (needs correction)' : ''}</span>
                          <Button asChild size="sm" variant={rej ? 'outline' : 'ghost'} className="h-8 text-xs shrink-0">
                            {rej
                              ? <Link to={`/fix/${rej.id}`}>Review &amp; fix</Link>
                              : <Link to={`/upload?unit=${encodeURIComponent(u.unit_code)}&type=${encodeURIComponent(t)}`}><Upload className="w-3.5 h-3.5 mr-1" />Upload</Link>}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Button asChild size="sm" variant="outline" className="h-10 sm:h-9">
                    <Link to={`/upload?unit=${encodeURIComponent(u.unit_code)}`}>
                      <Upload className="w-4 h-4 mr-1" /> Upload for this unit
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="ghost" className="h-10 sm:h-9">
                    <Link to="/submissions">
                      <FileText className="w-4 h-4 mr-1" /> View submissions
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}


        {units.length === 0 && (
          <div className="text-center py-8 space-y-3">
            <p className="text-sm text-muted-foreground">No units keyed in for this session yet</p>
            <Button onClick={() => setShowForm(true)}><Plus className="w-4 h-4 mr-1" /> Add your first unit</Button>
          </div>
        )}
      </div>
    </div>
  );
}
