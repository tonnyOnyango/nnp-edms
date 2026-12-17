// Formative assessment rules shared by the screens.
//
// Unit type and level decide which categories a unit is assessed in:
//   Basic and Common units: theory only (Oral at Level 4 and below, Written from Level 5).
//   Core units: the same theory category plus Practical.
// Counted per unit, per class, per term. Theory must reach the minimum
// (default 3); for core units practical must too, and the two counts must be
// equal (3 and 3, 4 and 4, ...).

export type UnitType = 'BASIC' | 'COMMON' | 'CORE';
export type AssessmentCategory = 'ORAL' | 'WRITTEN' | 'PRACTICAL';

export const UNIT_TYPES: { key: UnitType; label: string; code: string }[] = [
  { key: 'BASIC', label: 'Basic', code: 'BC' },
  { key: 'COMMON', label: 'Common', code: 'CC' },
  { key: 'CORE', label: 'Core', code: 'CR' },
];
export const unitTypeLabel = (t: UnitType | string | null | undefined) =>
  UNIT_TYPES.find((u) => u.key === t)?.label ?? '';

export const CATEGORY: Record<AssessmentCategory, { label: string; code: string }> = {
  ORAL: { label: 'Oral', code: 'FO' },
  WRITTEN: { label: 'Written', code: 'FT' },
  PRACTICAL: { label: 'Practical', code: 'FP' },
};

/** Same form as the server's normalize_unit_code(). */
export const normalizeUnitCode = (code: string) => code.replace(/\s+/g, '').toUpperCase();

/**
 * Reads the unit type and level from a CDACC unit code, when it follows the
 * usual pattern sector/curriculum/area/TYPE/number/LEVEL/version,
 * e.g. IT/OS/ICTA/CC/02/5/MA → Common, Level 5. Anything not found is null:
 * the trainer always confirms.
 */
export function parseUnitCode(code: string): { type: UnitType | null; level: number | null } {
  const parts = normalizeUnitCode(code).split('/').filter(Boolean);
  const typeAt = parts.findIndex((p) => p === 'BC' || p === 'CC' || p === 'CR');
  const type = typeAt >= 0 ? (UNIT_TYPES.find((u) => u.code === parts[typeAt])!.key) : null;
  // The level is the single digit after the competency number.
  let level: number | null = null;
  const from = typeAt >= 0 ? typeAt + 2 : 3;
  for (let i = from; i < parts.length; i++) {
    if (/^\d$/.test(parts[i])) { level = Number(parts[i]); break; }
  }
  return { type, level };
}

/** The categories a unit must be assessed in. */
export function categoriesFor(type: UnitType | null | undefined, level: number | null | undefined): AssessmentCategory[] {
  if (!type || !level) return [];
  const theory: AssessmentCategory = level <= 4 ? 'ORAL' : 'WRITTEN';
  return type === 'CORE' ? [theory, 'PRACTICAL'] : [theory];
}

/** e.g. "Core unit, Level 4: Oral (FO) and Practical (FP), at least 3 of each per term and the same number of each". */
export function describeRequirement(type: UnitType | null | undefined, level: number | null | undefined, minimum = 3): string {
  const cats = categoriesFor(type, level);
  if (!cats.length) return '';
  const list = cats.map((c) => `${CATEGORY[c].label} (${CATEGORY[c].code})`).join(' and ');
  return cats.length > 1
    ? `${unitTypeLabel(type)} unit, Level ${level}: ${list}, at least ${minimum} of each per term and the same number of each`
    : `${unitTypeLabel(type)} unit, Level ${level}: ${list} only, at least ${minimum} per term`;
}
