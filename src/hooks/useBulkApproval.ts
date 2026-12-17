// Bulk approval: the system admin's per-role switch, and background signing
// jobs (queued here, signed on the server by the bulk-approval function).
import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

export type BulkRole = 'HOD' | 'IQA' | 'DP_ACADEMICS';
export type BulkTarget = 'HOD_APPROVED' | 'IQA_REVIEWED' | 'DP_APPROVED' | 'ARCHIVED';

export const BULK_ROLE_FOR: Record<BulkTarget, BulkRole> = {
  HOD_APPROVED: 'HOD',
  IQA_REVIEWED: 'IQA',
  DP_APPROVED: 'DP_ACADEMICS',
  ARCHIVED: 'IQA',
};

/** Used until the database update is in, and if the switch can't be read. */
const DEFAULTS: Record<BulkRole, boolean> = { HOD: false, IQA: true, DP_ACADEMICS: true };

export function useBulkApprovalSettings() {
  return useQuery({
    queryKey: ['bulk-approval-settings'],
    staleTime: 60_000,
    queryFn: async (): Promise<Record<BulkRole, boolean>> => {
      const { data, error } = await supabase.from('bulk_approval_settings' as never).select('role, enabled');
      if (error || !data) return DEFAULTS;
      const out = { ...DEFAULTS };
      for (const r of data as { role: BulkRole; enabled: boolean }[]) out[r.role] = r.enabled;
      return out;
    },
  });
}

export function useSetBulkApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ role, enabled }: { role: BulkRole; enabled: boolean }) => {
      const { data, error } = await supabase
        .from('bulk_approval_settings' as never)
        .update({ enabled } as never)
        .eq('role' as never, role as never)
        .select('role');
      if (error) throw error;
      if (!(data as unknown[] | null)?.length) throw new Error('Only the system admin can change this');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bulk-approval-settings'] }),
  });
}

export interface ApprovalJob {
  id: string;
  role: BulkRole;
  target_status: BulkTarget;
  label: string | null;
  total: number;
  state: 'QUEUED' | 'RUNNING' | 'DONE' | 'CANCELLED';
  created_at: string;
  heartbeat_at: string | null;
  finished_at: string | null;
  progress: { pending: number; done: number; failed: number; skipped: number };
}

async function callBulk(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('bulk-approval', { body });
  if (data && (data as { error?: string }).error) throw new Error((data as { error: string }).error);
  if (error) {
    let msg = error.message;
    try {
      const ctx = (error as unknown as { context?: Response }).context;
      if (ctx?.json) { const j = await ctx.json(); if (j?.error) msg = j.error; }
    } catch { /* keep msg */ }
    throw new Error(msg);
  }
  return data as Record<string, unknown>;
}

/** The signed-in approver's jobs from the last 3 days, with live progress. */
export function useMyApprovalJobs(targets: BulkTarget[]) {
  const { user } = useAuth();
  const key = targets.join(',');
  const q = useQuery({
    enabled: !!user,
    queryKey: ['approval-jobs', user?.id, key],
    refetchInterval: (query) => {
      const jobs = query.state.data as ApprovalJob[] | undefined;
      return jobs?.some((j) => j.state === 'QUEUED' || j.state === 'RUNNING') ? 4000 : false;
    },
    queryFn: async (): Promise<ApprovalJob[]> => {
      const since = new Date(Date.now() - 3 * 86400_000).toISOString();
      const { data, error } = await supabase
        .from('approval_jobs' as never)
        .select('id, role, target_status, label, total, state, created_at, heartbeat_at, finished_at')
        .eq('approver_id' as never, user!.id as never)
        .in('target_status' as never, targets as never)
        .gte('created_at' as never, since as never)
        .order('created_at' as never, { ascending: false })
        .limit(5);
      if (error) return [];
      const jobs = (data || []) as unknown as Omit<ApprovalJob, 'progress'>[];
      return Promise.all(jobs.map(async (j) => {
        const { data: p } = await supabase.rpc('approval_job_progress' as never, { _job: j.id } as never);
        const row = (p as ApprovalJob['progress'][] | null)?.[0] ?? { pending: 0, done: 0, failed: 0, skipped: 0 };
        return { ...j, progress: row };
      }));
    },
  });

  // A job whose worker went quiet (server restart, for example) is picked up again.
  const jobs = q.data;
  useEffect(() => {
    for (const j of jobs || []) {
      if (j.state !== 'QUEUED' && j.state !== 'RUNNING') continue;
      const quiet = !j.heartbeat_at || Date.now() - new Date(j.heartbeat_at).getTime() > 120_000;
      const old = Date.now() - new Date(j.created_at).getTime() > 60_000;
      if (quiet && old) callBulk({ action: 'resume', jobId: j.id }).catch(() => { /* next poll tries again */ });
    }
  }, [jobs]);

  return q;
}

export function useQueueBulkApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { status: BulkTarget; docIds: string[]; label?: string }) =>
      callBulk({ action: 'queue', ...input }) as Promise<{ jobId: string; total: number; skipped: number }>,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['approval-jobs'] }),
  });
}

export function useApprovalJobAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { action: 'cancel' | 'retry'; jobId: string }) => callBulk(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['approval-jobs'] });
      qc.invalidateQueries({ queryKey: ['documents'] });
    },
  });
}

/** Problem documents of a job, for the details list. */
export function useApprovalJobProblems(jobId: string | null) {
  return useQuery({
    enabled: !!jobId,
    queryKey: ['approval-job-problems', jobId],
    queryFn: async () => {
      const { data } = await supabase
        .from('approval_job_items' as never)
        .select('document_id, state, message')
        .eq('job_id' as never, jobId as never)
        .in('state' as never, ['FAILED', 'SKIPPED'] as never)
        .limit(200);
      const items = (data || []) as unknown as { document_id: string; state: string; message: string | null }[];
      if (!items.length) return [];
      const { data: docs } = await supabase
        .from('documents')
        .select('id, document_type, unit_code, week_number, file_name')
        .in('id', items.map((i) => i.document_id));
      const byId = new Map((docs || []).map((d) => [d.id, d]));
      return items.map((i) => ({ ...i, doc: byId.get(i.document_id) }));
    },
  });
}
