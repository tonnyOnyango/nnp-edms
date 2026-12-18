// The Assessment Officer's printing papers (PDF), for papers chosen in the print room:
//   kind "list":  what to print, paper by paper, with copies, pages and sheets,
//                 so the printing can be planned against the paper in stock;
//   kind "cards": one issue card per paper (two to an A4 page, to cut and staple
//                 to the sealed envelope), with the paper's code and a QR code
//                 that opens it in the print room, and lines for the signatures
//                 when it is printed and sealed, and when it is collected.
// Who may have them is decided by print_room_papers() (the Assessment Officer
// or the administrator), called as the signed-in user.

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import qrcode from "npm:qrcode-generator@1.4.4";
import { SYSTEM_SHORT } from "../_shared/systemName.ts";

const INSTITUTION_NAME = Deno.env.get("INSTITUTION_NAME") || "The Nyamira National Polytechnic";
const json = (p: unknown, s = 200) => new Response(JSON.stringify(p), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const W = 595.28, H = 841.89, M = 36;
const INK = rgb(0.12, 0.16, 0.2), MUTED = rgb(0.4, 0.45, 0.5), LINE = rgb(0.7, 0.73, 0.77), HEAD = rgb(0.06, 0.3, 0.5), SHADE = rgb(0.93, 0.95, 0.97), WARN = rgb(0.6, 0.25, 0.05);
const PAPER: Record<string, string> = { CANDIDATE_TOOL: "Candidate's tool", ASSESSOR_GUIDE: "Assessor's guide", CHECKLIST: "Checklist" };
const CATEGORY: Record<string, string> = { WRITTEN: "Written", PRACTICAL: "Practical", ORAL: "Oral", ORAL_PRACTICAL: "Oral and practical" };
const TERM: Record<string, string> = { JAN_APR: "January - April", MAY_AUG: "May - August", SEP_DEC: "September - December" };

interface File { kind: string; file_name: string; pages: number | null; copies: number }
interface Paper {
  id: string; label: string; category: string; end_of_session: boolean; unit_code: string; unit_name: string | null;
  class_code: string; level: number | null; department: string; session_year: number; session_term: string;
  candidates: number; special_printing: boolean; printing_notes: string | null; trainer: string | null;
  administer_on: string | null; issue_code: string | null; stored_at: string | null; stored_by_name: string | null;
  store_location: string | null; files: File[] | null;
}

const day = (iso: string | null | undefined, long = false) =>
  iso ? new Date(String(iso).length === 10 ? `${iso}T00:00:00Z` : String(iso)).toLocaleDateString("en-GB", {
    weekday: long ? "long" : undefined, day: "numeric", month: long ? "long" : "short", year: "numeric", timeZone: "Africa/Nairobi",
  }) : "";
// The standard fonts only know Windows-1252: replace anything else.
const clean = (s: unknown) => String(s ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/×/g, "x")
  .replace(/[\r\t\n]/g, " ").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const sheetsOf = (p: Paper) => (p.files || []).reduce((n, f) => (f.pages && n !== null ? n + f.pages * f.copies : null), 0 as number | null);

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
  return out;
}

/** The QR code as squares, with its quiet zone. */
function drawQr(page: PDFPage, text: string, x: number, y: number, size: number) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), cell = size / (n + 2);
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) page.drawRectangle({ x: x + (c + 1) * cell, y: y + size - (r + 2) * cell, width: cell, height: cell, color: rgb(0, 0, 0) });
    }
  }
}

