import { useState } from 'react';
import { Loader2, Mail } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';

type Section = { title: string; lines: string[]; late: number };
type Recipient = { name: string; email: string; demo: boolean; subject: string; sections: Section[] };

/** System admin: check that email works and see who gets tomorrow's morning summary. */
export function EmailSummaryCard() {
  const [busy, setBusy] = useState<'test' | 'preview' | null>(null);
  const [preview, setPreview] = useState<Recipient[] | null>(null);

  const call = async (kind: 'test' | 'preview') => {
    setBusy(kind);
    const { data, error } = await supabase.functions.invoke('send-daily-digest', { body: { [kind]: true } });
    setBusy(null);
    const d = data as { ok?: boolean; to?: string; skipped?: string; error?: string; recipients?: Recipient[] } | null;
    if (error || d?.error) {
      toast({ title: 'Could not reach the email service', description: d?.error || error?.message, variant: 'destructive' });
      return;
    }
    if (kind === 'preview') { setPreview(d?.recipients || []); return; }
    if (d?.ok) toast({ title: 'Test email sent', description: `Check the inbox of ${d.to}.` });
    else toast({ title: 'Test email not sent', description: d?.skipped || 'Unknown reason', variant: 'destructive' });
  };

  return (
    <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-3">
      <div className="flex items-start gap-3">
        <Mail className="h-5 w-5 mt-0.5 text-primary shrink-0" aria-hidden />
        <div className="space-y-1">
          <h2 className="font-semibold">Email reminders</h2>
          <p className="text-sm text-muted-foreground">
            At 7:30 am on weekdays each approver gets one summary email, only when documents are waiting for them.
            Documents past their target time (set in the SLA targets tab below) are also listed for the next office (HOD stage to the IQAO, IQAO stage to the DP).
            Trainers get an email only when a document of theirs is rejected. Demo accounts are never emailed.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => call('test')} disabled={!!busy}>
          {busy === 'test' && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Send me a test email
        </Button>
        <Button variant="outline" onClick={() => call('preview')} disabled={!!busy}>
          {busy === 'preview' && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Who would get a summary now?
        </Button>
      </div>
      {preview && (
        preview.length === 0
          ? <p className="text-sm text-muted-foreground">Nobody: nothing is waiting, so no emails would go out.</p>
          : (
            <ul className="divide-y rounded-md border text-sm">
              {preview.map((r) => (
                <li key={r.email + r.name} className="p-3 space-y-1">
                  <p className="font-medium">
                    {r.name} <span className="font-normal text-muted-foreground">{r.email || 'no email address'}</span>
                    {r.demo && <span className="ml-2 text-xs rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">demo, not sent</span>}
                  </p>
                  {r.sections.map((s) => (
                    <p key={s.title} className={s.late ? 'text-destructive' : 'text-muted-foreground'}>
                      {s.title}{s.lines.length ? ` (${s.lines.join('; ')})` : ''}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )
      )}
    </section>
  );
}
