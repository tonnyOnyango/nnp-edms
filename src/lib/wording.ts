// What each office does to a formative paper after validation. The default
// follows the CDACC assessment centre guide and TVETS 04: the HOD recommends,
// the IQAO (internal verifier) verifies, the Deputy Principal approves. The
// administrator may change the words (Assessments > settings).

import { TOOL_STATUS, type ToolStatus } from '@/lib/assessment';

export type Stage = 'HOD' | 'IQA' | 'DP';
export interface StageWords { office: string; verb: string; done: string }
/** The approval steps, and the office that prints, stores and issues the papers. */
export type Wording = Record<Stage, StageWords> & { AO: { office: string } };

export const DEFAULT_WORDING: Wording = {
  HOD: { office: 'HOD', verb: 'Recommend', done: 'Recommended' },
  IQA: { office: 'IQAO', verb: 'Verify', done: 'Verified' },
  DP: { office: 'Deputy Principal', verb: 'Approve', done: 'Approved' },
  // The CDACC guide's Assessment Officer (role EXAM_OFFICER).
  AO: { office: 'Assessment Officer' },
};
export const STAGES: Stage[] = ['HOD', 'IQA', 'DP'];

/** Stored words, with the defaults for anything left empty. */
export type StoredWording = Partial<Record<Stage, Partial<StageWords>>> & { AO?: { office?: string } };
export function resolveWording(w: StoredWording | null | undefined): Wording {
  const out = { ...DEFAULT_WORDING, AO: { office: w?.AO?.office?.trim() || DEFAULT_WORDING.AO.office } };
  for (const s of STAGES) {
    const x = w?.[s] || {};
    out[s] = {
      office: x.office?.trim() || DEFAULT_WORDING[s].office,
      verb: x.verb?.trim() || DEFAULT_WORDING[s].verb,
      done: x.done?.trim() || DEFAULT_WORDING[s].done,
    };
  }
  return out;
}

/** The IQAO's action when there is no DP stage (e.g. "Verify and approve"). */
export const lastVerb = (w: Wording, dpOn: boolean) => (dpOn ? w.IQA.verb : `${w.IQA.verb} and ${w.DP.verb.toLowerCase()}`);

/** What a trainer and the offices see as a paper's state after validation. */
export function stageStatusLabel(status: ToolStatus, w: Wording, dpOn = true): string | null {
  switch (status) {
    case 'VALIDATED': return `Validated, with the ${w.HOD.office}`;
    case 'HOD_ENDORSED': return `${w.HOD.done} by the ${w.HOD.office}, with the ${w.IQA.office}`;
    case 'IQA_ENDORSED': return `${w.IQA.done} by the ${w.IQA.office}, with the ${w.DP.office}`;
    case 'ENDORSED': return `${dpOn ? w.DP.done : w.IQA.done}, with the ${w.AO.office}`;
    default: return null;
  }
}

/** A paper's state in words, with the approval steps as the administrator named them. */
export const statusLabel = (status: ToolStatus, w: Wording, dpOn = true) =>
  stageStatusLabel(status, w, dpOn) ?? TOOL_STATUS[status].label;

/** Where an approved paper is in the print room, for the trainer. */
export function printStateLabel(t: { status: ToolStatus; print_status?: 'STORED' | 'ISSUED' | null; received_at?: string | null; administer_on?: string | null },
  w: Wording): string | null {
  if (t.status !== 'ENDORSED' || !t.print_status) return null;
  if (t.print_status === 'STORED') return `Printed and sealed: collect it from the ${w.AO.office} on the day`;
  return t.received_at ? 'Collected' : 'Issued: confirm you received it';
}
