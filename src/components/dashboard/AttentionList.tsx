// "What needs your attention?" for approvers, from live data. Each line is a
// job with a count and a link; it disappears when its count reaches zero.
// Waiting times are compared with the SLA targets the administrator set
// (Efficiency page), or 48 hours where none is set.

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { trainerCoverage, type ReportDoc } from '@/lib/reportMetrics';

const DEFAULT_TARGET_H = 48;

type Row = {
  id: string; status: string; trainer_id: string; department: string; document_type: string;
  unit_code: string | null; submitted_at: string; hod_approved_at: string | null;
  iqa_reviewed_at: string | null; dp_approved_at: string | null;
};

/** Where each role's waiting documents sit, and when they arrived there. */
const JOBS: Record<string, { status: string; stage: string; since: keyof Row; to: string; text: string }[]> = {
  HOD: [{ status: 'SUBMITTED', stage: 'HOD', since: 'submitted_at', to: '/hod/queue', text: 'waiting for your verification' }],
  IQA: [
    { status: 'HOD_APPROVED', stage: 'IQA_REVIEW', since: 'hod_approved_at', to: '/iqa/review', text: 'waiting for your review' },
    { status: 'DP_APPROVED', stage: 'IQA', since: 'dp_approved_at', to: '/iqa/archive', text: 'approved by the DP, waiting to be archived' },
  ],
  DP_ACADEMICS: [{ status: 'IQA_REVIEWED', stage: 'DP', since: 'iqa_reviewed_at', to: '/dp/queue', text: 'waiting for your approval' }],
};

const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0);
const age = (h: number) => (h >= 48 ? `${Math.floor(h / 24)} days` : `${Math.max(1, Math.round(h))} h`);

interface Item { key: string; to: string; tone: 'warn' | 'normal'; title: string; detail?: string }

export function AttentionList() {
  const { activeRole, currentUser } = useAuth();
  const jobs = JOBS[activeRole] || [];
  const depts = currentUser?.hodDepartments || [];
  const isHod = activeRole === 'HOD';
  const { data: session } = useCurrentSession();
  const year = session?.session_year;
  const term = session?.session_term;

  const { data, isLoading } = useQuery({
    queryKey: ['attention', activeRole, depts.join('|'), year, term],
    enabled: jobs.length > 0 && (!isHod || depts.length > 0),
    refetchInterval: 60_000,
    queryFn: async () => {
      let q = supabase
        .from('documents')
        .select('id, status, trainer_id, department, document_type, unit_code, submitted_at, hod_approved_at, iqa_reviewed_at, dp_approved_at')
        .in('status', jobs.map((j) => j.status) as never)
        .limit(1000);
      if (isHod) q = q.in('department', depts);
      const [docs, sla] = await Promise.all([q, supabase.from('sla_targets').select('stage, document_type, target_hours')]);
      let coverage: ReturnType<typeof trainerCoverage> = [];
      let rejected = 0;
      if (isHod && year && term) {
        const [p, d, c] = await Promise.all([
          supabase.from('profiles').select('user_id, full_name, email, pf_number, department').in('department', depts),
          supabase.from('documents').select('id, trainer_id, department, document_type, unit_code, status').in('department', depts).eq('session_year', year).eq('session_term', term).limit(5000),
          supabase.from('unit_session_config' as never).select('trainer_id, department, unit_code, unit_name').in('department', depts).eq('session_year' as never, year as never).eq('session_term' as never, term as never),
        ]);
        coverage = trainerCoverage({
          docs: (d.data || []) as unknown as ReportDoc[],
          configs: (c.data || []) as never,
          profiles: (p.data || []) as never,
        });
        rejected = (d.data || []).filter((x) => x.status === 'REJECTED').length;
      }
      return {
        docs: (docs.data || []) as Row[],
        sla: (sla.data || []) as { stage: string; document_type: string | null; target_hours: number }[],
        coverage,
        rejected,
      };
    },
  });

  const items = useMemo<Item[]>(() => {
    if (!data) return [];
    const out: Item[] = [];
    const target = (stage: string, type: string) =>
      data.sla.find((s) => s.stage === stage && s.document_type === type)?.target_hours
      ?? data.sla.find((s) => s.stage === stage && !s.document_type)?.target_hours
      ?? DEFAULT_TARGET_H;
    for (const j of jobs) {
      const list = data.docs.filter((d) => d.status === j.status);
      if (!list.length) continue;
      const ages = list.map((d) => ({ h: hoursSince(d[j.since] as string | null), t: target(j.stage, d.document_type) }));
      const late = ages.filter((a) => a.h > a.t).length;
      const oldest = Math.max(...ages.map((a) => a.h));
      out.push({
        key: j.to,
        to: j.to,
        tone: late ? 'warn' : 'normal',
        title: `${list.length} document${list.length === 1 ? '' : 's'} ${j.text}`,
        detail: late ? `${late} past the target time · oldest ${age(oldest)}` : `Oldest waiting ${age(oldest)}`,
      });
    }
    if (isHod) {
      const withUnits = data.coverage.filter((c) => c.units > 0);
      const behind = withUnits.filter((c) => c.covered < c.expected || !c.workloadOnFile);
      const noUnits = data.coverage.filter((c) => c.units === 0);
      if (behind.length) out.push({
        key: 'behind', to: '/hod/dashboard', tone: 'normal',
        title: `${behind.length} trainer${behind.length === 1 ? ' has' : 's have'} documents missing this session`,
        detail: behind.slice(0, 3).map((c) => c.name).join(', ') + (behind.length > 3 ? ` and ${behind.length - 3} more` : ''),
      });
      if (noUnits.length) out.push({
        key: 'nounits', to: '/hod/dashboard', tone: 'normal',
        title: `${noUnits.length} trainer${noUnits.length === 1 ? ' has' : 's have'} not registered any units yet`,
      });
      if (data.rejected) out.push({
        key: 'rejected', to: '/hod/dashboard', tone: 'normal',
        title: `${data.rejected} rejected document${data.rejected === 1 ? '' : 's'} waiting for trainers to correct`,
      });
    }
    return out;
  }, [data, jobs, isHod]);

  if (!jobs.length) return null;

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold">What needs your attention?</h2>
      {isLoading ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Checking…</CardContent></Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="text-sm font-semibold">All clear. Nothing is waiting for you.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0 divide-y">
            {items.map((it) => (
              <Link key={it.key} to={it.to} className="flex items-center gap-3 px-3 sm:px-4 py-3 hover:bg-muted/50 transition-colors">
                {it.tone === 'warn'
                  ? <AlertTriangle className="w-5 h-5 text-destructive shrink-0" />
                  : it.key.startsWith('/') ? <Clock className="w-5 h-5 text-primary shrink-0" /> : <Users className="w-5 h-5 text-muted-foreground shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{it.title}</p>
                  {it.detail && <p className={`text-xs ${it.tone === 'warn' ? 'text-destructive' : 'text-muted-foreground'} truncate`}>{it.detail}</p>}
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
