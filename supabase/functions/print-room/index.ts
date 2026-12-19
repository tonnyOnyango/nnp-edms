// The Assessment Officer's printing papers (PDF), for papers chosen in the print room:
//   kind "list":  what to print, paper by paper, with copies, pages and sheets,
//                 so the printing can be planned against the paper in stock;
//   kind "labels": one envelope label per paper on plain A4 (1, 2 or 4 to a
//                 page), with the paper's code and a QR code scanned in the app,
//                 "open only in front of the candidates", and sealed by / date.
// Who may have them is decided by print_room_papers() (the Assessment Officer
// or the administrator), called as the signed-in user.

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import qrcode from "npm:qrcode-generator@1.4.4";
import { SYSTEM_SHORT } from "../_shared/systemName.ts";
import { institutionLogoJpeg } from "../_shared/brandLogo.ts";
import { drawBrandHeader, embedLogo } from "../_shared/pdfBrand.ts";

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
  administer_on: string | null; slot: string | null; section: string | null; round: number | null; issue_code: string | null; stored_at: string | null; stored_by_name: string | null;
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

const ROUND = (p: Paper) => (p.end_of_session ? "End of Training Session" : p.round ? `Formative ${p.round}` : "");
const PER_PAGE = [1, 2, 4] as const;
type PerPage = typeof PER_PAGE[number];

/**
 * Envelope labels on plain A4: one to a page (landscape, nothing to cut), two
 * (portrait, one cut) or four (landscape, two cuts). Each says what is in the
 * envelope, when it is given, that it is opened only in front of the
 * candidates, and has the paper's code and QR code (scanned in the app).
 */
