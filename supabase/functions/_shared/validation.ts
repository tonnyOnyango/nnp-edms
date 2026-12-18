// COPY of src/lib/validation.ts for the server functions (they can't import from src/).
// Change both together: the validation report must use the same wording as the app.

// What a validation committee checks on each paper, following the CDACC
// validation report: documents availed (A3), the checklist (Parts A and B),
// the quality principles (A4), comments (B), the decision (C) and the action
// plan (D). Each "No" carries a suggested action, so the Chair or Secretary
// mostly picks rather than types.
//
// The administrator may change the template (Assessments > settings); this
// file holds the built-in CDACC template used until then. Each review keeps a
// copy of the template it was filled in with.

export type Decision = 'NO_CHANGE' | 'MINOR' | 'SIGNIFICANT';

export const DECISIONS: { key: Decision; label: string; hint: string }[] = [
  { key: 'NO_CHANGE', label: 'No change', hint: 'Passes validation and goes on to the HOD.' },
  { key: 'MINOR', label: 'Minor change', hint: 'The trainer corrects it; the Chair or Secretary checks the corrections. No new sitting.' },
  { key: 'SIGNIFICANT', label: 'Significant change', hint: 'The trainer reworks it; the committee validates it again at a sitting.' },
];
export const decisionLabel = (d: Decision | string | null | undefined) =>
  DECISIONS.find((x) => x.key === d)?.label ?? 'Not decided';

export interface DocumentItem { key: string; label: string; auto?: boolean }
export interface ChecklistItem {
  key: string;
  text: string;
  /** Suggested action when the answer is No. */
  action: string;
  /** A "No" here alone is a minor change (presentation, not substance). */
  minor: boolean;
}
export interface ChecklistPart { title: string; items: ChecklistItem[] }
export interface Dimension { key: string; label: string; met: string; notMet: string; action: string }

export interface ValidationTemplate {
  title: string;
  /** Section headings of the report. */
  sections: {
    details: string; panel: string; documents: string; quality: string; checklist: string;
    comments: string; decision: string; actions: string; followup: string; approvals: string; signoff: string;
  };
  documents: DocumentItem[];
  parts: ChecklistPart[];
  dimensions: Dimension[];
  quick_comments: { pass: string[]; change: string[] };
}

/** The built-in template, after the CDACC assessment tool validation report. */
export const DEFAULT_TEMPLATE: ValidationTemplate = {
  title: 'Assessment tool validation report',
  sections: {
    details: 'A1. Details',
    panel: 'A2. Validation panel',
    documents: 'A3. Documents availed',
    quality: 'A4. Quality of the assessment tool',
    checklist: 'Checklist',
    comments: 'B. Comments and recommendations',
    decision: 'C. Decision',
    actions: 'D. Action plan',
    followup: 'Follow-up of corrections',
    approvals: 'Recommendation, verification and approval',
    signoff: 'Sign-off by the validation panel',
  },
  documents: [
    { key: 'tools', label: "Assessment tools (candidate's tool with the assessor's guide or checklist)", auto: true },
    { key: 'standard', label: 'Occupational standard or curriculum for the unit' },
    { key: 'weighting', label: 'Performance criteria weighting' },
    { key: 'requirements', label: 'Assessment requirements and critical aspects of competency' },
    { key: 'checklist', label: 'Validation checklist', auto: true },
  ],
  parts: [
    {
      title: 'Part A: Design of the assessment tools',
      items: [
        { key: '1.1', text: 'Instructions to candidates and assessors are clear', minor: true,
          action: 'Rewrite the instructions to candidates and assessors so they are clear and complete.' },
        { key: '1.2', text: 'Tasks follow a logical sequence', minor: true,
          action: 'Rearrange the tasks in a logical order.' },
        { key: '1.3', text: 'Time allowed is adequate for the tasks', minor: false,
          action: 'Adjust the time allowed, or the tasks, so they fit together.' },
        { key: '1.4', text: 'Free of anomalies and errors (spelling, numbering, diagrams, marks)', minor: true,
          action: 'Correct the errors marked on the paper (spelling, numbering, diagrams, totals).' },
        { key: '1.5', text: 'Marks match the weighting of the performance criteria', minor: false,
          action: 'Redistribute the marks to match the performance criteria weighting.' },
        { key: '1.6', text: 'Tasks match the qualification level', minor: false,
          action: 'Revise the tasks to the level of the qualification.' },
      ],
    },
    {
      title: 'Part B: Principles of assessment',
      items: [
        { key: '2.1', text: 'Tasks reflect practical, workplace application', minor: false,
          action: 'Base the tasks on realistic workplace situations.' },
        { key: '2.2', text: 'Evidence is gathered by more than one method where the unit needs it', minor: false,
          action: 'Add the assessment methods the unit requires.' },
        { key: '2.3', text: 'Allows reasonable adjustment for candidates with special needs', minor: false,
          action: 'State the reasonable adjustments allowed for candidates with special needs.' },
        { key: '2.4', text: 'Provides for feedback to candidates', minor: false,
          action: 'Add a way to give candidates feedback on their performance.' },
        { key: '2.5', text: 'The marking guide or checklist is clear and complete', minor: false,
          action: 'Complete the marking guide or checklist: expected answers, marks and pass mark for every task.' },
      ],
    },
  ],
  dimensions: [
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
  ],
  quick_comments: {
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
  },
};

