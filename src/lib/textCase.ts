// Uniform letter case, the same rules as the database (nnp_title_case,
// nnp_code, nnp_unit_code in migration 20261224090000). The screens apply
// them when a field loses focus so people see the result; the database
// applies them again on save, so every route ends up the same.

// "a" is left out: in names a lone A is an initial (John A Kamau).
const SMALL = new Set(['an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'via', 'with']);
const ACRONYMS = new Set(['ICT', 'ICTA', 'IT', 'TVET', 'CDACC', 'KNQF', 'CBET', 'CBT', 'HOD', 'IQA', 'IQAO', 'DP', 'PLC', 'CNC', 'HIV', 'AIDS', 'ECDE',
  'KCSE', 'KCPE', 'KNEC', 'KASNEB', 'NITA', 'CPA', 'CPS', 'ATD', 'ACCA', 'ICDL', 'CCNA', 'GIS', 'SQL', 'HTML', 'CSS', 'PHP', 'API',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII']);

/** Unit codes and PF numbers: capitals, no spaces. */
export const toUnitCode = (v: string) => v.replace(/\s+/g, '').toUpperCase();

/** Class and course codes: capitals, single spaces. */
export const toCode = (v: string) => v.replace(/\s+/g, ' ').trim().toUpperCase();

/** Names: Title Case with small joining words and abbreviations kept. */
export function toTitleCase(v: string): string {
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const mixed = s !== s.toUpperCase() && s !== s.toLowerCase();
  const words = s.split(' ');
  const letterWords = words.filter((w) => /\p{L}/u.test(w));
  const capsWords = letterWords.filter((w) => w === w.toUpperCase() && w.replace(/[^\p{L}]/gu, '').length >= 2);
  const shouting = capsWords.length * 2 > letterWords.length;
  return words.map((w, i) => {
    const lead = w.match(/^[^\p{L}\p{N}]*/u)![0];
    const trail = w.slice(lead.length).match(/[^\p{L}\p{N}]*$/u)![0];
    let core = w.slice(lead.length, w.length - trail.length);
    if (!core) return w;
    if (ACRONYMS.has(core.toUpperCase()) || /\d/.test(core)) core = core.toUpperCase();
    else if (i > 0 && !lead && SMALL.has(core.toLowerCase())) core = core.toLowerCase();
    else if (mixed && !shouting && core === core.toUpperCase() && /\p{L}/u.test(core) && core.length >= 2 && core.length <= 4) { /* an abbreviation typed on purpose */ }
    else {
      core = core.toLowerCase().split('-').map((p) => {
        let q = p.charAt(0).toUpperCase() + p.slice(1);
        if (/^\p{L}'\p{L}/u.test(q)) q = q.slice(0, 2) + q.charAt(2).toUpperCase() + q.slice(3);
        return q;
      }).join('-');
    }
    return lead + core + trail;
  }).join(' ');
}
