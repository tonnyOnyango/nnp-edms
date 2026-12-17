import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Loader2, Search, AlertTriangle } from 'lucide-react';
import { trainerCoverage, type ReportDoc } from '@/lib/reportMetrics';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HodDepartmentPicker } from '@/components/common/HodDepartmentPicker';
import { useHodScope } from '@/hooks/useHodScope';
import { useDepartments } from '@/hooks/useDepartments';
import { toast } from '@/hooks/use-toast';

export default function HodDashboard() {
  useAuth();
  const hod = useHodScope();
  const { sectionsOf } = useDepartments();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const { data: session } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term;

  // Counts cover the current training session only.
  const { data, isLoading } = useQuery({
    queryKey: ['hod-dashboard', hod.scope.join('|'), year, term],
    enabled: hod.scope.length > 0 && !!year && !!term,
    queryFn: async () => {
      const [trainersRes, docsRes, configsRes] = await Promise.all([
        supabase.from('profiles').select('*').in('department', hod.scope),
        supabase.from('documents').select('*').in('department', hod.scope).eq('session_year', year!).eq('session_term', term!),
        supabase.from('unit_session_config' as never).select('*').in('department', hod.scope).eq('session_year' as never, year as never).eq('session_term' as never, term as never),
      ]);
      return {
        trainers: (trainersRes.data || []) as Array<{ user_id: string; full_name: string; email: string; pf_number: string | null; department: string | null; section?: string | null }>,
        docs: docsRes.data || [],
        configs: (configsRes.data || []) as unknown as Array<{ trainer_id: string; department: string; unit_code: string; unit_name: string | null }>,
      };
    },
  });

  // Same rules as the Reports page: each unit + document type counts once,
  // and a rejected document is not counted until it is re-uploaded.
  const coverage = useMemo(() => {
    if (!data) return new Map<string, ReturnType<typeof trainerCoverage>[number]>();
    const list = trainerCoverage({ docs: data.docs as unknown as ReportDoc[], configs: data.configs, profiles: data.trainers });
    return new Map(list.map((c) => [c.id, c]));
  }, [data]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data.trainers
      .filter((t) => !search || t.full_name?.toLowerCase().includes(search.toLowerCase()) || t.email?.toLowerCase().includes(search.toLowerCase()))
      .map((t) => {
        const tDocs = data.docs.filter((d) => d.trainer_id === t.user_id);
        const submitted = tDocs.filter((d) => d.status === 'SUBMITTED').length;
        const approved = tDocs.filter((d) => ['HOD_APPROVED', 'IQA_REVIEWED', 'DP_APPROVED', 'ARCHIVED', 'EXPORTED'].includes(d.status)).length;
        const rejected = tDocs.filter((d) => d.status === 'REJECTED').length;
        const cov = coverage.get(t.user_id);
        const unitCount = cov?.units ?? 0;
        const expectedOneTime = cov?.expected ?? 0;
        const missingOneTime = Math.max(0, expectedOneTime - (cov?.covered ?? 0));
        return { ...t, submitted, approved, rejected, unitCount, missingOneTime, expectedOneTime };
      });
  }, [data, search, coverage]);

  if (isLoading) {
    return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Trainer dashboard" subtitle={`${hod.label} • ${rows.length} trainer(s)${year && term ? ` • ${sessionLabel(year, term as SessionTerm)}` : ''}`} />
      <HodDepartmentPicker />
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search trainer…" className="pl-9" />
      </div>
      {rows.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">
          No trainers found in this department.
        </CardContent></Card>
      ) : rows.map((r) => (
        <Card key={r.user_id}>
          <CardContent className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{r.full_name}</p>
                <p className="text-xs text-muted-foreground">{r.email}{r.pf_number ? ` • ${r.pf_number}` : ''}</p>
                {hod.multiple && <p className="text-xs text-muted-foreground">{r.department}</p>}
              </div>
              <Badge variant="secondary" className="text-[0.6875rem]">{r.unitCount} unit(s)</Badge>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center text-xs">
              <Stat label="Pending" value={r.submitted} tone="muted" />
              <Stat label="Approved" value={r.approved} tone="primary" />
              <Stat label="Rejected, re-upload" value={r.rejected} tone="destructive" />
              <Stat label="Still missing" value={`${r.missingOneTime}/${r.expectedOneTime}`} tone={r.missingOneTime > 0 ? 'warning' : 'primary'} />
            </div>
            {sectionsOf(r.department).length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Section</span>
                <Select
                  value={r.section || ''}
                  onValueChange={async (v) => {
                    const { error } = await supabase.rpc('set_profile_section' as never, { _user_id: r.user_id, _section: v } as never);
                    if (error) toast({ title: 'Could not change the section', description: error.message, variant: 'destructive' });
                    else { toast({ title: `${r.full_name}: ${v}` }); qc.invalidateQueries({ queryKey: ['hod-dashboard'] }); }
                  }}
                >
                  <SelectTrigger className="h-9 w-full sm:w-[16rem]" aria-label={`Section for ${r.full_name}`}>
                    <SelectValue placeholder="Not set yet" />
                  </SelectTrigger>
                  <SelectContent>
                    {sectionsOf(r.department).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {r.missingOneTime > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-3 h-3" /> {r.missingOneTime} one-time document(s) outstanding
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone: 'muted' | 'primary' | 'destructive' | 'warning' }) {
  const cls =
    tone === 'destructive' ? 'text-destructive' :
    tone === 'warning' ? 'text-amber-600' :
    tone === 'primary' ? 'text-primary' : 'text-foreground';
  return (
    <div className="rounded border p-2">
      <p className={`text-base font-bold ${cls}`}>{value}</p>
      <p className="text-[0.6875rem] text-muted-foreground">{label}</p>
    </div>
  );
}
