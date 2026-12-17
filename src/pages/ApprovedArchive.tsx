import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, FileArchive, Loader2, Info } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useHodScope } from '@/hooks/useHodScope';
import { useDepartments } from '@/hooks/useDepartments';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { getCurrentSession, getSessionOptions, sessionLabel, type SessionTerm } from '@/lib/sessions';
import { planParts, startArchiveDownload, type ArchivePart, type ArchiveSummaryRow } from '@/lib/archiveDownload';
import { PageHeader } from '@/components/common/PageHeader';
import { DocPreviewLink } from '@/components/common/DocPreviewLink';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';

const APPROVED = ['DP_APPROVED', 'ARCHIVED', 'EXPORTED'];
const ALL = '__ALL__';
const partKey = (p: ArchivePart) => `${p.department}|${p.label}`;

/**
 * Fully approved documents, for auditors: view them per trainer and download
 * a trainer, a department or (IQAO, DP, admin) the whole institution as ZIPs.
 */
export default function ApprovedArchive() {
  const { currentUser, activeRole, loading } = useAuth();
  const hod = useHodScope();
  const { active: allDepartments } = useDepartments();
  const [params] = useSearchParams();
  const isHod = activeRole === 'HOD';
  const allowed = ['HOD', 'IQA', 'DP_ACADEMICS', 'SUPER_ADMIN'].includes(activeRole);

  const current = getCurrentSession();
  const sessionOptions = useMemo(() => getSessionOptions(), []);
  const { data: adminSession } = useCurrentSession();
  const [year, setYear] = useState(current.year);
  const [term, setTerm] = useState<SessionTerm>(current.term);
  useEffect(() => {
    if (!adminSession) return;
    setYear(adminSession.session_year);
    setTerm(adminSession.session_term as SessionTerm);
  }, [adminSession]);

  const deptOptions = isHod ? hod.departments : allDepartments;
  const [dept, setDept] = useState<string>(params.get('department') || (isHod && hod.selected !== 'ALL' ? hod.selected : ALL));
  const deptValue = dept === ALL || deptOptions.includes(dept) ? dept : ALL;

  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: ['approved-archive', year, term, deptValue, activeRole],
    enabled: allowed,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc('approved_archive_summary' as never, {
        _year: year, _term: term, _department: deptValue === ALL ? null : deptValue,
      } as never);
      if (e) throw e;
      return (data || []) as unknown as ArchiveSummaryRow[];
    },
  });

  const byDept = useMemo(() => {
    const m = new Map<string, ArchiveSummaryRow[]>();
    for (const r of rows) m.set(r.department, [...(m.get(r.department) || []), r]);
    return [...m.entries()];
  }, [rows]);
  const parts = useMemo(() => planParts(rows), [rows]);
  const totalDocs = rows.reduce((n, r) => n + Number(r.documents), 0);

  const [busy, setBusy] = useState<string | null>(null);
  const [started, setStarted] = useState<Set<string>>(new Set());

  const download = async (key: string, input: Parameters<typeof startArchiveDownload>[0]) => {
    setBusy(key);
    try {
      await startArchiveDownload(input);
      setStarted((s) => new Set(s).add(key));
      toast({ title: 'Download started', description: 'Your browser is saving the ZIP. You can keep working.' });
      return true;
    } catch (e) {
      toast({ title: 'Download failed', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const downloadPart = (p: ArchivePart) =>
    download(partKey(p), { year, term, department: p.department, trainerIds: p.trainerIds, partLabel: p.label });

  // Several ZIPs one after another (the browser may ask once to allow multiple downloads).
  const downloadParts = async (list: ArchivePart[]) => {
    for (const p of list) {
      if (!(await downloadPart(p))) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  };

  if (loading) return null;
  if (!currentUser || !allowed) return <Navigate to="/" replace />;

  const showWhole = !isHod && deptValue === ALL && parts.length > 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approved documents"
        subtitle={isHod ? 'Final stamped documents of your department, for auditors' : 'Final stamped documents of every department, for auditors'}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-3xl">
        <div className="space-y-1">
          <span className="text-sm text-muted-foreground">Training session</span>
          <Select value={`${year}_${term}`} onValueChange={(v) => { setYear(Number(v.slice(0, 4))); setTerm(v.slice(5) as SessionTerm); }}>
            <SelectTrigger aria-label="Training session"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sessionOptions.map((o) => <SelectItem key={`${o.year}_${o.term}`} value={`${o.year}_${o.term}`}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {(deptOptions.length > 1 || !isHod) && (
          <div className="space-y-1">
            <span className="text-sm text-muted-foreground">Department</span>
            <Select value={deptValue} onValueChange={setDept}>
              <SelectTrigger aria-label="Department"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{isHod ? 'All my departments' : 'Whole institution'}</SelectItem>
                {deptOptions.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : error ? (
        <Card><CardContent className="p-6 text-sm text-destructive">Could not load the approved documents: {(error as Error).message}</CardContent></Card>
      ) : rows.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">
          No fully approved documents for {sessionLabel(year, term)} yet.
        </CardContent></Card>
      ) : (
        <>
          {showWhole && (
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold">Whole institution, {sessionLabel(year, term)}</p>
                    <p className="text-sm text-muted-foreground">
                      {totalDocs} documents from {rows.length} trainers in {byDept.length} departments, in {parts.length} ZIP{parts.length > 1 ? 's' : ''}.
                    </p>
                  </div>
                  <Button onClick={() => downloadParts(parts)} disabled={!!busy} className="gap-2">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    Download all ({parts.length} ZIP{parts.length > 1 ? 's' : ''})
                  </Button>
                </div>
                {parts.length > 1 && (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Info className="h-4 w-4 mt-0.5 shrink-0" />
                    Each department comes as its own ZIP (large ones in parts), so every download stays quick and reliable.
                    Your browser may ask once to allow several downloads.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {byDept.map(([department, trainers]) => {
            const deptParts = parts.filter((p) => p.department === department);
            const docs = trainers.reduce((n, r) => n + Number(r.documents), 0);
            return (
              <Card key={department}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-semibold flex items-center gap-2"><FileArchive className="h-5 w-5 text-primary shrink-0" /> {department}</p>
                      <p className="text-sm text-muted-foreground">{docs} documents, {trainers.length} trainer{trainers.length === 1 ? '' : 's'}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {deptParts.length === 1 ? (
                        <Button variant="outline" onClick={() => downloadPart(deptParts[0])} disabled={!!busy} className="gap-2">
                          {busy === partKey(deptParts[0]) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                          {started.has(partKey(deptParts[0])) ? 'Download again' : 'Download department'}
                        </Button>
                      ) : (
                        deptParts.map((p) => (
                          <Button key={p.label} variant="outline" onClick={() => downloadPart(p)} disabled={!!busy} className="gap-2"
                            title={`${p.trainers} trainers, ${p.documents} documents`}>
                            {busy === partKey(p) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                            {p.label}{started.has(partKey(p)) ? ' ✓' : ''}
                          </Button>
                        ))
                      )}
                    </div>
                  </div>
                  {deptParts.length > 1 && (
                    <p className="text-sm text-muted-foreground">
                      This department is large, so it downloads in {deptParts.length} ZIPs, split by trainer.
                    </p>
                  )}
                  <ul className="divide-y rounded-lg border">
                    {trainers.map((t) => (
                      <TrainerRow
                        key={t.trainer_id}
                        row={t}
                        year={year}
                        term={term}
                        busy={busy === `t:${t.trainer_id}`}
                        disabled={!!busy}
                        onDownload={() => download(`t:${t.trainer_id}`, {
                          year, term, department, trainerIds: [t.trainer_id], partLabel: t.trainer_name,
                        })}
                      />
                    ))}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}

function TrainerRow({ row, year, term, busy, disabled, onDownload }: {
  row: ArchiveSummaryRow; year: number; term: string; busy: boolean; disabled: boolean; onDownload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: docs = [], isLoading } = useQuery({
    queryKey: ['approved-archive-docs', row.department, row.trainer_id, year, term],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documents')
        .select('id, document_type, unit_code, unit_name, week_number, session_index, signed_file_url, file_url, dp_approved_at, status, updated_at')
        .eq('trainer_id', row.trainer_id)
        .eq('department', row.department)
        .eq('session_year', year)
        .eq('session_term', term)
        .in('status', APPROVED as never)
        .order('unit_code').order('document_type').order('week_number');
      if (error) throw error;
      return data || [];
    },
  });

  return (
    <li className="p-3 space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-start gap-2 text-left min-w-0" aria-expanded={open}>
          {open ? <ChevronDown className="h-4 w-4 mt-1 shrink-0" /> : <ChevronRight className="h-4 w-4 mt-1 shrink-0" />}
          <span className="min-w-0">
            <span className="font-medium">{row.trainer_name}</span>
            <span className="block text-sm text-muted-foreground">
              {[row.pf_number, row.section].filter(Boolean).join(' • ')}{row.pf_number || row.section ? ' • ' : ''}{row.documents} document{Number(row.documents) === 1 ? '' : 's'}
            </span>
          </span>
        </button>
        <Button size="sm" variant="ghost" onClick={onDownload} disabled={disabled} className="gap-2 self-start sm:self-auto">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
        </Button>
      </div>
      {open && (
        isLoading ? (
          <div className="pl-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : (
          <ul className="pl-6 space-y-1.5">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{d.document_type}</span>
                  <span className="text-muted-foreground">
                    {d.unit_code ? ` • ${d.unit_code}` : ''}{d.week_number ? ` • Week ${d.week_number}` : ''}{d.session_index ? ` • Session ${d.session_index}` : ''}
                  </span>
                </span>
                {d.status === 'DP_APPROVED' && <Badge variant="secondary" className="font-normal">Awaiting IQAO archiving</Badge>}
                <DocPreviewLink fileRef={d.signed_file_url || d.file_url} label="View" version={d.updated_at} />
              </li>
            ))}
          </ul>
        )
      )}
    </li>
  );
}
