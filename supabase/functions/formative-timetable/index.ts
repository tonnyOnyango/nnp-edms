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

export async function timetablePdf(plan: Plan, year: number, term: string, madeBy: string, officer = "Assessment Officer") {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cols = [
    { label: "Slot", w: 0.13 }, { label: "Section", w: 0.1 }, { label: "Class", w: 0.1 }, { label: "Unit code", w: 0.16 },
    { label: "Unit", w: 0.24 }, { label: "Paper", w: 0.1 }, { label: "Trainer", w: 0.12 }, { label: "Cand.", w: 0.05 },
  ];
  const X = (i: number) => M + cols.slice(0, i).reduce((s, c) => s + c.w, 0) * (W - 2 * M);
  const cw = (i: number) => cols[i].w * (W - 2 * M) - 6;
  let page!: PDFPage;
  let y = 0;
  const header = () => {
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: SHADE });
    cols.forEach((c, i) => page.drawText(c.label, { x: X(i) + 3, y: y - 11.5, size: 8, font: bold, color: INK }));
    y -= 18;
  };
  const newPage = (first: boolean) => {
    page = pdf.addPage([W, H]);
    y = H - M;
    const centre = (t: string, size: number, font = bold, color = INK) => {
      const c = clean(t);
      page.drawText(c, { x: (W - font.widthOfTextAtSize(c, size)) / 2, y: y - size, size, font, color });
      y -= size + 5;
    };
    if (first) {
      centre(INSTITUTION_NAME.toUpperCase(), 13);
      centre(`${plan.department.toUpperCase()}: ${plan.round.title.toUpperCase()} TIMETABLE`, 12, bold, HEAD);
      centre(`Training session ${TERM[term] || term} ${year} · ${day(plan.round.starts_on, false)} to ${day(plan.round.ends_on, false)}`, 9, reg, MUTED);
      y -= 6;
    } else {
      page.drawText(fit(`${plan.department} · ${plan.round.title} timetable (continued)`, reg, 8.5, W - 2 * M), { x: M, y: y - 9, size: 8.5, font: reg, color: MUTED });
      y -= 16;
    }
    header();
  };
  newPage(true);

  // Papers by day, then slot, section and class; papers with no day last.
  const sorted = [...plan.papers].sort((a, b) =>
    (a.administer_on ?? "9999").localeCompare(b.administer_on ?? "9999") || (a.administer_slot ?? 99) - (b.administer_slot ?? 99)
    || (a.section ?? "~").localeCompare(b.section ?? "~") || a.class_code.localeCompare(b.class_code) || a.unit_code.localeCompare(b.unit_code));
  let current: string | null | undefined;
  for (const p of sorted) {
    const cells = [
      slotText(plan.slots, p.administer_slot), p.section || "", p.class_code, p.unit_code, p.unit_name || "",
      `${p.label} ${CATEGORY[p.category] || ""}`.trim(), p.trainer || "", String(p.candidates ?? ""),
    ];
    const lines = cells.map((c, i) => (i === 4 || i === 6 || i === 5 ? wrap(c, reg, 8.5, cw(i)).slice(0, 3) : [fit(c, i === 3 ? bold : reg, 8.5, cw(i))]));
    const h = Math.max(...lines.map((l) => l.length)) * 10.5 + 6;
    const dayKey = p.administer_on ?? null;
    if (dayKey !== current) {
      if (y - 22 - h < M + 20) newPage(false);
      current = dayKey;
      page.drawText(clean(dayKey ? day(dayKey) : "No day given yet"), { x: M + 3, y: y - 13, size: 10, font: bold, color: dayKey ? HEAD : MUTED });
      y -= 18;
    } else if (y - h < M + 20) newPage(false);
    lines.forEach((l, i) => l.forEach((t, j) =>
      page.drawText(t, { x: X(i) + 3, y: y - 10 - j * 10.5, size: 8.5, font: i === 3 ? bold : reg, color: INK })));
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
  }
  if (!sorted.length) page.drawText("No papers for this round yet.", { x: M + 3, y: y - 14, size: 10, font: reg, color: MUTED });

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
