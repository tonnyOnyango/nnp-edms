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
  pf_number: string | null;
  created_at: string;
}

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
        .select('user_id, full_name, email, department, pf_number, created_at')
        .eq('account_status' as never, 'PENDING' as never)
        .order('created_at', { ascending: true });
      if (!isAdmin) q = q.in('department', depts);
      const { data, error } = await q;
      if (error) return []; // column not there yet (before the migration)
      return (data || []) as unknown as PendingRow[];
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
                  {' · signed up '}{new Date(p.created_at).toLocaleDateString()}
                </p>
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
