import { CheckCircle2, Loader2, PackageCheck } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { useWording } from '@/hooks/useAssessment';
import { useConfirmReceived, useMyIssuedPapers } from '@/hooks/usePrintRoom';

const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/** Sealed papers the Assessment Officer issued to me: I confirm I received them. */
export default function Received() {
  const { wording } = useWording();
  const { data = [], isLoading } = useMyIssuedPapers();
  const confirm = useConfirmReceived();
  const waiting = data.filter((p) => !p.received_at);

  return (
    <div className="space-y-4">
      <PageHeader title="Papers collected" subtitle={`Sealed assessment papers the ${wording.AO.office} issued to you`} />
      {isLoading ? <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /> : !data.length ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No papers issued to you.</CardContent></Card>
      ) : (
        <>
          {waiting.length > 0 && (
            <p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
              Confirm each paper you received, as well as signing the department's issue register. Keep it sealed until you are in front of the candidates.
            </p>
          )}
          <Card>
            <CardContent className="p-0">
              <ul className="divide-y">
                {data.map((p) => (
                  <li key={p.id} className="flex flex-col gap-2 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-0.5">
                      <p><span className="font-semibold">{p.label}</span> {p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''}</p>
                      <p className="text-muted-foreground">
                        Class {p.class_code} · {p.candidates} candidates{p.issue_code ? ` · code ${p.issue_code}` : ''}
                        {p.stand_in && p.trainer ? ` · collected for ${p.trainer}` : ''}
                      </p>
                      <p className="text-muted-foreground">Issued {time(p.issued_at)}{p.issued_by_name ? ` by ${p.issued_by_name}` : ''}</p>
                    </div>
                    {p.received_at ? (
                      <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" />Received {time(p.received_at)}</span>
                    ) : (
                      <Button disabled={confirm.isPending} onClick={async () => {
                        try { await confirm.mutateAsync(p.id); toast({ title: `${p.label} received`, description: `The ${wording.AO.office} sees your confirmation.` }); }
                        catch (e) { toast({ title: 'Not confirmed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
                      }}>{confirm.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PackageCheck className="mr-1 h-4 w-4" />}I received it</Button>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
