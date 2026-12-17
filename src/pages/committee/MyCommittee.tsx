import { CheckCircle2, Info, Loader2, UsersRound } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { roleLabel, useMyCommittees } from '@/hooks/useCommittees';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The committees the signed-in person sits on, and the papers waiting for them. */
export default function MyCommittee() {
  const { data: committees = [], isLoading, error } = useMyCommittees();

  return (
    <div className="space-y-4">
      <PageHeader title="Validation committee" subtitle="Committees you sit on and the papers waiting for them" />
      {isLoading && <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {!isLoading && !committees.length && (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">You are not on a validation committee. Your HOD sets them up.</CardContent></Card>
      )}

      {committees.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Papers are validated at a sitting, with the full committee present. They open in the shared workspace once the Chair or Secretary starts the sitting.</span>
        </div>
      )}

      {committees.map((c) => (
        <Card key={c.id}>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold"><UsersRound className="h-4 w-4" />{c.name}</p>
                <p className="text-sm text-muted-foreground">
                  {c.department} · {c.sections.length ? c.sections.join(', ') : 'whole department'} · You are {c.my_role === 'MEMBER' ? 'a member' : `the ${roleLabel(c.my_role)}`}
                </p>
              </div>
              {c.not_ready
                ? <Badge variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-200">Not ready: {c.not_ready.toLowerCase()}</Badge>
                : <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Ready</Badge>}
            </div>
            <ul className="flex flex-wrap gap-2 text-sm">
              {c.members.map((m) => (
                <li key={m.user_id} className="rounded-full border px-2.5 py-0.5">
                  {m.full_name}{m.role !== 'MEMBER' && <span className="font-semibold"> · {roleLabel(m.role)}</span>}
                </li>
              ))}
            </ul>
            <div>
              <p className="text-sm font-medium">Waiting for validation ({c.papers.length})</p>
              {c.papers.length ? (
                <ul className="mt-1 divide-y rounded-md border text-sm">
                  {c.papers.map((p) => (
                    <li key={p.id} className="px-3 py-2">
                      <span className="font-semibold">{p.label}</span> · {p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''} · Class {p.class_code}
                      <span className="text-muted-foreground"> · submitted {day(p.submitted_at)}</span>
                      {p.mine && <div className="text-muted-foreground">Your own paper: you won't take part in deciding it.</div>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">Nothing waiting.</p>}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
