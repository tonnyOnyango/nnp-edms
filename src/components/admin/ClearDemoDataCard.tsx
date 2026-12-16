import { useState } from 'react';
import { FlaskConical, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type ClearResult = { documents: number; units: number; assignments: number; packs: number };

/** System admin: empty the Demo department's documents and units. Real data is never touched. */
export function ClearDemoDataCard() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const clear = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc('clear_demo_data' as never);
    setBusy(false);
    setOpen(false);
    if (error) {
      toast({ title: 'Could not clear demo data', description: error.message, variant: 'destructive' });
      return;
    }
    const r = data as unknown as ClearResult;
    toast({
      title: 'Demo data cleared',
      description: `${r.documents} documents, ${r.units} units and ${r.packs} verification packs removed. Demo accounts and courses are kept.`,
    });
  };

  return (
    <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-3">
      <div className="flex items-start gap-3">
        <FlaskConical className="h-5 w-5 mt-0.5 text-amber-600 shrink-0" aria-hidden />
        <div className="space-y-1">
          <h2 className="font-semibold">Demo accounts</h2>
          <p className="text-sm text-muted-foreground">
            To make a demo account, set a user's department to <strong>Demo</strong> above and give them a role.
            Demo accounts see only demo data, real users never see it, and demo uploads go to the separate demo Shared Drive.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={() => setOpen(true)} disabled={busy}>
          {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Clear demo data
        </Button>
        <span className="text-sm text-muted-foreground">Removes demo documents, units and packs. Real data is not touched.</span>
      </div>

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all demo data?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes every document, unit and verification pack in the Demo department, with their history.
              Demo accounts and demo courses stay. Files already in the demo Shared Drive stay there; empty it in Google Drive if you want them gone.
              Real departments are not affected. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); clear(); }} disabled={busy}>
              {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Clear demo data
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
