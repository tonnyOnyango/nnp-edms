// COPY of src/lib/validation.ts for the server functions (they can't import from src/).
// Change both together: the validation report must use the same wording as the app.

// What a validation committee checks on each paper, following the CDACC
// validation report: documents availed (A3), the checklist (Parts A and B),
// the quality dimensions (A4), comments (B), the decision (C) and the action
// plan (D). Each "No" carries a suggested action, so the Chair or Secretary
// mostly picks rather than types.

export type Decision = 'NO_CHANGE' | 'MINOR' | 'SIGNIFICANT';

export const DECISIONS: { key: Decision; label: string; hint: string }[] = [
  { key: 'NO_CHANGE', label: 'No change', hint: 'Passes validation and goes to the HOD for endorsement.' },
  { key: 'MINOR', label: 'Minor change', hint: 'The trainer corrects it; the Chair or Secretary checks the corrections. No new sitting.' },
  { key: 'SIGNIFICANT', label: 'Significant change', hint: 'The trainer reworks it; the committee validates it again at a sitting.' },
];
export const decisionLabel = (d: Decision | string | null | undefined) =>
  DECISIONS.find((x) => x.key === d)?.label ?? 'Not decided';

export interface DocumentItem { key: string; label: string; auto?: boolean }
/** A3: documents availed. The tools and this checklist are in the system already. */
export const DOCUMENTS: DocumentItem[] = [
  { key: 'tools', label: "Assessment tools (candidate's tool with the assessor's guide or checklist)", auto: true },
  { key: 'standard', label: 'Occupational standard or curriculum for the unit' },
  { key: 'weighting', label: 'Performance criteria weighting' },
  { key: 'requirements', label: 'Assessment requirements and critical aspects of competency' },
  { key: 'checklist', label: 'Validation checklist', auto: true },
];

export interface ChecklistItem {
  key: string;
  part: 'A' | 'B';
  text: string;
  /** Suggested action when the answer is No. */
  action: string;
  /** A "No" here alone is a minor change (presentation, not substance). */
  minor: boolean;
}

export const CHECKLIST: ChecklistItem[] = [
  { key: '1.1', part: 'A', text: 'Instructions to candidates and assessors are clear', minor: true,
    action: 'Rewrite the instructions to candidates and assessors so they are clear and complete.' },
  { key: '1.2', part: 'A', text: 'Tasks follow a logical sequence', minor: true,
    action: 'Rearrange the tasks in a logical order.' },
  { key: '1.3', part: 'A', text: 'Time allowed is adequate for the tasks', minor: false,
    action: 'Adjust the time allowed, or the tasks, so they fit together.' },
  { key: '1.4', part: 'A', text: 'Free of anomalies and errors (spelling, numbering, diagrams, marks)', minor: true,
    action: 'Correct the errors marked on the paper (spelling, numbering, diagrams, totals).' },
  { key: '1.5', part: 'A', text: 'Marks match the weighting of the performance criteria', minor: false,
    action: 'Redistribute the marks to match the performance criteria weighting.' },
  { key: '1.6', part: 'A', text: 'Tasks match the qualification level', minor: false,
    action: 'Revise the tasks to the level of the qualification.' },
  { key: '2.1', part: 'B', text: 'Tasks reflect practical, workplace application', minor: false,
    action: 'Base the tasks on realistic workplace situations.' },
  { key: '2.2', part: 'B', text: 'Evidence is gathered by more than one method where the unit needs it', minor: false,
    action: 'Add the assessment methods the unit requires.' },
  { key: '2.3', part: 'B', text: 'Allows reasonable adjustment for candidates with special needs', minor: false,
    action: 'State the reasonable adjustments allowed for candidates with special needs.' },
  { key: '2.4', part: 'B', text: 'Provides for feedback to candidates', minor: false,
    action: 'Add a way to give candidates feedback on their performance.' },
  { key: '2.5', part: 'B', text: "The marking guide or checklist is clear and complete", minor: false,
    action: "Complete the marking guide or checklist: expected answers, marks and pass mark for every task." },
];
export const CHECKLIST_PARTS = [
  { part: 'A' as const, title: 'Design of the assessment tools' },
  { part: 'B' as const, title: 'Principles of assessment' },
];

export interface Dimension { key: string; label: string; met: string; notMet: string; action: string }
/** A4: the quality dimensions, one line each. */
export const DIMENSIONS: Dimension[] = [
  { key: 'validity', label: 'Validity',
    met: "Assesses what the unit's performance criteria require.",
    notMet: "Does not fully assess the unit's performance criteria.",
    action: 'Align every task with the performance criteria of the unit.' },
  { key: 'reliability', label: 'Reliability',
    met: 'The marking guide lets different assessors reach the same judgement.',
    notMet: 'Different assessors could reach different judgements with this marking guide.',
    action: 'Make the marking guide specific enough for consistent marking.' },
  { key: 'sufficiency', label: 'Sufficiency',
    met: 'Collects enough evidence to judge competence.',
    notMet: 'Does not collect enough evidence to judge competence.',
    action: 'Add tasks so that enough evidence of competence is collected.' },
  { key: 'currency', label: 'Currency',
    met: 'Reflects current industry practice, tools and standards.',
    notMet: 'Some content does not reflect current practice.',
    action: 'Update the content to current industry practice and standards.' },
  { key: 'authenticity', label: 'Authenticity',
    met: "The evidence will be the candidate's own work.",
    notMet: "It is hard to confirm the evidence is the candidate's own work.",
    action: "Add controls that confirm the work is the candidate's own (supervision, oral follow-up)." },
];

