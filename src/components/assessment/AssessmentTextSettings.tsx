// The administrator's say over the words of the assessment process: what
// each approval step is called, and the validation report template the
// committees fill in. Both start from the built-in (CDACC) versions.

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, FileText, Loader2, Lock, Plus, RotateCcw, Save, Stamp, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAssessmentSettings, useUpdateAssessmentSettings } from '@/hooks/useAssessment';
import { DEFAULT_WORDING, STAGES, resolveWording, statusLabel, type Stage, type Wording } from '@/lib/wording';
import {
  DEFAULT_TEMPLATE, itemNumber, resolveTemplate, type ChecklistItem, type Dimension, type DocumentItem, type ValidationTemplate,
} from '@/lib/validation';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STAGE_ROLE: Record<Stage, string> = { HOD: 'Head of department', IQA: 'Internal quality assurance (internal verifier)', DP: 'Deputy Principal (Academics)' };
/** A key for a new item, unique enough to sit beside the built-in ones. */
const newKey = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

function RowTools({ i, n, onMove, onRemove, label }: { i: number; n: number; onMove: (by: -1 | 1) => void; onRemove: () => void; label: string }) {
  return (
    <div className="flex shrink-0 gap-0.5">
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move ${label} up`}><ArrowUp className="h-4 w-4" /></Button>
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={i === n - 1} onClick={() => onMove(1)} aria-label={`Move ${label} down`}><ArrowDown className="h-4 w-4" /></Button>
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={onRemove} aria-label={`Remove ${label}`}><Trash2 className="h-4 w-4" /></Button>
    </div>
  );
}

/** What the HOD, IQAO and DP do to a paper, in the institution's own words. */
export function WordingCard({ canEdit }: { canEdit: boolean }) {
  const { data: s } = useAssessmentSettings();
  const update = useUpdateAssessmentSettings();
  const saved = useMemo(() => resolveWording(s?.wording), [s]);
  const [form, setForm] = useState<Wording>(saved);
  useEffect(() => setForm(saved), [saved]);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const isDefault = JSON.stringify(saved) === JSON.stringify(DEFAULT_WORDING);
  const dpOn = s?.dp_stage_enabled ?? true;

  const set = (st: Stage, k: keyof Wording[Stage], v: string) => setForm({ ...form, [st]: { ...form[st], [k]: v } });
  const save = async (w: Wording | null) => {
    try {
      await update.mutateAsync({ wording: w ?? {} });
      toast({ title: w ? 'Wording saved' : 'Back to the built-in wording' });
    } catch (e) { toast({ title: 'Could not save', description: errText(e), variant: 'destructive' }); }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Stamp className="h-4 w-4 text-primary" />Wording of the approval steps</CardTitle>
        <p className="text-sm text-muted-foreground">
          What each office does to a paper after validation. The built-in words follow the CDACC guide: the HOD recommends, the IQAO verifies, the Deputy Principal approves, and the Assessment Officer prints, stores and issues the papers.
          {!canEdit && <span className="mt-1 flex items-center gap-1"><Lock className="h-3.5 w-3.5" />Only the system administrator can change these.</span>}
        </p>
      </CardHeader>
      <CardContent>
        <fieldset disabled={!canEdit} className="space-y-3">
          {STAGES.map((st) => (
            <div key={st} className={cn('space-y-2 rounded-lg border p-3', st === 'DP' && !dpOn && 'opacity-70')}>
              <p className="text-sm font-medium">{STAGE_ROLE[st]}{st === 'DP' && !dpOn ? ' · step turned off' : ''}</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <div><Label htmlFor={`w-${st}-office`}>Office</Label>
                  <Input id={`w-${st}-office`} className="mt-1" value={form[st].office} placeholder={DEFAULT_WORDING[st].office} onChange={(e) => set(st, 'office', e.target.value)} /></div>
                <div><Label htmlFor={`w-${st}-verb`}>Action (button)</Label>
                  <Input id={`w-${st}-verb`} className="mt-1" value={form[st].verb} placeholder={DEFAULT_WORDING[st].verb} onChange={(e) => set(st, 'verb', e.target.value)} /></div>
                <div><Label htmlFor={`w-${st}-done`}>Done</Label>
                  <Input id={`w-${st}-done`} className="mt-1" value={form[st].done} placeholder={DEFAULT_WORDING[st].done} onChange={(e) => set(st, 'done', e.target.value)} /></div>
              </div>
            </div>
          ))}
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-medium">The office that prints, stores and issues the papers</p>
            <div className="sm:w-1/3"><Label htmlFor="w-AO-office">Office</Label>
              <Input id="w-AO-office" className="mt-1" value={form.AO.office} placeholder={DEFAULT_WORDING.AO.office} onChange={(e) => setForm({ ...form, AO: { office: e.target.value } })} /></div>
          </div>
          <div className="rounded-lg bg-muted/50 p-3 text-sm">
            <p className="font-medium">Trainers will see</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {(['VALIDATED', 'HOD_ENDORSED', ...(dpOn ? ['IQA_ENDORSED'] as const : []), 'ENDORSED'] as const).map((k) => (
                <li key={k}>{statusLabel(k, resolveWording(form), dpOn)}</li>
              ))}
            </ul>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void save(resolveWording(form))} disabled={!dirty || update.isPending}>
                {update.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save wording
              </Button>
              <Button type="button" variant="outline" onClick={() => void save(null)} disabled={isDefault || update.isPending}>
                <RotateCcw className="mr-1 h-4 w-4" />Built-in wording
              </Button>
            </div>
          )}
        </fieldset>
      </CardContent>
    </Card>
  );
}

const SECTION_LABELS: [keyof ValidationTemplate['sections'], string][] = [
  ['details', 'Paper details'], ['panel', 'Validation panel'], ['documents', 'Documents availed'],
  ['quality', 'Quality of the tool'], ['checklist', 'Checklist'], ['comments', 'Comments'],
  ['decision', 'Decision'], ['actions', 'Action plan'], ['followup', 'Follow-up of corrections'],
  ['approvals', 'Approval steps'], ['signoff', 'Sign-off'],
];

/** Checks a template before it is saved: empty rows go, and anything left half-filled is named. */
function cleanTemplate(t: ValidationTemplate): { template?: ValidationTemplate; problem?: string } {
  const documents = t.documents.filter((d) => d.label.trim()).map((d) => ({ ...d, label: d.label.trim() }));
  const parts = t.parts
    .map((p) => ({ title: p.title.trim(), items: p.items.filter((i) => i.text.trim()).map((i) => ({ ...i, text: i.text.trim(), action: i.action.trim() })) }))
    .filter((p) => p.title || p.items.length);
  const dimensions = t.dimensions.filter((d) => d.label.trim()).map((d) => ({ ...d, label: d.label.trim(), met: d.met.trim(), notMet: d.notMet.trim(), action: d.action.trim() }));
  if (!t.title.trim()) return { problem: 'Give the report a title.' };
  if (!parts.some((p) => p.items.length)) return { problem: 'Keep at least one checklist item.' };
  const noAction = parts.flatMap((p) => p.items).find((i) => !i.action);
  if (noAction) return { problem: `Add the suggested action for "${noAction.text}".` };
  const noDimAction = dimensions.find((d) => !d.action);
  if (noDimAction) return { problem: `Add the suggested action for ${noDimAction.label}.` };
  const sections = Object.fromEntries(Object.entries(t.sections).map(([k, v]) => [k, v.trim() || DEFAULT_TEMPLATE.sections[k as keyof ValidationTemplate['sections']]])) as ValidationTemplate['sections'];
  const lines = (l: string[]) => l.map((x) => x.trim()).filter(Boolean);
  return {
    template: {
      title: t.title.trim(), sections, documents, parts, dimensions,
      quick_comments: { pass: lines(t.quick_comments.pass), change: lines(t.quick_comments.change) },
    },
  };
}

function Block({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border">
      <summary className="cursor-pointer list-none p-3 text-sm font-medium marker:hidden">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span>{title}
        {hint && <span className="block pl-3 font-normal text-muted-foreground">{hint}</span>}
      </summary>
      <div className="space-y-3 border-t p-3">{children}</div>
    </details>
  );
}

/** The validation report template: headings, documents, checklist, principles and quick comments. */
export function TemplateCard({ canEdit }: { canEdit: boolean }) {
  const { data: s } = useAssessmentSettings();
  const update = useUpdateAssessmentSettings();
  const saved = useMemo(() => resolveTemplate(s?.validation_template), [s]);
  const [t, setT] = useState<ValidationTemplate>(saved);
  useEffect(() => setT(saved), [saved]);
  const dirty = JSON.stringify(t) !== JSON.stringify(saved);
  const builtIn = !s?.validation_template;

  const save = async (tpl: ValidationTemplate | null) => {
    let value: ValidationTemplate | null = null;
    if (tpl) {
      const c = cleanTemplate(tpl);
      if (!c.template) { toast({ title: 'Not saved', description: c.problem, variant: 'destructive' }); return; }
      value = c.template;
    }
    try {
      await update.mutateAsync({ validation_template: value });
      toast({ title: value ? 'Template saved' : 'Back to the built-in CDACC template', description: 'Papers opened at sittings from now on use it. Reports already made keep their own.' });
    } catch (e) { toast({ title: 'Could not save', description: errText(e), variant: 'destructive' }); }
  };

  const setDoc = (i: number, patch: Partial<DocumentItem>) => setT({ ...t, documents: t.documents.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  const setPart = (pi: number, patch: Partial<ValidationTemplate['parts'][number]>) => setT({ ...t, parts: t.parts.map((p, j) => (j === pi ? { ...p, ...patch } : p)) });
  const setItem = (pi: number, ii: number, patch: Partial<ChecklistItem>) =>
    setPart(pi, { items: t.parts[pi].items.map((x, j) => (j === ii ? { ...x, ...patch } : x)) });
  const setDim = (i: number, patch: Partial<Dimension>) => setT({ ...t, dimensions: t.dimensions.map((d, j) => (j === i ? { ...d, ...patch } : d)) });

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4 text-primary" />Validation report template</CardTitle>
        <p className="text-sm text-muted-foreground">
          {builtIn ? 'The built-in template, after the CDACC assessment tool validation report.' : 'Changed from the built-in CDACC template.'}
          {' '}What validation committees fill in at a sitting and what the report shows. A change applies to papers opened from then on; reports already made keep the template they were filled in with.
          {!canEdit && <span className="mt-1 flex items-center gap-1"><Lock className="h-3.5 w-3.5" />Only the system administrator can change it.</span>}
        </p>
      </CardHeader>
      <CardContent>
        <fieldset disabled={!canEdit} className="space-y-3">
          <Block title="Title and headings" hint={t.title}>
            <div><Label htmlFor="tpl-title">Report title</Label><Input id="tpl-title" className="mt-1" value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} /></div>
            <div className="grid gap-2 sm:grid-cols-2">
              {SECTION_LABELS.map(([k, label]) => (
                <div key={k}><Label htmlFor={`tpl-s-${k}`}>{label}</Label>
                  <Input id={`tpl-s-${k}`} className="mt-1" value={t.sections[k]} placeholder={DEFAULT_TEMPLATE.sections[k]} onChange={(e) => setT({ ...t, sections: { ...t.sections, [k]: e.target.value } })} /></div>
              ))}
            </div>
          </Block>

          <Block title={`Documents availed (${t.documents.length})`} hint="All start as availed; the committee marks what is missing.">
            {t.documents.map((d, i) => (
              <div key={d.key} className="flex flex-col gap-2 rounded-md border p-2 sm:flex-row sm:items-center">
                <Input value={d.label} aria-label="Document" onChange={(e) => setDoc(i, { label: e.target.value })} className="sm:flex-1" />
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-sm"><Switch checked={!!d.auto} onCheckedChange={(v) => setDoc(i, { auto: v })} />In the system</label>
                  <RowTools i={i} n={t.documents.length} label={d.label || 'document'} onMove={(by) => setT({ ...t, documents: move(t.documents, i, by) })} onRemove={() => setT({ ...t, documents: t.documents.filter((_, j) => j !== i) })} />
                </div>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setT({ ...t, documents: [...t.documents, { key: newKey('doc'), label: '' }] })}><Plus className="mr-1 h-4 w-4" />Add document</Button>
          </Block>

          <Block title={`Checklist (${t.parts.length} part${t.parts.length === 1 ? '' : 's'}, ${t.parts.reduce((n, p) => n + p.items.length, 0)} items)`}
            hint="Each item is answered Yes or No. A No suggests its action; a No on a minor item alone suggests a minor change.">
            {t.parts.map((p, pi) => (
              <div key={pi} className="space-y-2 rounded-md border p-2">
                <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                  <Input value={p.title} aria-label="Part title" placeholder="Part title" onChange={(e) => setPart(pi, { title: e.target.value })} className="w-full font-medium sm:w-auto sm:flex-1" />
                  <RowTools i={pi} n={t.parts.length} label={p.title || 'part'} onMove={(by) => setT({ ...t, parts: move(t.parts, pi, by) })} onRemove={() => setT({ ...t, parts: t.parts.filter((_, j) => j !== pi) })} />
                </div>
                {p.items.map((it, ii) => (
                  <div key={it.key} className="space-y-1.5 rounded-md bg-muted/40 p-2">
                    <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                      <span className="w-8 shrink-0 text-sm text-muted-foreground">{itemNumber(pi, ii)}</span>
                      <Input className="min-w-0 flex-1 basis-[calc(100%-2.5rem)] sm:basis-auto" value={it.text} aria-label="Checklist item" placeholder="What the committee checks" onChange={(e) => setItem(pi, ii, { text: e.target.value })} />
                      <RowTools i={ii} n={p.items.length} label={it.text || 'item'} onMove={(by) => setPart(pi, { items: move(p.items, ii, by) })} onRemove={() => setPart(pi, { items: p.items.filter((_, j) => j !== ii) })} />
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:pl-10">
                      <Input value={it.action} aria-label="Suggested action when No" placeholder="Suggested action when the answer is No" onChange={(e) => setItem(pi, ii, { action: e.target.value })} className="sm:flex-1" />
                      <label className="flex shrink-0 items-center gap-2 text-sm"><Switch checked={it.minor} onCheckedChange={(v) => setItem(pi, ii, { minor: v })} />Minor</label>
                    </div>
                  </div>
                ))}
                <Button type="button" size="sm" variant="outline" onClick={() => setPart(pi, { items: [...p.items, { key: newKey('item'), text: '', action: '', minor: false }] })}><Plus className="mr-1 h-4 w-4" />Add item</Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setT({ ...t, parts: [...t.parts, { title: `Part ${String.fromCharCode(65 + t.parts.length)}: `, items: [] }] })}><Plus className="mr-1 h-4 w-4" />Add part</Button>
          </Block>

          <Block title={`Quality of the tool (${t.dimensions.length} principles)`} hint="Each is marked Met or Not met, with a line for each.">
            {t.dimensions.map((d, i) => (
              <div key={d.key} className="space-y-1.5 rounded-md border p-2">
                <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                  <Input value={d.label} aria-label="Principle" placeholder="Principle" className="w-full font-medium sm:w-auto sm:flex-1" onChange={(e) => setDim(i, { label: e.target.value })} />
                  <RowTools i={i} n={t.dimensions.length} label={d.label || 'principle'} onMove={(by) => setT({ ...t, dimensions: move(t.dimensions, i, by) })} onRemove={() => setT({ ...t, dimensions: t.dimensions.filter((_, j) => j !== i) })} />
                </div>
                <Input value={d.met} aria-label="When met" placeholder="When met" onChange={(e) => setDim(i, { met: e.target.value })} />
                <Input value={d.notMet} aria-label="When not met" placeholder="When not met" onChange={(e) => setDim(i, { notMet: e.target.value })} />
                <Input value={d.action} aria-label="Suggested action when not met" placeholder="Suggested action when not met" onChange={(e) => setDim(i, { action: e.target.value })} />
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setT({ ...t, dimensions: [...t.dimensions, { key: newKey('dim'), label: '', met: '', notMet: '', action: '' }] })}><Plus className="mr-1 h-4 w-4" />Add principle</Button>
          </Block>

          <Block title="Quick comments" hint="Tapped by the recorder instead of typing. One per line.">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="qc-pass">When the paper passes</Label>
                <Textarea id="qc-pass" className="mt-1" rows={5} value={t.quick_comments.pass.join('\n')} onChange={(e) => setT({ ...t, quick_comments: { ...t.quick_comments, pass: e.target.value.split('\n') } })} /></div>
              <div><Label htmlFor="qc-change">When it needs changes</Label>
                <Textarea id="qc-change" className="mt-1" rows={5} value={t.quick_comments.change.join('\n')} onChange={(e) => setT({ ...t, quick_comments: { ...t.quick_comments, change: e.target.value.split('\n') } })} /></div>
            </div>
          </Block>

          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void save(t)} disabled={!dirty || update.isPending}>
                {update.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save template
              </Button>
              {dirty && <Button type="button" variant="ghost" onClick={() => setT(saved)}>Undo changes</Button>}
              <Button type="button" variant="outline" onClick={() => void save(null)} disabled={builtIn || update.isPending}>
                <RotateCcw className="mr-1 h-4 w-4" />Built-in CDACC template
              </Button>
            </div>
          )}
        </fieldset>
      </CardContent>
    </Card>
  );
}