async function cards(papers: Paper[], origin: string, officer: string) {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const oblique = await pdf.embedFont(StandardFonts.HelveticaOblique);
  let page!: PDFPage;
  papers.forEach((p, i) => {
    if (i % 2 === 0) page = pdf.addPage([W, H]);
    const top = i % 2 === 0 ? H - M : H / 2 - M / 2;
    if (i % 2 === 1) {
      // Cut line between the two cards.
      for (let x = M; x < W - M; x += 8) page.drawLine({ start: { x, y: H / 2 + 6 }, end: { x: x + 4, y: H / 2 + 6 }, thickness: 0.5, color: LINE });
    }
    const bottom = top - (H / 2 - M * 1.25);
    page.drawRectangle({ x: M, y: bottom, width: W - 2 * M, height: top - bottom, borderColor: INK, borderWidth: 1 });
    const L = M + 14, R = W - M - 14;
    let y = top - 22;
    const text = (t: string, x: number, size: number, font = reg, color = INK) => page.drawText(clean(t), { x, y, size, font, color });

    // Heading and code, QR on the right.
    const qrSize = 92;
    text(INSTITUTION_NAME.toUpperCase(), L, 10.5, bold);
    y -= 14; text("FORMATIVE ASSESSMENT ISSUE CARD", L, 10, bold, HEAD);
    y -= 13; text(`${TERM[p.session_term] || p.session_term} ${p.session_year} · ${p.department}`, L, 8.5, reg, MUTED);
    if (p.issue_code) {
      drawQr(page, `${origin}/assessments/print-room?code=${encodeURIComponent(p.issue_code)}`, R - qrSize, top - 14 - qrSize, qrSize);
      const cw = bold.widthOfTextAtSize(p.issue_code, 12);
      page.drawText(p.issue_code, { x: R - qrSize / 2 - cw / 2, y: top - 30 - qrSize, size: 12, font: bold, color: INK });
    }

    // What the paper is.
    y -= 22;
    const width = R - qrSize - 12 - L;
    const row = (label: string, value: string, strong = false) => {
      page.drawText(clean(label), { x: L, y, size: 8.5, font: reg, color: MUTED });
      page.drawText(fit(value, strong ? bold : reg, 9.5, width - 92), { x: L + 92, y, size: 9.5, font: strong ? bold : reg, color: INK });
      y -= 13.5;
    };
    row("Paper", `${p.label} · ${CATEGORY[p.category] || p.category}${p.end_of_session ? " · End of Training Session" : ""}`, true);
    row("Unit", `${p.unit_code}${p.unit_name ? ` - ${p.unit_name}` : ""}`);
    row("Class", `${p.class_code}${p.level ? ` · Level ${p.level}` : ""} · ${p.candidates} candidates`);
    row("Trainer (assessor)", p.trainer || "");
    row("Assessment date", p.administer_on ? day(p.administer_on, true) : "See the department timetable");

    // What is in the envelope.
    y -= 4;
    page.drawText("IN THE ENVELOPE", { x: L, y, size: 8, font: bold, color: HEAD });
    y -= 12;
    for (const f of p.files || []) {
      page.drawText(clean(`${PAPER[f.kind] || f.kind}: ${f.copies} ${f.copies === 1 ? "copy" : "copies"}${f.pages ? ` x ${f.pages} ${f.pages === 1 ? "page" : "pages"}` : ""}`),
        { x: L + 6, y, size: 9, font: reg, color: INK });
      y -= 12;
    }
    if (p.special_printing) {
      for (const line of wrap(`Special printing: ${p.printing_notes || ""}`, bold, 8.5, R - L).slice(0, 2)) {
        page.drawText(line, { x: L + 6, y, size: 8.5, font: bold, color: WARN }); y -= 11;
      }
    }

    // Signatures.
    y -= 6;
    const sign = (title: string, cols: [string, string | null, number][]) => {
      page.drawText(clean(title), { x: L, y, size: 8, font: bold, color: HEAD });
      y -= 22;
      let x = L;
      for (const [label, value, w] of cols) {
        const width = (R - L) * w - 8;
        if (value) page.drawText(fit(value, reg, 9, width), { x, y: y + 3, size: 9, font: reg, color: INK });
        page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.6, color: LINE });
        page.drawText(clean(label), { x, y: y - 9, size: 7, font: reg, color: MUTED });
        x += (R - L) * w;
      }
      y -= 26;
    };
    sign("PRINTED, SEALED AND STORED", [["Name", p.stored_by_name, 0.4], ["Date", p.stored_at ? day(p.stored_at) : null, 0.25], ["Signature", null, 0.35]]);
    sign(`ISSUED ON THE DAY BY THE ${officer.toUpperCase()}`, [["Collected by (name)", null, 0.4], ["Date and time", null, 0.25], ["Signature", null, 0.35]]);
    sign("", [["Issued by (name)", null, 0.4], ["Store", p.store_location, 0.25], ["Signature", null, 0.35]]);

    page.drawText(clean("Keep sealed. Open in front of the candidates, immediately before the assessment."),
      { x: L, y: bottom + 9, size: 8, font: oblique, color: MUTED });
  });
  return pdf;
}