/** Quick comments (B), so the recorder mostly taps. */
export const QUICK_COMMENTS = {
  pass: [
    'Well-structured paper that meets the requirements of the unit.',
    'Tasks are clear and suited to the level.',
    'The marking guide is complete and easy to apply.',
    'Good coverage of the performance criteria.',
  ],
  change: [
    'See the corrections marked on the paper.',
    'Some tasks do not cover the performance criteria.',
    'Instructions need to be clearer.',
    'The marks do not add up to the stated total.',
    'The time allowed does not suit the tasks.',
    'The marking guide is incomplete.',
  ],
};

export interface ReviewData {
  documents: Record<string, boolean>;
  checklist: Record<string, boolean>;
  dimensions: Record<string, boolean>;
  comments: string[];
  decision: Decision | null;
  due_on: string | null;
  actions: string[];
  marked_copy_path?: string | null;
  marked_copy_name?: string | null;
}

export const emptyReview = (): ReviewData => ({
  // Documents start as availed: the committee only marks what is missing.
  documents: Object.fromEntries(DOCUMENTS.map((d) => [d.key, true])), checklist: {}, dimensions: {}, comments: [],
  decision: null, due_on: null, actions: [],
});

/** A review from the database (jsonb fields may be missing). */
export function toReviewData(r: Partial<ReviewData> | null | undefined): ReviewData {
  const e = emptyReview();
  if (!r) return e;
  return {
    documents: { ...e.documents, ...(r.documents || {}) },
    checklist: r.checklist || {},
    dimensions: r.dimensions || {},
    comments: Array.isArray(r.comments) ? r.comments : [],
    decision: r.decision ?? null,
    due_on: r.due_on ?? null,
    actions: Array.isArray(r.actions) ? r.actions : [],
    marked_copy_path: r.marked_copy_path ?? null,
    marked_copy_name: r.marked_copy_name ?? null,
  };
}

/** What has been answered "No" (or left unanswered) so far. */
export function reviewGaps(r: ReviewData) {
  const missingDocs = DOCUMENTS.filter((d) => r.documents[d.key] === false);
  const unansweredDocs = DOCUMENTS.filter((d) => r.documents[d.key] === undefined);
  const noItems = CHECKLIST.filter((c) => r.checklist[c.key] === false);
  const unanswered = CHECKLIST.filter((c) => r.checklist[c.key] === undefined);
  const notMet = DIMENSIONS.filter((d) => r.dimensions[d.key] === false);
  const dimsUnanswered = DIMENSIONS.filter((d) => r.dimensions[d.key] === undefined);
  return { missingDocs, unansweredDocs, noItems, unanswered, notMet, dimsUnanswered };
}

/**
 * The decision the answers point to: a missing document, a substantive "No"
 * or an unmet dimension is a significant change; only presentation "No"s a
 * minor change; all "Yes" no change. The committee may choose otherwise.
 */
export function suggestDecision(r: ReviewData): Decision | null {
  const g = reviewGaps(r);
  if (g.unanswered.length || g.dimsUnanswered.length) return null;
  if (g.missingDocs.length || g.notMet.length || g.noItems.some((c) => !c.minor)) return 'SIGNIFICANT';
  if (g.noItems.length) return 'MINOR';
  return 'NO_CHANGE';
}

/** Actions suggested by the "No" answers, in report order. */
export function suggestedActions(r: ReviewData): string[] {
  const g = reviewGaps(r);
  return [
    ...g.missingDocs.map((d) => `Provide the ${d.label.toLowerCase()}.`),
    ...g.noItems.map((c) => c.action),
    ...g.notMet.map((d) => d.action),
  ];
}

/** Everything in order: all documents, every checklist item Yes, every principle met, no change. */
export function allInOrder(r: ReviewData): ReviewData {
  return {
    ...r,
    documents: Object.fromEntries(DOCUMENTS.map((d) => [d.key, true])),
    checklist: Object.fromEntries(CHECKLIST.map((c) => [c.key, true])),
    dimensions: Object.fromEntries(DIMENSIONS.map((d) => [d.key, true])),
    comments: r.comments.length ? r.comments : [QUICK_COMMENTS.pass[0]],
    decision: 'NO_CHANGE', due_on: null, actions: [],
  };
}

/** A week from today, as yyyy-mm-dd (the usual time allowed for corrections). */
export function defaultDueDate(days = 7): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('en-CA');
}
