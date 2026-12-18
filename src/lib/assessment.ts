// Formative assessment rules shared by the screens.
//
// Unit type and level decide which categories a unit is assessed in:
//   Level 5 and above: Written (FT) for every unit; core units also Practical
//     (FP), and the two counts must be equal (3 and 3, 4 and 4, ...).
//   Level 4 and below: Basic and Common units Oral (FO); core units one
//     combined Oral and practical paper (FOP), as in summative assessment.
// Counted per unit, per class, per term; each category must reach the
// minimum (default 3).

export type UnitType = 'BASIC' | 'COMMON' | 'CORE';
export type AssessmentCategory = 'ORAL' | 'WRITTEN' | 'PRACTICAL' | 'ORAL_PRACTICAL';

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
  ORAL_PRACTICAL: { label: 'Oral and practical', code: 'FOP' },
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
  if (level <= 4) return type === 'CORE' ? ['ORAL_PRACTICAL'] : ['ORAL'];
  return type === 'CORE' ? ['WRITTEN', 'PRACTICAL'] : ['WRITTEN'];
}

/** e.g. "Core unit, Level 4: Oral (FO) and Practical (FP), at least 3 of each per term and the same number of each". */
export function describeRequirement(type: UnitType | null | undefined, level: number | null | undefined, minimum = 3): string {
  const cats = categoriesFor(type, level);
  if (!cats.length) return '';
  const list = cats.map((c) => `${CATEGORY[c].label} (${CATEGORY[c].code})`).join(' and ');
  if (cats.length > 1) return `${unitTypeLabel(type)} unit, Level ${level}: ${list}, at least ${minimum} of each per term and the same number of each`;
  if (cats[0] === 'ORAL_PRACTICAL') return `${unitTypeLabel(type)} unit, Level ${level}: ${list}, one combined paper each time, at least ${minimum} per term`;
  return `${unitTypeLabel(type)} unit, Level ${level}: ${list} only, at least ${minimum} per term`;
}

// --- Step 2: assessment tools submitted by trainers ---------------------------

export type PaperKind = 'CANDIDATE_TOOL' | 'ASSESSOR_GUIDE' | 'CHECKLIST';
export type ToolStatus = 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'VALIDATED' | 'HOD_ENDORSED' | 'IQA_ENDORSED' | 'ENDORSED';

export const PAPERS: Record<PaperKind, { label: string; hint: string }> = {
  CANDIDATE_TOOL: { label: "Candidate's tool", hint: 'The question paper, one per candidate' },
  ASSESSOR_GUIDE: { label: "Assessor's guide", hint: 'The marking guide, for the assessor' },
  CHECKLIST: { label: 'Observation checklist', hint: 'Filled in for each candidate' },
};

/**
 * The papers each category takes, all required, with what they hold for that
 * category. Same rule as submit_assessment_tool().
 */
export function papersFor(category: AssessmentCategory): { kind: PaperKind; label: string; hint: string }[] {
  const tool = PAPERS.CANDIDATE_TOOL;
  const list = PAPERS.CHECKLIST;
  switch (category) {
    case 'WRITTEN':
      return [
        { kind: 'CANDIDATE_TOOL', label: tool.label, hint: tool.hint },
        { kind: 'ASSESSOR_GUIDE', label: PAPERS.ASSESSOR_GUIDE.label, hint: 'The marking scheme, for the assessor' },
      ];
    case 'PRACTICAL':
      return [
        { kind: 'CANDIDATE_TOOL', label: tool.label, hint: 'The practical task, with the cutting list or materials list attached' },
        { kind: 'CHECKLIST', label: list.label, hint: 'For marking the practical, one per candidate' },
      ];
    case 'ORAL':
      return [
        { kind: 'CANDIDATE_TOOL', label: tool.label, hint: 'The oral questions' },
        { kind: 'CHECKLIST', label: 'Oral checklist', hint: 'For recording each candidate\'s answers' },
      ];
    case 'ORAL_PRACTICAL':
      return [
        { kind: 'CANDIDATE_TOOL', label: tool.label, hint: 'One paper: Section A oral questions, then the practical task' },
        { kind: 'CHECKLIST', label: list.label, hint: 'With an oral section and a practical section, one per candidate' },
      ];
  }
}

/** Suggested copies: one candidate's tool each plus spares, one guide, one checklist per candidate. */
export function defaultCopies(kind: PaperKind, candidates: number, spare = 1): number {
  const n = Math.max(0, Math.floor(candidates || 0));
  if (kind === 'CANDIDATE_TOOL') return n ? n + spare : 0;
  if (kind === 'CHECKLIST') return n;
  return 1;
}

export const TOOL_STATUS: Record<ToolStatus, { label: string; tone: 'muted' | 'info' | 'warn' | 'ok' }> = {
  DRAFT: { label: 'Draft, not submitted', tone: 'muted' },
  SUBMITTED: { label: 'Waiting for the validation committee', tone: 'info' },
  RETURNED: { label: 'Returned for changes', tone: 'warn' },
  // The last four use the administrator's wording: see statusLabel in lib/wording.
  VALIDATED: { label: 'Validated, with the HOD', tone: 'ok' },
  HOD_ENDORSED: { label: 'Recommended by the HOD, with the IQAO', tone: 'ok' },
  IQA_ENDORSED: { label: 'Verified by the IQAO, with the Deputy Principal', tone: 'ok' },
  ENDORSED: { label: 'Approved, with the Assessment Officer', tone: 'ok' },
};
export const END_OF_SESSION_LABEL = 'End of Training Session paper';

/** Count of tools per category, and what is still short of the rule. */
export function toolProgress(
  type: UnitType | null | undefined, level: number | null | undefined,
  tools: { category: AssessmentCategory }[], minimum = 3,
) {
  const cats = categoriesFor(type, level);
  const counts = Object.fromEntries(cats.map((c) => [c, tools.filter((t) => t.category === c).length])) as Record<AssessmentCategory, number>;
  const short = cats.filter((c) => counts[c] < minimum);
  const unequal = cats.length > 1 && counts[cats[0]] !== counts[cats[1]];
  return { cats, counts, short, unequal, done: cats.length > 0 && !short.length && !unequal };
}
