import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { normalizeUnitCode, type ToolStatus, type UnitType } from '@/lib/assessment';
import { resolveTemplate, type ValidationTemplate } from '@/lib/validation';
import { resolveWording, statusLabel, type StoredWording } from '@/lib/wording';

// The assessment tables are newer than the generated types, hence the casts.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface AssessmentSettings {
  dp_stage_enabled: boolean;
  spare_copies: number;
  minimum_per_category: number;
  minimum_committee_size: number;
  levels: number[];
  checklist: string[];
  /** Words for each approval step; empty means the built-in ones. */
  wording: StoredWording;
  /** Unit documents a trainer uploads before adding formative assessments for the unit. */
  required_unit_docs: string[];
  /** The validation report template; null means the built-in CDACC one. */
  validation_template: ValidationTemplate | null;
  /** The day's slots for formative papers, in order. */
  slots: DaySlot[];
  updated_at: string;
}
export interface DaySlot { name: string; starts: string }
export const DEFAULT_SLOTS: DaySlot[] = [
  { name: 'Morning', starts: '08:00' }, { name: 'Mid-morning', starts: '11:00' }, { name: 'Afternoon', starts: '14:00' },
];
/** "Morning (8:00)"; "Slot 4" for a slot removed later. */
export const slotLabel = (slots: DaySlot[], n: number | null | undefined, withTime = true) => {
  if (!n) return '';
  const s = slots[n - 1];
  return s ? `${s.name}${withTime && s.starts ? ` (${s.starts.replace(/^0(\d)/, '$1')})` : ''}` : `Slot ${n}`;
};
export const DEFAULT_SETTINGS: AssessmentSettings = {
  dp_stage_enabled: true, spare_copies: 1,
  minimum_per_category: 3, minimum_committee_size: 3, levels: [4, 5, 6], checklist: [],
  wording: {}, validation_template: null, required_unit_docs: ['Learning Plan', 'Course Outline'], slots: DEFAULT_SLOTS, updated_at: '',
};

export interface UnitDetails {
  unit_code: string;
  unit_name: string | null;
  unit_type: UnitType;
  level: number;
  confirmed_at: string;
}

export interface AssessmentPeriod {
  id: string;
  kind: 'FORMATIVE' | 'SUMMATIVE';
  session_year: number;
  session_term: string;
  title: string;
  opens_at: string;
  closes_at: string | null;
  status: 'OPEN' | 'CLOSED';
  notes: string | null;
  created_at: string;
  /** Department timetables, one per round: not collected, optional (no reminders), or expected (HODs reminded, missing ones flagged). */
  timetable_mode: TimetableMode;
  /** End of Training Session papers allowed this term, with an optional window. */
  eots_enabled: boolean;
  eots_from: string | null;
  eots_to: string | null;
  /** Who opened the period, and who last opened or closed End of Training Session papers (set by the server). */
  created_by_name?: string | null;
  eots_changed_by_name?: string | null;
  eots_changed_at?: string | null;
}
export type TimetableMode = 'OFF' | 'OPTIONAL' | 'MANDATORY';

export function useAssessmentSettings() {
  return useQuery({
    queryKey: ['assessment-settings'],
    queryFn: async (): Promise<AssessmentSettings> => {
      const { data, error } = await db.from('assessment_settings').select('*').eq('id', 1).maybeSingle();
      if (error) throw error;
      return { ...DEFAULT_SETTINGS, ...(data || {}) };
    },
    staleTime: 60_000,
  });
}

/** The words for each approval step, as the administrator set them. */
export function useWording() {
  const { data } = useAssessmentSettings();
  const wording = resolveWording(data?.wording);
  const dpOn = data?.dp_stage_enabled ?? true;
  return { wording, dpOn, statusLabel: (s: ToolStatus) => statusLabel(s, wording, dpOn) };
}

/** The current validation report template (new reviews use it). */
export function useValidationTemplate() {
  const { data } = useAssessmentSettings();
  return resolveTemplate(data?.validation_template);
}

export function useUpdateAssessmentSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<AssessmentSettings>) => {
      const { data, error } = await db.from('assessment_settings').update(patch).eq('id', 1).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Only the system administrator can change these settings.');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assessment-settings'] }),
  });
}

/** Stored type and level for these unit codes, keyed by normalised code. */
export function useUnitDetails(codes: string[]) {
  const keys = Array.from(new Set(codes.map(normalizeUnitCode).filter(Boolean))).sort();
  return useQuery({
    queryKey: ['unit-details', keys],
    enabled: keys.length > 0,
    queryFn: async (): Promise<Record<string, UnitDetails>> => {
      const { data, error } = await db.from('unit_details').select('unit_code, unit_name, unit_type, level, confirmed_at').in('unit_code', keys);
      if (error) throw error;
      return Object.fromEntries(((data || []) as UnitDetails[]).map((r) => [r.unit_code, r]));
    },
  });
}

export function useConfirmUnitDetails() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { unitCode: string; unitName?: string | null; unitType: UnitType; level: number }) => {
      const { data, error } = await db.rpc('confirm_unit_details', {
        p_unit_code: v.unitCode, p_unit_name: v.unitName ?? null, p_unit_type: v.unitType, p_level: v.level,
      });
      if (error) throw error;
      return data as UnitDetails;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['unit-details'] }),
  });
}

export function useAssessmentPeriods() {
  return useQuery({
    queryKey: ['assessment-periods'],
    queryFn: async (): Promise<AssessmentPeriod[]> => {
      const { data, error } = await db.from('assessment_periods').select('*')
        .order('session_year', { ascending: false }).order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
  });
}

export function useSavePeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: Partial<AssessmentPeriod> & { id?: string }) => {
      const { id, ...row } = p;
      const q = id ? db.from('assessment_periods').update(row).eq('id', id) : db.from('assessment_periods').insert(row);
      const { data, error } = await q.select('id');
      if (error) {
        if (String(error.message).includes('assessment_periods_one_per_term')) throw new Error('A period for that term already exists. Reopen it instead.');
        throw error;
      }
      if (!data?.length) throw new Error('Only the system administrator or the Assessment Officer can manage assessment periods.');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assessment-periods'] }),
  });
}