async function list(papers: Paper[]) {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const need = (h: number) => { if (y - h < M + 24) { page = pdf.addPage([W, H]); y = H - M; header(); } };
  const cols = [{ label: "", w: 0.04 }, { label: "Paper", w: 0.33 }, { label: "Date", w: 0.13 }, { label: "To print", w: 0.3 }, { label: "Sheets", w: 0.08 }, { label: "Code", w: 0.12 }];
  const X = (i: number) => M + cols.slice(0, i).reduce((s, c) => s + c.w, 0) * (W - 2 * M);
  const header = () => {
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: SHADE });
    cols.forEach((c, i) => page.drawText(c.label, { x: X(i) + 3, y: y - 11.5, size: 8, font: bold, color: INK }));
    y -= 18;
  };
  const centre = (t: string, size: number, font = bold, color = INK) => {
    const c = clean(t);
    page.drawText(c, { x: (W - font.widthOfTextAtSize(c, size)) / 2, y: y - size, size, font, color });
    y -= size + 5;
  };
  centre(INSTITUTION_NAME.toUpperCase(), 12);
  centre("FORMATIVE ASSESSMENT PRINT LIST", 11, bold, HEAD);
  const total = papers.reduce((n, p) => n + (sheetsOf(p) ?? 0), 0);
  const unknown = papers.filter((p) => sheetsOf(p) === null).length;
  centre(`${papers.length} paper${papers.length === 1 ? "" : "s"} · ${total} sheets (one-sided)${unknown ? ` · page count missing on ${unknown}` : ""} · made ${day(new Date().toISOString())}`, 8.5, reg, MUTED);
  y -= 6;

  let dept = "";
  for (const p of papers) {
    if (p.department !== dept) {
      dept = p.department;
      need(40);
      page.drawText(clean(dept), { x: M, y: y - 11, size: 10, font: bold, color: HEAD });
      y -= 16;
      header();
    }
    const fileLines = (p.files || []).map((f) => `${PAPER[f.kind] || f.kind}: ${f.copies} x ${f.pages ?? "?"} p`);
    if (p.special_printing) fileLines.push(`Special: ${p.printing_notes || ""}`);
    const paperLines = [`${p.label} ${p.unit_code}`, `Class ${p.class_code} · ${p.candidates} cand. · ${p.trainer || ""}`];
    const width = (i: number) => cols[i].w * (W - 2 * M) - 6;
    const wrapped = [paperLines.flatMap((l) => wrap(l, reg, 8, width(1))), fileLines.flatMap((l) => wrap(l, reg, 8, width(3)))];
    const h = Math.max(wrapped[0].length, wrapped[1].length, 1) * 10.5 + 8;
    need(h);
    page.drawRectangle({ x: X(0) + 4, y: y - 13, width: 8, height: 8, borderColor: INK, borderWidth: 0.7 });
    wrapped[0].forEach((l, j) => page.drawText(l, { x: X(1) + 3, y: y - 11 - j * 10.5, size: 8, font: j === 0 ? bold : reg, color: INK }));
    page.drawText(clean(p.administer_on ? day(p.administer_on) : "Timetable"), { x: X(2) + 3, y: y - 11, size: 8, font: reg, color: p.administer_on ? INK : MUTED });
    wrapped[1].forEach((l, j) => page.drawText(l, { x: X(3) + 3, y: y - 11 - j * 10.5, size: 8, font: l.startsWith("Special") ? bold : reg, color: l.startsWith("Special") ? WARN : INK }));
    const s = sheetsOf(p);
    page.drawText(s === null ? "?" : String(s), { x: X(4) + 3, y: y - 11, size: 8, font: bold, color: INK });
    page.drawText(clean(p.issue_code || ""), { x: X(5) + 3, y: y - 11, size: 8, font: reg, color: INK });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
  }
  const pages = pdf.getPages();
  pages.forEach((pg, i) => {
    const t = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(t, { x: W - M - reg.widthOfTextAtSize(t, 7.5), y: M - 14, size: 7.5, font: reg, color: MUTED });
  });
  return pdf;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Sign in first." }, 401);
    const body = await req.json().catch(() => ({}));
    const kind = body?.kind;
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string").slice(0, 300) : [];
    if ((kind !== "cards" && kind !== "list") || !ids.length) return json({ error: "Choose the papers first." }, 400);
    let origin = "";
    try { const u = new URL(String(body?.origin || "")); if (u.protocol === "http:" || u.protocol === "https:") origin = u.origin; } catch { /* none */ }

    const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data, error } = await user.rpc("print_room_papers", { p_tool_ids: ids });
    if (error) return json({ error: error.message }, 403);
    // The candidate's tool first, then the guide, then the checklists.
    const ORDER = ["CANDIDATE_TOOL", "ASSESSOR_GUIDE", "CHECKLIST"];
    const papers = ((data || []) as Paper[]).map((p) => ({ ...p, files: (p.files || []).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)) }));
    if (!papers.length) return json({ error: "None of those papers is in the print room." }, 404);
    const { data: settings } = await user.from("assessment_settings").select("wording").eq("id", 1).maybeSingle();
    const officer = String(settings?.wording?.AO?.office || "").trim() || "Assessment Officer";

    const pdf = kind === "cards" ? await cards(papers, origin, officer) : await list(papers);
    pdf.setTitle(kind === "cards" ? "Issue cards" : "Print list");
    pdf.setProducer(SYSTEM_SHORT);
    const bytes = await pdf.save();
    return new Response(bytes, { headers: { ...corsHeaders, "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${kind === "cards" ? "issue-cards" : "print-list"}.pdf"` } });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
