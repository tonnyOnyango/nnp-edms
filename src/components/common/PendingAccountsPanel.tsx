import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import { Check, UserPlus, X } from 'lucide-react';

interface PendingRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  department: string | null;
  section: string | null;
  pf_number: string | null;
  created_at: string;
  /** Other accounts with the same PF number or name: maybe a second sign-up. */
  sameAs: string[];
}

const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * New self sign-ups waiting for approval. The system administrator sees all;
 * a HOD sees those in their own department. Renders nothing when none wait.
 */
export function PendingAccountsPanel() {
  const { currentUser, activeRole } = useAuth();
  const qc = useQueryClient();
  const isAdmin = activeRole === 'SUPER_ADMIN';
  const isHod = activeRole === 'HOD';
  const depts = currentUser?.hodDepartments ?? [];
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const { data = [] } = useQuery({
    queryKey: ['pending-accounts', activeRole, depts.join('|')],
    enabled: !!currentUser && (isAdmin || (isHod && depts.length > 0)),
    refetchInterval: 60_000,
    queryFn: async () => {
      let q = supabase.from('profiles')
        .select('user_id, full_name, email, department, section, pf_number, created_at')
        .eq('account_status' as never, 'PENDING' as never)
        .order('created_at', { ascending: true });
      if (!isAdmin) q = q.in('department', depts);
      const { data, error } = await q;
      if (error) return []; // column not there yet (before the migration)
      const rows = (data || []) as unknown as Omit<PendingRow, 'sameAs'>[];
      if (!rows.length) return [];

      // Look for the same person under another email.
      const pfs = [...new Set(rows.map((r) => r.pf_number?.trim()).filter(Boolean))] as string[];
      const names = [...new Set(rows.map((r) => r.full_name?.trim()).filter(Boolean))] as string[];
      const others: { user_id: string; email: string | null; full_name: string | null; pf_number: string | null }[] = [];
      for (const [col, vals] of [['pf_number', pfs], ['full_name', names]] as const) {
        if (!vals.length) continue;
        const { data: found } = await supabase.from('profiles')
          .select('user_id, email, full_name, pf_number').in(col, vals).limit(200);
        others.push(...((found || []) as typeof others));
      }
      return rows.map((r) => ({
        ...r,
        sameAs: [...new Set(others
          .filter((o) => o.user_id !== r.user_id && (
            (!!r.pf_number && norm(o.pf_number) === norm(r.pf_number)) ||
            (!!r.full_name && norm(o.full_name) === norm(r.full_name))))
          .map((o) => o.email || '(no email)'))],
      }));
    },
  });

  const review = useMutation({
    mutationFn: async ({ userId, decision, reason }: { userId: string; decision: 'APPROVED' | 'REJECTED'; reason?: string }) => {
      const { error } = await supabase.rpc('review_account' as never, { _user_id: userId, _decision: decision, _note: reason ?? null } as never);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast({ title: v.decision === 'APPROVED' ? 'Account approved' : 'Account rejected' });
      setRejecting(null);
      setNote('');
      qc.invalidateQueries({ queryKey: ['pending-accounts'] });
    },
    onError: (e: Error) => toast({ title: 'Could not update the account', description: e.message, variant: 'destructive' }),
  });

  if (!data.length) return null;

  return (
    <Card className="mb-4 border-amber-500/50">
      <CardContent className="p-4">
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-amber-600" />
          <p className="text-sm font-semibold">
            {data.length} new account{data.length === 1 ? '' : 's'} waiting for approval
          </p>
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          People who signed up themselves can only submit documents once approved. Check that each one is a member of staff{isAdmin ? '' : ' in your department'}.
        </p>
        <ul className="mt-3 divide-y">
          {data.map((p) => (
            <li key={p.user_id} className="py-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{p.full_name || '(no name yet)'}</p>
                <p className="text-xs text-muted-foreground break-all">
                  {p.email}{p.pf_number ? ` · ${p.pf_number}` : ''}{isAdmin ? ` · ${p.department || 'no department yet'}` : ''}
                  {p.section ? ` · ${p.section}` : ''}
                  {' · signed up '}{new Date(p.created_at).toLocaleDateString()}
                </p>
                {p.sameAs.length > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5 break-all">
                    Same PF number or name as {p.sameAs.join(', ')}. Check it is not a second account before approving.
                  </p>
                )}
              </div>
              {rejecting === p.user_id ? (
                <div className="flex flex-wrap gap-2 sm:w-[24rem]">
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (shown to the person)" className="h-8 text-xs flex-1 min-w-[10rem]" />
                  <Button size="sm" variant="destructive" className="h-8" disabled={review.isPending}
                    onClick={() => review.mutate({ userId: p.user_id, decision: 'REJECTED', reason: note })}>Reject</Button>
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => setRejecting(null)}>Cancel</Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Button size="sm" className="h-8 gap-1" disabled={review.isPending}
                    onClick={() => review.mutate({ userId: p.user_id, decision: 'APPROVED' })}>
                    <Check className="w-3.5 h-3.5" /> Approve
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => { setRejecting(p.user_id); setNote(''); }}>
                    <X className="w-3.5 h-3.5" /> Reject
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