async function labels(papers: Paper[], origin: string, perPage: PerPage) {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const landscape = perPage !== 2;
  const PW = landscape ? H : W, PH = landscape ? W : H, G = 18;
  const cols = perPage === 4 ? 2 : 1, rows = perPage === 1 ? 1 : 2;
  const bw = (PW - 2 * M - (cols - 1) * G) / cols, bh = (PH - 2 * M - (rows - 1) * G) / rows;
  const s = Math.min(bw / 523, bh / 370);
  let logo: Awaited<ReturnType<typeof pdf.embedJpg>> | null = null;
  try { logo = await pdf.embedJpg(institutionLogoJpeg()); } catch { /* no logo */ }
  let page!: PDFPage;
  papers.forEach((p, i) => {
    const k = i % perPage;
    if (k === 0) {
      page = pdf.addPage([PW, PH]);
      // Cut lines between labels.
      const dash = (x1: number, y1: number, x2: number, y2: number) => {
        const len = Math.hypot(x2 - x1, y2 - y1), n = Math.floor(len / 8);
        for (let j = 0; j < n; j++) {
          const a = j / n, b = (j + 0.5) / n;
          page.drawLine({ start: { x: x1 + (x2 - x1) * a, y: y1 + (y2 - y1) * a }, end: { x: x1 + (x2 - x1) * b, y: y1 + (y2 - y1) * b }, thickness: 0.5, color: LINE });
        }
      };
      if (rows === 2) dash(M, PH / 2, PW - M, PH / 2);
      if (cols === 2) dash(PW / 2, M, PW / 2, PH - M);
    }
    const bx = M + (k % cols) * (bw + G), by = PH - M - (Math.floor(k / cols) + 1) * bh - Math.floor(k / cols) * G;
    page.drawRectangle({ x: bx, y: by, width: bw, height: bh, borderColor: INK, borderWidth: 1.2 });
    const pad = 14 * s, L = bx + pad, R = bx + bw - pad, top = by + bh;
    const qr = 112 * s;
    const leftW = R - L - qr - 14 * s;
    let y = top - pad;
    let indent = 0;
    const line = (t: string, size: number, font = reg, color = INK, width = leftW, gap = 1.35) => {
      y -= size * s;
      page.drawText(fit(t, font, size * s, width - indent), { x: L + indent, y, size: size * s, font, color });
      y -= size * s * (gap - 1);
    };

    // The institution's logo, with its name and the heading beside it.
    if (logo) {
      const lh = 46 * s, lw = (logo.width / logo.height) * lh;
      page.drawImage(logo, { x: L, y: top - pad - lh, width: lw, height: lh });
      indent = lw + 10 * s;
    }
    line(INSTITUTION_NAME.toUpperCase(), 10.5, bold);
    line("FORMATIVE ASSESSMENT · SEALED PAPER", 12.5, bold, HEAD);
    line(`${TERM[p.session_term] || p.session_term} ${p.session_year} · ${p.department}`, 8.5, reg, MUTED, leftW, 1.9);
    indent = 0;
    if (logo) y = Math.min(y, top - pad - 46 * s - 8 * s);
    if (p.issue_code) {
      drawQr(page, `${origin}/p/${encodeURIComponent(p.issue_code)}`, R - qr, top - pad - qr, qr);
      const cs = 13 * s, cw = bold.widthOfTextAtSize(p.issue_code, cs);
      page.drawText(p.issue_code, { x: R - qr / 2 - cw / 2, y: top - pad - qr - cs - 2 * s, size: cs, font: bold, color: INK });
      const hint = "Scan in the app", hs = 7 * s;
      page.drawText(hint, { x: R - qr / 2 - reg.widthOfTextAtSize(hint, hs) / 2, y: top - pad - qr - cs - hs - 6 * s, size: hs, font: reg, color: MUTED });
    }
    line([p.label, ROUND(p)].filter(Boolean).join(" · "), 17, bold, INK, leftW, 1.3);
    line(p.unit_code, 12.5, bold);
    if (p.unit_name) for (const t of wrap(p.unit_name, reg, 10 * s, leftW).slice(0, 2)) line(t, 10, reg, INK, leftW, 1.25);
    y -= 3 * s;
    line(`Class ${p.class_code}${p.section ? ` · Section ${p.section}` : ""} · ${p.candidates} candidates`, 10.5);
    line(`Trainer: ${p.trainer || ""}`, 10.5, reg, INK, leftW, 1.6);
    line(p.administer_on ? `${day(p.administer_on, true)}${p.slot ? ` · ${p.slot}` : ""}` : "Day: see the department timetable",
      12, p.administer_on ? bold : reg, p.administer_on ? INK : MUTED, R - L, 1.7);

    line("IN THE ENVELOPE", 8, bold, HEAD, R - L, 1.5);
    for (const f of p.files || []) {
      line(`${PAPER[f.kind] || f.kind}: ${f.copies} ${f.copies === 1 ? "copy" : "copies"}${f.pages ? ` x ${f.pages} ${f.pages === 1 ? "page" : "pages"}` : ""}`, 9.5, reg, INK, R - L, 1.3);
    }
    if (p.special_printing) for (const t of wrap(`Special printing: ${p.printing_notes || ""}`, bold, 8.5 * s, R - L).slice(0, 2)) line(t, 8.5, bold, WARN, R - L, 1.25);

    // Bottom: the instruction, then sealed by and date.
    const sy = by + pad + 4 * s;
    const sign = (label: string, x: number, w: number, value?: string | null) => {
      if (value) page.drawText(fit(value, reg, 9 * s, w - 6 * s), { x, y: sy + 11 * s, size: 9 * s, font: reg, color: INK });
      page.drawLine({ start: { x, y: sy + 8 * s }, end: { x: x + w - 6 * s, y: sy + 8 * s }, thickness: 0.6, color: LINE });
      page.drawText(label, { x, y: sy, size: 7 * s, font: reg, color: MUTED });
    };
    sign("Sealed by (name)", L, (R - L) * 0.45, p.stored_by_name);
    sign("Date", L + (R - L) * 0.45, (R - L) * 0.25, p.stored_at ? day(p.stored_at) : null);
    sign("Signature", L + (R - L) * 0.7, (R - L) * 0.3);
    const wy = sy + 30 * s, wh = 34 * s;
    page.drawRectangle({ x: L, y: wy, width: R - L, height: wh, color: rgb(1, 0.95, 0.85), borderColor: WARN, borderWidth: 0.8 });
    const w1 = "OPEN ONLY IN FRONT OF THE CANDIDATES", w2 = "immediately before the assessment begins";
    page.drawText(w1, { x: L + (R - L) / 2 - bold.widthOfTextAtSize(w1, 12 * s) / 2, y: wy + wh - 15 * s, size: 12 * s, font: bold, color: WARN });
    page.drawText(w2, { x: L + (R - L) / 2 - reg.widthOfTextAtSize(w2, 8.5 * s) / 2, y: wy + 7 * s, size: 8.5 * s, font: reg, color: WARN });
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

  const total = papers.reduce((n, p) => n + (sheetsOf(p) ?? 0), 0);
  const unknown = papers.filter((p) => sheetsOf(p) === null).length;
  y = drawBrandHeader(page, {
    logo: await embedLogo(pdf), reg, bold, x0: M, x1: W - M, top: H - M, institution: INSTITUTION_NAME,
    title: "FORMATIVE ASSESSMENT PRINT LIST",
    subtitle: `${papers.length} paper${papers.length === 1 ? "" : "s"} · ${total} sheets (one-sided)${unknown ? ` · page count missing on ${unknown}` : ""} · made ${day(new Date().toISOString())}`,
  });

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
    const h = Math.max(wrapped[0].length, wrapped[1].length, p.administer_on && p.slot ? 2 : 1) * 10.5 + 8;
    need(h);
    page.drawRectangle({ x: X(0) + 4, y: y - 13, width: 8, height: 8, borderColor: INK, borderWidth: 0.7 });
    wrapped[0].forEach((l, j) => page.drawText(l, { x: X(1) + 3, y: y - 11 - j * 10.5, size: 8, font: j === 0 ? bold : reg, color: INK }));
    page.drawText(clean(p.administer_on ? day(p.administer_on) : "Timetable"), { x: X(2) + 3, y: y - 11, size: 8, font: reg, color: p.administer_on ? INK : MUTED });
    if (p.administer_on && p.slot) page.drawText(fit(p.slot, reg, 7.5, cols[2].w * (W - 2 * M) - 6), { x: X(2) + 3, y: y - 21.5, size: 7.5, font: reg, color: MUTED });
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
    // "cards" (the old issue cards) now means labels, two to a page.
    const kind = body?.kind === "cards" ? "labels" : body?.kind;
    const perPage: PerPage = PER_PAGE.includes(Number(body?.per_page) as PerPage) ? Number(body?.per_page) as PerPage : body?.kind === "cards" ? 2 : 1;
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string").slice(0, 300) : [];
    if ((kind !== "labels" && kind !== "list") || !ids.length) return json({ error: "Choose the papers first." }, 400);
    let origin = "";
    try { const u = new URL(String(body?.origin || "")); if (u.protocol === "http:" || u.protocol === "https:") origin = u.origin; } catch { /* none */ }

    const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data, error } = await user.rpc("print_room_papers", { p_tool_ids: ids });
    if (error) return json({ error: error.message }, 403);
    // The candidate's tool first, then the guide, then the checklists.
    const ORDER = ["CANDIDATE_TOOL", "ASSESSOR_GUIDE", "CHECKLIST"];
    const papers = ((data || []) as Paper[]).map((p) => ({ ...p, files: (p.files || []).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)) }));
    if (!papers.length) return json({ error: "None of those papers is in the print room." }, 404);
    const pdf = kind === "labels" ? await labels(papers, origin, perPage) : await list(papers);
    pdf.setTitle(kind === "labels" ? "Envelope labels" : "Print list");
    pdf.setProducer(SYSTEM_SHORT);
    const bytes = await pdf.save();
    return new Response(bytes, { headers: { ...corsHeaders, "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${kind === "labels" ? "envelope-labels" : "print-list"}.pdf"` } });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
