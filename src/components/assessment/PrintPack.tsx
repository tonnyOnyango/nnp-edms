import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, PackageCheck, Printer, Tag } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { isWordFile, vaultDownloadUrl } from '@/hooks/useAssessmentTools';
import {
  fetchPaperFile, logPaperDownload, printLabels, useRecordPrinting, type PrintFile, type PrintPaper,
} from '@/hooks/usePrintRoom';
import { getTwoSided, printPdf, setTwoSided, withCopies } from '@/lib/printPdf';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const KIND: Record<string, string> = { CANDIDATE_TOOL: "Candidate's tool", ASSESSOR_GUIDE: "Assessor's guide", CHECKLIST: 'Checklist' };
const LOCATION = 'adams.print.store-location';
/**
 * The Assessment Officer prints each paper in turn: its files (with all their
 * copies in one go), then its envelope label so the label is packed with it,
 * then records it as sealed and stored. The browser prints on this computer's
 * printer; nothing is printed or kept on the server.
 */
export function PrintPack({ papers, onClose }: { papers: PrintPaper[]; onClose: () => void }) {
  const record = useRecordPrinting();
  const [i, setI] = useState(0);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [twoSided, setTwo] = useState(getTwoSided());
  const [location, setLocation] = useState(() => localStorage.getItem(LOCATION) ?? '');
  const [stored, setStored] = useState(0);
  const p = papers[i];
  if (!p) return null;
  const files = p.files ?? [];
  const key = (f: PrintFile) => `${p.id}:${f.storage_path}`;
  const labelKey = `${p.id}:label`;
  const filesDone = files.every((f) => done.has(key(f)));
  const mark = (k: string) => setDone((s) => new Set(s).add(k));

  const printFile = async (f: PrintFile) => {
    setBusy(key(f));
    try {
      if (isWordFile(f.file_name)) {
        window.location.assign(await vaultDownloadUrl(f.storage_path, f.file_name));
        void logPaperDownload(p.id, f.file_name).catch(() => undefined);
      } else {
        const bytes = await withCopies(await fetchPaperFile(f.storage_path), f.copies, twoSided);
        void logPaperDownload(p.id, `${f.file_name} · printed ${f.copies} ${f.copies === 1 ? 'copy' : 'copies'}`).catch(() => undefined);
        await printPdf(bytes);
      }
      mark(key(f));
    } catch (e) { toast({ title: 'Could not print it', description: errText(e), variant: 'destructive' }); }
    finally { setBusy(''); }
  };
  const printLabel = async () => {
    setBusy(labelKey);
    try { await printLabels([p.id], 1); mark(labelKey); }
    catch (e) { toast({ title: 'Could not make the label', description: errText(e), variant: 'destructive' }); }
    finally { setBusy(''); }
  };
  const next = () => { if (i + 1 < papers.length) setI(i + 1); else onClose(); };
  const store = async () => {
    try {
      localStorage.setItem(LOCATION, location);
      const r = await record.mutateAsync({ ids: [p.id], location });
      if (r.skipped.length) toast({ title: 'Not recorded', description: r.skipped.map((x) => `${x.tool}: ${x.reason}`).join('; '), variant: 'destructive' });
      else { toast({ title: `${p.label} ${p.unit_code} in store`, description: 'The trainer is told it is ready to collect on the day.' }); setStored((n) => n + 1); }
      next();
    } catch (e) { toast({ title: 'Not recorded', description: errText(e), variant: 'destructive' }); }
  };

  const Step = ({ k, title, sub, action, highlight }: { k: string; title: string; sub?: React.ReactNode; action: React.ReactNode; highlight?: boolean }) => (
    <li className={cn('flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center', highlight && 'border-primary bg-primary/5')}>
      <span className="flex min-w-0 flex-1 items-start gap-2">
        {done.has(k) ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2" />}
        <span className="min-w-0"><span className="font-medium">{title}</span>{sub && <span className="block text-muted-foreground">{sub}</span>}</span>
      </span>
      <div className="shrink-0">{action}</div>
    </li>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{papers.length > 1 ? `Paper ${i + 1} of ${papers.length}: ` : 'Print '}{p.label} · {p.unit_code}</DialogTitle>
          <DialogDescription>
            Class {p.class_code}{p.section ? ` · ${p.section}` : ''} · {p.candidates} candidates · {p.trainer ?? ''}
            {p.administer_on ? ` · ${new Date(`${p.administer_on}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}${p.slot ? `, ${p.slot}` : ''}` : ''}
          </DialogDescription>
        </DialogHeader>

        {p.special_printing && (
          <p className="flex items-start gap-2 rounded-md border border-amber-400 bg-amber-50 p-2 text-sm dark:bg-amber-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Special printing: {p.printing_notes}
          </p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={twoSided} onCheckedChange={(v) => { setTwo(!!v); setTwoSided(!!v); }} />
          This printer prints on both sides (each copy starts on a new sheet)
        </label>

        <ol className="space-y-2">
          {files.map((f) => {
            const word = isWordFile(f.file_name);
            return (
              <Step key={f.storage_path} k={key(f)} title={`${KIND[f.kind] ?? f.kind}: ${f.copies} ${f.copies === 1 ? 'copy' : 'copies'}`}
                sub={word ? `Word file: open it in Word and print ${f.copies} ${f.copies === 1 ? 'copy' : 'copies'}.`
                  : `${f.pages ?? '?'} ${f.pages === 1 ? 'page' : 'pages'} each · all copies come in one print`}
                action={
                  <Button size="sm" variant={done.has(key(f)) ? 'outline' : 'default'} disabled={!!busy} onClick={() => void printFile(f)}>
                    {busy === key(f) ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : word ? <Download className="mr-1 h-4 w-4" /> : <Printer className="mr-1 h-4 w-4" />}
                    {done.has(key(f)) ? 'Again' : word ? 'Download' : 'Print'}
                  </Button>
                } />
            );
          })}
          <Step k={labelKey} title="Envelope label" highlight={filesDone && !done.has(labelKey)}
            sub={filesDone ? 'Now print its label and put the paper in its envelope.' : 'Printed after the paper, to pack with it.'}
            action={
              <Button size="sm" variant={filesDone && !done.has(labelKey) ? 'default' : 'outline'} disabled={!!busy} onClick={() => void printLabel()}>
                {busy === labelKey ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Tag className="mr-1 h-4 w-4" />}{done.has(labelKey) ? 'Again' : 'Print label'}
              </Button>
            } />
        </ol>

        <div className="space-y-2 rounded-md border p-3">
          <Label htmlFor="pack-store">Sealed and stored at (optional)</Label>
          <Input id="pack-store" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="For example: Strong room, cabinet 2" />
          <div className="flex flex-wrap justify-end gap-2">
            {papers.length > 1 && <Button variant="ghost" onClick={next}>{i + 1 < papers.length ? 'Skip this paper' : 'Finish'}</Button>}
            {papers.length === 1 && <Button variant="ghost" onClick={onClose}>Close</Button>}
            <Button disabled={record.isPending} onClick={() => void store()}>
              {record.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PackageCheck className="mr-1 h-4 w-4" />}Sealed and stored
            </Button>
          </div>
          {!done.has(labelKey) && <p className="text-right text-xs text-muted-foreground">Don't forget the envelope label.</p>}
        </div>
        {papers.length > 1 && <p className="text-sm text-muted-foreground">{stored} of {papers.length} stored so far.</p>}
      </DialogContent>
    </Dialog>
  );
}