/** A stored template, filled in from the built-in one where anything is missing. */
export function resolveTemplate(t: Partial<ValidationTemplate> | null | undefined): ValidationTemplate {
  if (!t) return DEFAULT_TEMPLATE;
  return {
    title: t.title || DEFAULT_TEMPLATE.title,
    sections: { ...DEFAULT_TEMPLATE.sections, ...(t.sections || {}) },
    documents: Array.isArray(t.documents) ? t.documents : DEFAULT_TEMPLATE.documents,
    parts: Array.isArray(t.parts) ? t.parts : DEFAULT_TEMPLATE.parts,
    dimensions: Array.isArray(t.dimensions) ? t.dimensions : DEFAULT_TEMPLATE.dimensions,
    quick_comments: {
      pass: t.quick_comments?.pass ?? DEFAULT_TEMPLATE.quick_comments.pass,
      change: t.quick_comments?.change ?? DEFAULT_TEMPLATE.quick_comments.change,
    },
  };
}

/** The number shown for a checklist item: part 1 gives 1.1, 1.2 ...; part 2 gives 2.1 ... */
export const itemNumber = (partIndex: number, itemIndex: number) => `${partIndex + 1}.${itemIndex + 1}`;
export const allItems = (t: ValidationTemplate) => t.parts.flatMap((p) => p.items);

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

/** Documents start as availed: the committee only marks what is missing. */
export const emptyReview = (t: ValidationTemplate = DEFAULT_TEMPLATE): ReviewData => ({
  documents: Object.fromEntries(t.documents.map((d) => [d.key, true])), checklist: {}, dimensions: {}, comments: [],
  decision: null, due_on: null, actions: [],
});

/** A review from the database (jsonb fields may be missing). */
export function toReviewData(r: Partial<ReviewData> | null | undefined, t: ValidationTemplate = DEFAULT_TEMPLATE): ReviewData {
  const e = emptyReview(t);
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
export function reviewGaps(r: ReviewData, t: ValidationTemplate = DEFAULT_TEMPLATE) {
  const items = allItems(t);
  return {
    missingDocs: t.documents.filter((d) => r.documents[d.key] === false),
    noItems: items.filter((c) => r.checklist[c.key] === false),
    unanswered: items.filter((c) => r.checklist[c.key] === undefined),
    notMet: t.dimensions.filter((d) => r.dimensions[d.key] === false),
    dimsUnanswered: t.dimensions.filter((d) => r.dimensions[d.key] === undefined),
  };
}

/**
 * The decision the answers point to: a missing document, a substantive "No"
 * or an unmet principle is a significant change; only presentation "No"s a
 * minor change; all "Yes" no change. The committee may choose otherwise.
 */
export function suggestDecision(r: ReviewData, t: ValidationTemplate = DEFAULT_TEMPLATE): Decision | null {
  const g = reviewGaps(r, t);
  if (g.unanswered.length || g.dimsUnanswered.length) return null;
  if (g.missingDocs.length || g.notMet.length || g.noItems.some((c) => !c.minor)) return 'SIGNIFICANT';
  if (g.noItems.length) return 'MINOR';
  return 'NO_CHANGE';
}

/** Actions suggested by the "No" answers, in report order. */
export function suggestedActions(r: ReviewData, t: ValidationTemplate = DEFAULT_TEMPLATE): string[] {
  const g = reviewGaps(r, t);
  return [
    ...g.missingDocs.map((d) => `Provide the ${d.label.toLowerCase()}.`),
    ...g.noItems.map((c) => c.action).filter(Boolean),
    ...g.notMet.map((d) => d.action).filter(Boolean),
  ];
}

/** Everything in order: all documents, every checklist item Yes, every principle met, no change. */
export function allInOrder(r: ReviewData, t: ValidationTemplate = DEFAULT_TEMPLATE): ReviewData {
  return {
    ...r,
    documents: Object.fromEntries(t.documents.map((d) => [d.key, true])),
    checklist: Object.fromEntries(allItems(t).map((c) => [c.key, true])),
    dimensions: Object.fromEntries(t.dimensions.map((d) => [d.key, true])),
    comments: r.comments.length ? r.comments : t.quick_comments.pass.slice(0, 1),
    decision: 'NO_CHANGE', due_on: null, actions: [],
  };
}

/** A week from today, as yyyy-mm-dd (the usual time allowed for corrections). */
export function defaultDueDate(days = 7): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('en-CA');
}
