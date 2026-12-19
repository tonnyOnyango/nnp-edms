// "Formative assessments" on the home page: what needs the person's attention
// in the formative workflow (papers to correct, endorse, print or issue;
// committee sittings; papers ready for collection), each with a link.

import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ClipboardCheck, FileDown, Info, Loader2, PackageCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { downloadStored } from '@/hooks/useFormativeSchedule';
import { Card, CardContent } from '@/components/ui/card';
import { useFormativeAttention, type FormativeAttentionItem } from '@/hooks/useFormativeAttention';

const TONE = {
  action: { card: 'border-amber-500/50 bg-amber-500/5', line: 'divide-amber-500/20', icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />, link: 'Open' },
  done: { card: 'border-emerald-500/50 bg-emerald-500/5', line: 'divide-emerald-500/20', icon: <PackageCheck className="w-4 h-4 text-emerald-600 shrink-0" />, link: 'View' },
  info: { card: '', line: 'divide-border', icon: <Info className="w-4 h-4 text-muted-foreground shrink-0" />, link: 'View' },
} as const;

function Item({ it }: { it: FormativeAttentionItem }) {
  const t = TONE[it.tone] || TONE.info;
  const extra = it.count - it.rows.length;
  return (
    <Card className={t.card}>
      <CardContent className="p-3 sm:p-4 space-y-2">
        <div className="flex items-start gap-2">
          <span className="mt-0.5">{t.icon}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{it.title}</p>
            {it.detail && <p className="text-xs text-muted-foreground">{it.detail}</p>}
          </div>
          {it.to && <Link to={it.to} className="text-xs font-medium underline shrink-0">{t.link}</Link>}
        </div>
        {!!it.files?.length && (
          <div className="flex flex-wrap gap-2 pl-6">
            {it.files.map((f) => (
              <Button key={f.path} size="sm" variant="outline"
                onClick={() => downloadStored(f.path, f.name).catch((e) => toast({ title: 'Could not open it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }))}>
                <FileDown className="mr-1 h-4 w-4" />{f.label}
              </Button>
            ))}
          </div>
        )}
        {it.rows.length > 0 && (
          <ul className={`divide-y ${t.line} pl-6`}>
            {it.rows.slice(0, 5).map((r, i) => (
              <li key={i} className="py-1.5 min-w-0">
                <p className="text-sm truncate">{r.label}</p>
                {r.sub && <p className="text-xs text-muted-foreground truncate">{r.sub}</p>}
              </li>
            ))}
          </ul>
        )}
        {it.to && it.rows.length > 0 && extra > 0 && it.rows.length >= 5 && (
          <Link to={it.to} className="block pl-6 text-xs underline">and {extra} more</Link>
        )}
      </CardContent>
    </Card>
  );
}

/** emptyNote: what to say when nothing is waiting (left out: the section hides). */
export function FormativeAttention({ emptyNote }: { emptyNote?: string }) {
  const { data, isLoading, isError } = useFormativeAttention();
  if (isError) return null;
  const items = data || [];
  if (!isLoading && items.length === 0 && !emptyNote) return null;
  // Things to do first, then ready-for-collection, then for information.
  const order = { action: 0, done: 1, info: 2 } as const;
  const sorted = [...items].sort((a, b) => (order[a.tone] ?? 3) - (order[b.tone] ?? 3));
  return (
    <section className="space-y-3" aria-labelledby="formative-attention">
      <h2 id="formative-attention" className="flex items-center gap-2 text-sm font-semibold">
        <ClipboardCheck className="w-4 h-4 text-primary" /> Formative assessments
      </h2>
      {isLoading ? (
        <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
      ) : sorted.length === 0 ? (
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="text-sm">{emptyNote}</p>
          </CardContent>
        </Card>
      ) : (
        sorted.map((it) => <Item key={it.key} it={it} />)
      )}
    </section>
  );
}
