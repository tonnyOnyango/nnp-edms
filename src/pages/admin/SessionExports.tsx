import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useDepartments } from '@/hooks/useDepartments';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ActionGuardButton } from '@/components/common/ActionGuardButton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { HardDrive, Loader2, FileArchive, Download } from 'lucide-react';
import { toast } from 'sonner';
import { Navigate, Link } from 'react-router-dom';

type SessionKey = 'JAN_APR' | 'MAY_AUG' | 'SEP_DEC';

const SESSIONS: { key: SessionKey; label: string }[] = [
  { key: 'JAN_APR', label: 'January – April' },
  { key: 'MAY_AUG', label: 'May – August' },
  { key: 'SEP_DEC', label: 'September – December' },
];

type Counts = { archived: number; freeable: number; notOnDrive: number; freed: number };

/**
 * Free storage: removes the server copy of archived documents that are already
 * safely on Google Drive. Nothing is downloaded here; approved documents are
 * downloaded from the Approved documents page (/archive), like every other role.
 */
export default function SessionExports() {
  const { activeRole } = useAuth();
  const { active: DEPARTMENTS } = useDepartments();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(currentYear);
  const [department, setDepartment] = useState<string>('ALL');
  const [busy, setBusy] = useState<SessionKey | null>(null);
  const [progress, setProgress] = useState<{ done: number; failed: number } | null>(null);
  const [confirm, setConfirm] = useState<{ session: SessionKey; count: number } | null>(null);

  const allowed = activeRole === 'SUPER_ADMIN';

  const { data: counts, refetch, isLoading } = useQuery({
    enabled: allowed,
    queryKey: ['free-storage-counts', year, department],
    queryFn: async () => {
      const head = (s: SessionKey) => {
        let q = supabase
          .from('documents')
          .select('id', { count: 'exact', head: true })
          .eq('session_year' as never, year as never)
          .eq('session_term' as never, s as never);
        if (department !== 'ALL') q = q.eq('department', department);
        return q;
      };
      const entries = await Promise.all(
        SESSIONS.map(async (s) => {
          const [a, f, n, d] = await Promise.all([
            head(s.key).in('status', ['ARCHIVED', 'EXPORTED']),
            head(s.key).in('status', ['ARCHIVED', 'EXPORTED']).eq('storage_tier' as never, 'cloud' as never).not('gdrive_file_id' as never, 'is', null),
            head(s.key).in('status', ['ARCHIVED', 'EXPORTED']).is('gdrive_file_id' as never, null as never),
            head(s.key).in('status', ['ARCHIVED', 'EXPORTED']).eq('storage_tier' as never, 'drive' as never),
          ]);
          const c: Counts = { archived: a.count ?? 0, freeable: f.count ?? 0, notOnDrive: n.count ?? 0, freed: d.count ?? 0 };
          return [s.key, c] as const;
        }),
      );
      return Object.fromEntries(entries) as Record<SessionKey, Counts>;
    },
  });

  const yearOptions = useMemo(
    () => [currentYear - 2, currentYear - 1, currentYear, currentYear + 1].sort((a, b) => b - a),
    [currentYear],
  );

  if (!allowed) return <Navigate to="/" replace />;

  async function freeStorage(session: SessionKey) {
    setBusy(session);
    setProgress({ done: 0, failed: 0 });
    let done = 0;
    let failed = 0;
    let afterId: string | undefined;
    try {
      // The server handles a batch per call and says how many are left.
      for (let round = 0; round < 200; round++) {
        const { data, error } = await supabase.functions.invoke('offload-to-drive', {
          body: {
            sessionYear: year,
            sessionTerm: session,
            department: department === 'ALL' ? undefined : department,
            markExported: true,
            afterId,
          },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        done += data?.offloaded ?? 0;
        failed += (data?.total ?? 0) - (data?.offloaded ?? 0);
        setProgress({ done, failed });
        if (!data?.lastId || !data?.remaining) break;
        afterId = data.lastId;
      }
      if (failed > 0) {
        toast.warning(`Freed ${done} document(s). ${failed} could not be confirmed on Drive and were kept.`);
      } else {
        toast.success(done ? `Freed storage for ${done} document(s)` : 'Nothing to free for this session');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not free storage');
    } finally {
      setBusy(null);
      setConfirm(null);
      refetch();
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Free storage"
        subtitle="Remove server copies of archived documents that are already safe on Google Drive"
      />

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            New uploads go straight to Google Drive, so they take no space on the server. This page only clears
            older documents that still have a copy on the server as well as on Drive. To download approved
            documents, use the Approved documents page.
          </p>
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link to="/archive"><Download className="w-4 h-4" /> Approved documents</Link>
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1 w-full sm:w-auto">
          <span className="text-sm text-muted-foreground">Academic year</span>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-full sm:w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              {yearOptions.map((y) => (
                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1 w-full sm:w-auto">
          <span className="text-sm text-muted-foreground">Department</span>
          <Select value={department} onValueChange={setDepartment}>
            <SelectTrigger className="w-full sm:w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All departments</SelectItem>
              {DEPARTMENTS.map((d) => (
                <SelectItem key={d} value={d}>{d}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex gap-1 sm:ml-auto">
          <Button asChild variant="ghost" size="sm">
            <Link to="/admin/offload-schedules">Auto-offload settings</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/admin/storage-audit">Storage audit</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {SESSIONS.map((s) => {
          const c = counts?.[s.key];
          const isBusy = busy === s.key;
          return (
            <Card key={s.key}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileArchive className="w-4 h-4 text-primary" />
                  {s.label}
                </CardTitle>
                <p className="text-xs text-muted-foreground">{year}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <Row label="Archived documents" value={c?.archived} loading={isLoading} />
                <Row label="Ready to free (on Drive)" value={c?.freeable} loading={isLoading} />
                <Row label="On Drive only (nothing to free)" value={c?.freed} loading={isLoading} />
                <Row
                  label="Not yet on Drive (kept)"
                  value={c?.notOnDrive}
                  loading={isLoading}
                  tone={c && c.notOnDrive > 0 ? 'warn' : 'ok'}
                />
                {isBusy && progress && (
                  <p className="text-xs text-muted-foreground" role="status">
                    Freed {progress.done}{progress.failed ? `, kept ${progress.failed}` : ''}…
                  </p>
                )}
                <ActionGuardButton
                  action="export"
                  className="w-full"
                  variant="destructive"
                  disabled={!c?.freeable || !!busy}
                  onClick={() => c && setConfirm({ session: s.key, count: c.freeable })}
                >
                  {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <HardDrive className="w-4 h-4" />}
                  Free storage
                </ActionGuardButton>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Free server storage?</AlertDialogTitle>
            <AlertDialogDescription>
              The server copies of {confirm?.count} archived document(s) will be deleted. Each one is
              checked on Google Drive first; any that can't be confirmed there are kept. The documents
              stay viewable and downloadable from Drive, and their records and audit trail are kept.
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); if (confirm) freeStorage(confirm.session); }}
              disabled={!!busy}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Free storage
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Row({ label, value, loading, tone }: { label: string; value?: number; loading?: boolean; tone?: 'warn' | 'ok' }) {
  const cls = tone === 'warn' ? 'text-amber-600' : tone === 'ok' ? 'text-emerald-600' : '';
  return (
    <div className="flex justify-between text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-semibold ${cls}`}>{loading ? '…' : value ?? 0}</span>
    </div>
  );
}
