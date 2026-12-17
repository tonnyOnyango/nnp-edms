// What a trainer owes for each unit so far this training session:
//   - one Session Plan per teaching week, up to the current week;
//   - Class Attendance at the end of each of the first three months;
//   - Records of Work Covered at mid-session and at the end (counted only).
// Weeks run from the start of the term (or the session's opening date if
// later); attendance months are the term's first three calendar months.
// A unit added late is only asked for weeks from then on.

import type { SessionTerm } from '@/lib/sessions';

const DAY = 86_400_000;
const FIRST_MONTH: Record<SessionTerm, number> = { JAN_APR: 0, MAY_AUG: 4, SEP_DEC: 8 };
export const MAX_WEEKS = 16;

/** First day of the term's first month (1 January, 1 May or 1 September). */
export function termStart(s: { session_year: number; session_term: SessionTerm }): Date {
  return new Date(s.session_year, FIRST_MONTH[s.session_term], 1);
}

/**
 * Teaching week 1 starts on the first day of the term, or on the day the
 * administrator opened the session if that is later.
 */
export function sessionStart(s: { session_year: number; session_term: SessionTerm; submission_opens_at?: string | null }): Date {
  const term = termStart(s);
  if (s.submission_opens_at) {
    const d = new Date(s.submission_opens_at);
    const opened = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (opened > term) return opened;
  }
  return term;
}

/** Teaching week of a date (1-based), capped at MAX_WEEKS; 0 before the start. */
export function weekOf(start: Date, date: Date): number {
  const days = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - start.getTime()) / DAY);
  if (days < 0) return 0;
  return Math.min(MAX_WEEKS, Math.floor(days / 7) + 1);
}

/** Last day of the term's month k (1-3): end of September, October, November for September–December. */
export function attendanceDue(term: Date, k: number): Date {
  return new Date(term.getFullYear(), term.getMonth() + k, 0);
}

export interface DueItem {
  unit_code: string;
  type: 'Session Plan' | 'Class Attendance';
  /** "Weeks 3, 5 and 6" or "Month 1" */
  label: string;
  overdue: boolean;
  link: string;
}

export interface UnitProgress {
  /** Weekly plans owed so far (from the week the unit was added). */
  weeksSoFar: number;
  plansOnFile: number;
  attendanceOnFile: number;
  recordsOnFile: number;
}

type Doc = { unit_code?: string | null; document_type: string; week_number?: number | null; session_index?: number | null; status: string };
type Unit = { unit_code: string; created_at: string };

/** [2,4,5,6,7] -> "Weeks 2 and 4–7" */
function list(n: number[]): string {
  if (n.length === 1) return `Week ${n[0]}`;
  const parts: string[] = [];
  for (let i = 0; i < n.length; i++) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    parts.push(j - i >= 2 ? `${n[i]}–${n[j]}` : j > i ? `${n[i]}, ${n[j]}` : `${n[i]}`);
    i = j;
  }
  const flat = parts.join(', ').split(', ');
  return `Weeks ${flat.length === 1 ? flat[0] : `${flat.slice(0, -1).join(', ')} and ${flat[flat.length - 1]}`}`;
}

export function teachingDue(units: Unit[], docs: Doc[], start: Date, term: Date, today = new Date()) {
  const current = weekOf(start, today);
  const items: DueItem[] = [];
  const progress: Record<string, UnitProgress> = {};
  for (const u of units) {
    const mine = docs.filter((d) => d.unit_code === u.unit_code && d.status !== 'REJECTED');
    const plans = new Set(mine.filter((d) => d.document_type === 'Session Plan' && d.week_number).map((d) => d.week_number!));
    // Old weekly attendance uploads count towards the month they fall in.
    const attendance = new Set(mine.filter((d) => d.document_type === 'Class Attendance')
      .map((d) => (d.week_number ? Math.min(3, Math.ceil(d.week_number / 4.35)) : d.session_index || 0)).filter(Boolean));
    const records = new Set(mine.filter((d) => d.document_type === 'Records of Work Covered' && d.session_index).map((d) => d.session_index!));
    const fromWeek = Math.max(1, weekOf(start, new Date(u.created_at)) || 1);
    // Weeks owed so far: from the week the unit was added to this week.
    const owed = current ? Math.max(0, current - fromWeek + 1) : 0;
    const plansInRange = Array.from(plans).filter((w) => w >= fromWeek && w <= current).length;
    progress[u.unit_code] = { weeksSoFar: owed, plansOnFile: plansInRange, attendanceOnFile: attendance.size, recordsOnFile: records.size };
    if (current === 0) continue;

    const missingWeeks: number[] = [];
    for (let w = fromWeek; w <= current; w++) if (!plans.has(w)) missingWeeks.push(w);
    if (missingWeeks.length) {
      items.push({
        unit_code: u.unit_code, type: 'Session Plan', label: list(missingWeeks),
        overdue: missingWeeks[0] < current,
        link: `/upload?unit=${encodeURIComponent(u.unit_code)}&type=${encodeURIComponent('Session Plan')}&week=${missingWeeks[0]}`,
      });
    }

    for (let k = 1; k <= 3; k++) {
      if (attendance.has(k)) continue;
      const due = attendanceDue(term, k);
      const showFrom = new Date(due.getTime() - 6 * DAY);
      if (today < showFrom) break;
      if (new Date(u.created_at) > due) continue;
      items.push({
        unit_code: u.unit_code, type: 'Class Attendance', label: `Month ${k}`,
        overdue: today > new Date(due.getTime() + DAY - 1),
        link: `/upload?unit=${encodeURIComponent(u.unit_code)}&type=${encodeURIComponent('Class Attendance')}&point=${k}`,
      });
    }
  }
  return { currentWeek: current, items, progress };
}
