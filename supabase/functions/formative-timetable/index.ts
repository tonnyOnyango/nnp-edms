// A department's formative timetable for one round (PDF), made from the days
// and slots the HOD (or the Assessment Officer) gave its papers.
//   { department, year, term, round, save }:
//     save false: the PDF comes back to look at;
//     save true:  it is stored as the department's timetable for the round
//                 (like an upload, so the offices and trainers are told).
// Who may have it is decided by department_round_plan(), called as the
// signed-in user.

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import { SYSTEM_SHORT } from "../_shared/systemName.ts";
import { drawBrandHeader, embedLogo } from "../_shared/pdfBrand.ts";

const INSTITUTION_NAME = Deno.env.get("INSTITUTION_NAME") || "The Nyamira National Polytechnic";
const json = (p: unknown, s = 200) => new Response(JSON.stringify(p), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const W = 841.89, H = 595.28, M = 32;
const INK = rgb(0.12, 0.16, 0.2), MUTED = rgb(0.4, 0.45, 0.5), LINE = rgb(0.75, 0.78, 0.82), HEAD = rgb(0.06, 0.3, 0.5), SHADE = rgb(0.92, 0.95, 0.98);
const TERM: Record<string, string> = { JAN_APR: "January - April", MAY_AUG: "May - August", SEP_DEC: "September - December" };
const CATEGORY: Record<string, string> = { WRITTEN: "Written", PRACTICAL: "Practical", ORAL: "Oral", ORAL_PRACTICAL: "Oral and practical" };

interface Slot { name: string; starts: string }
export interface PlanPaper {
  id: string; label: string; category: string; unit_code: string; unit_name: string | null; class_code: string;
  section: string | null; candidates: number; trainer: string | null; status: string;
  administer_on: string | null; administer_slot: number | null;
}
export interface Plan {
  department: string;
  round: { round_no: number; title: string; starts_on: string; ends_on: string };
  slots: Slot[];
  papers: PlanPaper[];
}

const day = (iso: string, long = true) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", {
  weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short", year: "numeric", timeZone: "UTC",
});
const clean = (s: unknown) => String(s ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/×/g, "x")
  .replace(/[\r\t\n]/g, " ").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = clean(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of clean(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
    if (line) out.push(line);
    line = word;
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}
const slotText = (slots: Slot[], n: number | null) => {
  if (!n) return "";
  const s = slots[n - 1];
  return s ? `${s.name}${s.starts ? ` (${s.starts.replace(/^0(\d)/, "$1")})` : ""}` : `Slot ${n}`;
};

/**
 * The timetable as a grid: a row for each day of the round, a column for each
 * slot of the day. Each cell lists that slot's papers (by section, then class,
 * alphabetically): class and unit code, unit name, paper and trainer. Papers
 * with a day but no slot get a column of their own; papers with no day are
 * listed under the grid.
 */
export async function timetablePdf(plan: Plan, year: number, term: string, madeBy: string, officer = "Assessment Officer") {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await embedLogo(pdf);
  const FS = 8, LH = 9.6, PAD = 5, GAP = 6;
  const BOTTOM = M + 14;

  // Columns: the day, then each slot used (all the day's slots, plus "No slot" if needed).
  const dated = plan.papers.filter((p) => p.administer_on);
  const slotNos = plan.slots.map((_, i) => i + 1);
  for (const p of dated) if (p.administer_slot && !slotNos.includes(p.administer_slot)) slotNos.push(p.administer_slot);
  const cols: (number | null)[] = [...slotNos];
  if (dated.some((p) => !p.administer_slot)) cols.push(null);
  const dayW = 96, cellW = (W - 2 * M - dayW) / Math.max(1, cols.length);
  const colX = (i: number) => M + dayW + i * cellW;
  const textW = cellW - 2 * PAD;

  const byName = (a: PlanPaper, b: PlanPaper) => (a.section ?? "~").localeCompare(b.section ?? "~")
    || a.class_code.localeCompare(b.class_code) || a.unit_code.localeCompare(b.unit_code) || a.label.localeCompare(b.label);
  // One paper in a cell: its lines, and their fonts.
  type Line = { t: string; font: PDFFont; color: ReturnType<typeof rgb> };
  const entry = (p: PlanPaper): Line[] => [
    ...wrap(`${p.class_code} · ${p.unit_code}`, bold, FS, textW).map((t) => ({ t, font: bold, color: INK })),
    ...(p.unit_name ? wrap(p.unit_name, reg, FS, textW).slice(0, 2).map((t) => ({ t, font: reg, color: INK })) : []),
    { t: fit([p.section, `${p.label} ${CATEGORY[p.category] || ""}`.trim(), p.trainer].filter(Boolean).join(" · "), reg, FS - 0.5, textW), font: reg, color: MUTED },
  ];
  const entryH = (l: Line[]) => l.length * LH + GAP;

  let page!: PDFPage;
  let y = 0;
  const gridHeader = () => {
    const h = 26;
    page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, color: SHADE });
    page.drawText("Day", { x: M + PAD, y: y - 16, size: 9, font: bold, color: INK });
    cols.forEach((n, i) => {
      const name = n === null ? "No slot given" : plan.slots[n - 1]?.name ?? `Slot ${n}`;
      const time = n === null ? "" : (plan.slots[n - 1]?.starts ?? "").replace(/^0(\d)/, "$1");
      page.drawText(fit(name, bold, 9.5, cellW - 2 * PAD), { x: colX(i) + PAD, y: y - 11.5, size: 9.5, font: bold, color: HEAD });
      if (time) page.drawText(`from ${time}`, { x: colX(i) + PAD, y: y - 21.5, size: 7.5, font: reg, color: MUTED });
      page.drawLine({ start: { x: colX(i), y }, end: { x: colX(i), y: y - h }, thickness: 0.5, color: LINE });
    });
    y -= h;
  };
  const newPage = (first: boolean) => {
    page = pdf.addPage([W, H]);
    y = H - M;
    if (first) {
      y = drawBrandHeader(page, {
        logo, reg, bold, x0: M, x1: W - M, top: y, institution: INSTITUTION_NAME,
        title: `${plan.department.toUpperCase()}: ${plan.round.title.toUpperCase()} TIMETABLE`,
        subtitle: `Training session ${TERM[term] || term} ${year} · ${day(plan.round.starts_on, false)} to ${day(plan.round.ends_on, false)}`,
      });
    } else {
      page.drawText(fit(`${plan.department} · ${plan.round.title} timetable (continued)`, reg, 8.5, W - 2 * M), { x: M, y: y - 9, size: 8.5, font: reg, color: MUTED });
      y -= 16;
    }
  };
  newPage(true);

  // The grid's rows: every day of the round, and any planned day outside it.
  const days = new Set<string>();
  for (let d = new Date(`${plan.round.starts_on}T12:00:00Z`); d <= new Date(`${plan.round.ends_on}T12:00:00Z`) && days.size < 31; d.setUTCDate(d.getUTCDate() + 1)) {
    days.add(d.toISOString().slice(0, 10));
  }
  for (const p of dated) days.add(p.administer_on!.slice(0, 10));
  const rows = [...days].sort().map((d) => ({
    d, cells: cols.map((n) => dated.filter((p) => p.administer_on!.slice(0, 10) === d && (p.administer_slot ?? null) === n).sort(byName).map(entry)),
  })).filter((r) => r.cells.some((c) => c.length) || new Date(`${r.d}T12:00:00Z`).getUTCDay() % 6 !== 0);

  if (!dated.length) {
    page.drawText("No paper has a day yet.", { x: M + 3, y: y - 14, size: 10, font: reg, color: MUTED });
    y -= 26;
  } else {
    let headerDrawn = false;
    for (const r of rows) {
      // Draw the row, carrying on over pages when it is taller than what is left.
      const left = r.cells.map((c) => [...c]);
      let cont = false;
      while (true) {
        const need = Math.max(28, ...left.map((c) => (c.length ? entryH(c[0]) : 0) + 2 * PAD));
        if (!headerDrawn || y - need < BOTTOM) {
          if (headerDrawn) newPage(false);
          gridHeader();
          headerDrawn = true;
        }
        const room = y - BOTTOM - 2 * PAD;
        const take = left.map((c) => {
          let h = 0, n = 0;
          while (n < c.length && h + entryH(c[n]) <= room) { h += entryH(c[n]); n++; }
          return { n, h };
        });
        const rowH = Math.max(30, ...take.map((t) => t.h)) + 2 * PAD - GAP;
        const top = y;
        // The day.
        const dt = new Date(`${r.d}T12:00:00Z`);
        page.drawText(dt.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }), { x: M + PAD, y: top - PAD - 9, size: 9.5, font: bold, color: HEAD });
        page.drawText(clean(`${dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}${cont ? " (cont.)" : ""}`),
          { x: M + PAD, y: top - PAD - 20, size: 8.5, font: reg, color: INK });
        // The papers in each slot.
        take.forEach((t, i) => {
          let yy = top - PAD;
          const chunk = left[i].splice(0, t.n);
          chunk.forEach((e, j) => {
            for (const l of e) { yy -= LH; page.drawText(l.t, { x: colX(i) + PAD, y: yy + 2, size: l.color === MUTED ? FS - 0.5 : FS, font: l.font, color: l.color }); }
            yy -= GAP;
            // A faint line between papers in the same slot.
            if (j < chunk.length - 1) page.drawLine({ start: { x: colX(i) + PAD, y: yy + GAP / 2 }, end: { x: colX(i) + cellW - PAD, y: yy + GAP / 2 }, thickness: 0.3, color: LINE });
          });
        });
        // Grid lines.
        page.drawLine({ start: { x: M, y: top - rowH }, end: { x: W - M, y: top - rowH }, thickness: 0.6, color: LINE });
        for (let i = 0; i <= cols.length; i++) page.drawLine({ start: { x: colX(i), y: top }, end: { x: colX(i), y: top - rowH }, thickness: 0.5, color: LINE });
        page.drawLine({ start: { x: M, y: top }, end: { x: M, y: top - rowH }, thickness: 0.5, color: LINE });
        page.drawLine({ start: { x: W - M, y: top }, end: { x: W - M, y: top - rowH }, thickness: 0.5, color: LINE });
        y = top - rowH;
        if (left.every((c) => !c.length)) break;
        newPage(false); gridHeader(); cont = true;
      }
    }
  }

  // Papers with no day yet.
  const undated = plan.papers.filter((p) => !p.administer_on).sort(byName);
  if (undated.length) {
    if (y - 40 < BOTTOM) newPage(false);
    y -= 14;
    page.drawText(`No day given yet (${undated.length})`, { x: M, y, size: 10, font: bold, color: MUTED });
    y -= 6;
    for (const p of undated) {
      if (y - 12 < BOTTOM) newPage(false);
      y -= 12;
      page.drawText(fit(`${[p.section, p.class_code].filter(Boolean).join(" · ")} · ${p.unit_code}${p.unit_name ? ` ${p.unit_name}` : ""} · ${p.label} · ${p.trainer ?? ""}`, reg, 8.5, W - 2 * M),
        { x: M + 6, y, size: 8.5, font: reg, color: INK });
    }
  }

  const pages = pdf.getPages();
  const made = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
  pages.forEach((pg, i) => {
    const left = clean(`Made in ${SYSTEM_SHORT}${madeBy ? ` by ${madeBy}` : ""} on ${made}. Collect each sealed paper from the ${officer} on its day.`);
    pg.drawText(left, { x: M, y: M - 16, size: 7.5, font: reg, color: MUTED });
    const t = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(t, { x: W - M - reg.widthOfTextAtSize(t, 7.5), y: M - 16, size: 7.5, font: reg, color: MUTED });
  });
  pdf.setTitle(`${plan.department} ${plan.round.title} timetable`);
  pdf.setProducer(SYSTEM_SHORT);
  return pdf;
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Sign in first." }, 401);
    const body = await req.json().catch(() => ({}));
    const department = typeof body?.department === "string" ? body.department : "";
    const year = Number(body?.year), round = Number(body?.round);
    const term = typeof body?.term === "string" ? body.term : "";
    if (!department || !Number.isInteger(year) || !Number.isInteger(round) || !TERM[term]) return json({ error: "Choose the department and round." }, 400);

    const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await user.auth.getUser();
    if (!u?.user) return json({ error: "Sign in first." }, 401);
    const { data: plan, error } = await user.rpc("department_round_plan", { p_department: department, p_year: year, p_term: term, p_round: round });
    if (error) return json({ error: error.message }, 403);
    const { data: me } = await user.from("profiles").select("full_name").eq("user_id", u.user.id).maybeSingle();
    const { data: settings } = await user.from("assessment_settings").select("wording").eq("id", 1).maybeSingle();
    const officer = String(settings?.wording?.AO?.office || "").trim() || "Assessment Officer";
    const pdf = await timetablePdf(plan as Plan, year, term, me?.full_name || "", officer);
    const bytes = await pdf.save();
    const fileName = clean(`${department} ${(plan as Plan).round.title} timetable.pdf`).replace(/[\\/:*?"<>|]/g, "-");

    if (!body?.save) {
      return new Response(bytes, { headers: { ...corsHeaders, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"` } });
    }
    const path = `${u.user.id}/${year}-${term}-r${round}-made-${Date.now()}.pdf`;
    const up = await user.storage.from("assessment-timetables").upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (up.error) return json({ error: up.error.message }, 403);
    const { error: e2 } = await user.rpc("set_generated_timetable", {
      p_department: department, p_year: year, p_term: term, p_round: round, p_path: path, p_file_name: fileName,
    });
    if (e2) {
      await user.storage.from("assessment-timetables").remove([path]);
      return json({ error: e2.message }, 403);
    }
    const papers = (plan as Plan).papers;
    return json({ ok: true, file_name: fileName, papers: papers.length, without_day: papers.filter((p) => !p.administer_on).length });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
