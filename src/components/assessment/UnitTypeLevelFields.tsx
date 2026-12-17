import { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useAssessmentSettings, useConfirmUnitDetails, useUnitDetails, type UnitDetails } from '@/hooks/useAssessment';
import { UNIT_TYPES, describeRequirement, normalizeUnitCode, parseUnitCode, unitTypeLabel, type UnitType } from '@/lib/assessment';

export interface UnitTypeLevelValue {
  type: UnitType | null;
  level: number | null;
  confirmed: boolean;
  /** True when this value must be sent to the server (new, or an HOD/admin correction). */
  needsSave: boolean;
}
export const EMPTY_UNIT_VALUE: UnitTypeLevelValue = { type: null, level: null, confirmed: false, needsSave: false };

/** True when the person may correct a unit already set for the institution. */
export function useCanCorrectUnits() {
  const { currentUser } = useAuth();
  return !!currentUser?.roles.some((r) => r === 'HOD' || r === 'SUPER_ADMIN');
}

/**
 * Unit type and level for a unit code. Shows the stored values when the unit
 * is already set for the institution; otherwise pre-fills them from the code
 * and asks the trainer to confirm.
 */
export function UnitTypeLevelFields({ unitCode, stored, value, onChange }: {
  unitCode: string;
  stored?: UnitDetails | null;
  value: UnitTypeLevelValue;
  onChange: (v: UnitTypeLevelValue) => void;
}) {
  const { data: settings } = useAssessmentSettings();
  const canCorrect = useCanCorrectUnits();
  const [correcting, setCorrecting] = useState(false);
  const touched = useRef(false);
  const detected = parseUnitCode(unitCode);
  const levels = settings?.levels?.length ? settings.levels : [4, 5, 6];
  const minimum = settings?.minimum_per_category ?? 3;

  // Pre-fill from the code until the trainer changes a field themselves.
  useEffect(() => {
    if (stored && !correcting) {
      onChange({ type: stored.unit_type, level: stored.level, confirmed: true, needsSave: false });
      return;
    }
    if (touched.current) return;
    const level = detected.level && levels.includes(detected.level) ? detected.level : null;
    onChange({ type: detected.type, level, confirmed: false, needsSave: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitCode, stored?.unit_type, stored?.level, correcting, levels.join(',')]);

  if (stored && !correcting) {
    return (
      <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
        <p><span className="font-medium">{unitTypeLabel(stored.unit_type)} unit, Level {stored.level}</span>
          <span className="text-muted-foreground"> · set for every trainer of this unit</span></p>
        <p className="text-muted-foreground">{describeRequirement(stored.unit_type, stored.level, minimum)}.</p>
        {canCorrect
          ? <Button type="button" variant="link" className="h-auto p-0" onClick={() => setCorrecting(true)}>Correct it</Button>
          : <p className="text-xs text-muted-foreground">If this is wrong, ask your HOD to correct it.</p>}
      </div>
    );
  }

  const set = (patch: Partial<UnitTypeLevelValue>) => { touched.current = true; onChange({ ...value, ...patch, confirmed: false, needsSave: true }); };
  const fromCode = (field: 'type' | 'level') => (field === 'type' ? detected.type && value.type === detected.type : detected.level && value.level === detected.level);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label className="text-sm font-medium">Unit type</Label>
          <Select value={value.type ?? ''} onValueChange={(v) => set({ type: v as UnitType })}>
            <SelectTrigger className="mt-1.5"><SelectValue placeholder="Basic, Common or Core" /></SelectTrigger>
            <SelectContent>
              {UNIT_TYPES.map((t) => <SelectItem key={t.key} value={t.key}>{t.label} ({t.code})</SelectItem>)}
            </SelectContent>
          </Select>
          {fromCode('type') && <p className="text-xs text-primary mt-1 flex items-center gap-1"><Sparkles className="w-3 h-3" />Detected from the unit code</p>}
        </div>
        <div>
          <Label className="text-sm font-medium">Level</Label>
          <Select value={value.level ? String(value.level) : ''} onValueChange={(v) => set({ level: Number(v) })}>
            <SelectTrigger className="mt-1.5"><SelectValue placeholder="Choose the level" /></SelectTrigger>
            <SelectContent>
              {levels.map((l) => <SelectItem key={l} value={String(l)}>Level {l}</SelectItem>)}
            </SelectContent>
          </Select>
          {fromCode('level') && <p className="text-xs text-primary mt-1 flex items-center gap-1"><Sparkles className="w-3 h-3" />Detected from the unit code</p>}
        </div>
      </div>
      {value.type && value.level && (
        <label className="flex items-start gap-2 rounded-md border p-3 text-sm cursor-pointer">
          <Checkbox className="mt-0.5" checked={value.confirmed} onCheckedChange={(c) => onChange({ ...value, confirmed: c === true })} />
          <span>
            I confirm this is a <strong>{unitTypeLabel(value.type)} unit at Level {value.level}</strong>.
            <span className="block text-muted-foreground">{describeRequirement(value.type, value.level, minimum)}. This is saved for every trainer of this unit.</span>
          </span>
        </label>
      )}
      {correcting && (
        <Button type="button" variant="link" className="h-auto p-0" onClick={() => { touched.current = false; setCorrecting(false); }}>Keep the current setting</Button>
      )}
    </div>
  );
}

/** Saves a confirmed value. Returns false (after a message) when it could not. */
export async function saveUnitTypeLevel(
  confirm: ReturnType<typeof useConfirmUnitDetails>, unitCode: string, unitName: string | null, v: UnitTypeLevelValue,
): Promise<boolean> {
  if (!v.needsSave) return true;
  if (!v.type || !v.level || !v.confirmed) return false;
  try {
    await confirm.mutateAsync({ unitCode, unitName, unitType: v.type, level: v.level });
    return true;
  } catch (e) {
    toast({ title: 'Unit type and level not saved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    return false;
  }
}

/** Small chip for a unit card: the stored type and level, or a button to set them. */
export function UnitTypeLevelChip({ unitCode, unitName }: { unitCode: string; unitName?: string | null }) {
  const { data: details, isLoading } = useUnitDetails([unitCode]);
  const stored = details?.[normalizeUnitCode(unitCode)] ?? null;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<UnitTypeLevelValue>(EMPTY_UNIT_VALUE);
  const confirm = useConfirmUnitDetails();

  if (isLoading) return null;
  const save = async () => {
    if (await saveUnitTypeLevel(confirm, unitCode, unitName ?? null, value)) {
      toast({ title: 'Saved', description: `${unitCode}: ${unitTypeLabel(value.type)} unit, Level ${value.level}.` });
      setOpen(false);
    }
  };
  return (
    <>
      {stored ? (
        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
          className="text-xs rounded-full border px-2 py-0.5 text-muted-foreground hover:bg-muted">
          {unitTypeLabel(stored.unit_type)} · Level {stored.level}
        </button>
      ) : (
        <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
          className="text-xs rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20">
          Set unit type & level
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Unit type and level</DialogTitle>
            <DialogDescription>{unitCode}{unitName ? ` · ${unitName}` : ''}. Used for formative assessments.</DialogDescription>
          </DialogHeader>
          <UnitTypeLevelFields unitCode={unitCode} stored={stored} value={value} onChange={setValue} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Close</Button>
            {value.needsSave && (
              <Button onClick={save} disabled={!value.confirmed || confirm.isPending}>
                {confirm.isPending && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Save
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
