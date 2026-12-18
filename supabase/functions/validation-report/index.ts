// The validation report of one paper (PDF), after the CDACC validation report
// (or the template the administrator set, as the review kept it):
//   A1 details, A2 panel, A3 documents availed, A4 quality of the tool,
//   checklist Parts A and B, B comments, C decision, D action plan,
//   then the follow-up check (minor changes) and the panel's sign-off:
//   names and signatures, no stamp.
// Anyone who may read the review (committee, HOD, administrator, and the
// trainer once the sitting is final) may download it; row-level security on
// validation_reviews decides. Everything else is read with the service role,
// because members can't read each other's signatures.

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "npm:pdf-lib@1.17.1";
import { institutionLogoJpeg } from "../_shared/brandLogo.ts";
import { SYSTEM_SHORT } from "../_shared/systemName.ts";
import {
  decisionLabel, itemNumber, resolveTemplate, toReviewData,
} from "../_shared/validation.ts";

// The words for each approval step (assessment_settings.wording), as in src/lib/wording.ts.
type Stage = "HOD" | "IQA" | "DP";
const DEFAULT_WORDING: Record<Stage, { office: string; verb: string; done: string }> = {
  HOD: { office: "HOD", verb: "Recommend", done: "Recommended" },
  IQA: { office: "IQAO", verb: "Verify", done: "Verified" },
  DP: { office: "Deputy Principal", verb: "Approve", done: "Approved" },
};
// deno-lint-ignore no-explicit-any
const resolveWording = (w: any) => Object.fromEntries((Object.keys(DEFAULT_WORDING) as Stage[]).map((k) => [k, {
  office: String(w?.[k]?.office || "").trim() || DEFAULT_WORDING[k].office,
  verb: String(w?.[k]?.verb || "").trim() || DEFAULT_WORDING[k].verb,
  done: String(w?.[k]?.done || "").trim() || DEFAULT_WORDING[k].done,
}])) as typeof DEFAULT_WORDING;

const INSTITUTION_NAME = Deno.env.get("INSTITUTION_NAME") || "The Nyamira National Polytechnic";
const json = (p: unknown, s = 200) => new Response(JSON.stringify(p), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const ROLE: Record<string, string> = { CHAIR: "Chair", SECRETARY: "Secretary", MEMBER: "Member" };
const CATEGORY: Record<string, string> = { WRITTEN: "Written", PRACTICAL: "Practical", ORAL: "Oral", ORAL_PRACTICAL: "Oral and practical" };

const W = 595.28, H = 841.89, M = 48;
const INK = rgb(0.12, 0.16, 0.2), MUTED = rgb(0.4, 0.45, 0.5), LINE = rgb(0.75, 0.78, 0.82), HEAD = rgb(0.06, 0.3, 0.5), SHADE = rgb(0.93, 0.95, 0.97);

const day = (iso: string | null | undefined) =>
  iso ? new Date(String(iso).length === 10 ? `${iso}T00:00:00Z` : String(iso)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Nairobi" }) : "";
// The standard fonts only know Windows-1252: replace anything else.
const clean = (s: unknown) => String(s ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...")
  .replace(/[\r\t]/g, " ").replace(/[^\n\x20-\x7E\xA0-\xFF]/g, "?");

class Doc {
  pdf!: PDFDocument; page!: PDFPage; y = 0; regular!: PDFFont; bold!: PDFFont;
  static async create() {
    const d = new Doc();
    d.pdf = await PDFDocument.create();
    d.regular = await d.pdf.embedFont(StandardFonts.Helvetica);
    d.bold = await d.pdf.embedFont(StandardFonts.HelveticaBold);
    d.newPage();
    return d;
  }
  newPage() { this.page = this.pdf.addPage([W, H]); this.y = H - M; }
  need(h: number) { if (this.y - h < M + 20) this.newPage(); }
  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const out: string[] = [];
    for (const para of clean(text).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
        if (line) out.push(line);
        line = word;
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut)); line = line.slice(cut);
        }
      }
      out.push(line);
    }
    return out;
  }
  text(text: string, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; width?: number; gap?: number } = {}) {
    const size = o.size ?? 9.5, font = o.bold ? this.bold : this.regular, x = o.x ?? M, width = o.width ?? W - 2 * M;
    for (const l of this.wrap(text, font, size, width)) {
      this.need(size + 3);
      this.page.drawText(l, { x, y: this.y - size, size, font, color: o.color ?? INK });
      this.y -= size + 3;
    }
    this.y -= o.gap ?? 2;
  }
  heading(t: string) {
    // Keep a heading with its table's header and first row.
    this.need(80);
    this.y -= 8;
    this.page.drawRectangle({ x: M, y: this.y - 16, width: W - 2 * M, height: 16, color: SHADE });
    this.page.drawText(clean(t), { x: M + 5, y: this.y - 12, size: 10, font: this.bold, color: HEAD });
    this.y -= 22;
  }
  /** A bordered table; widths are fractions of the page width. */
  table(cols: { label: string; w: number }[], rows: (string | { image: PDFImage } | null)[][], o: { size?: number; header?: boolean; minRow?: number } = {}) {
    const size = o.size ?? 9, total = W - 2 * M, pad = 4;
    const widths = cols.map((c) => c.w * total);
    const drawRow = (cells: (string | { image: PDFImage } | null)[], isHead: boolean) => {
      const lines = cells.map((c, i) => (typeof c === "string" ? this.wrap(c, isHead ? this.bold : this.regular, size, widths[i] - 2 * pad) : []));
      const h = Math.max(o.minRow && !isHead ? o.minRow : 0, ...lines.map((l) => l.length * (size + 2.5) + 2 * pad));
      this.need(h);
      let x = M;
      cells.forEach((c, i) => {
        if (isHead) this.page.drawRectangle({ x, y: this.y - h, width: widths[i], height: h, color: SHADE });
        this.page.drawRectangle({ x, y: this.y - h, width: widths[i], height: h, borderColor: LINE, borderWidth: 0.6 });
        if (c && typeof c === "object") {
          const img = c.image, maxW = widths[i] - 2 * pad, maxH = h - 2 * pad;
          const s = Math.min(maxW / img.width, maxH / img.height, 1);
          this.page.drawImage(img, { x: x + pad, y: this.y - h + pad + (maxH - img.height * s) / 2, width: img.width * s, height: img.height * s });
        } else {
          lines[i].forEach((l, j) => this.page.drawText(l, {
            x: x + pad, y: this.y - pad - size - j * (size + 2.5), size, font: isHead ? this.bold : this.regular, color: INK,
          }));
        }
        x += widths[i];
      });
      this.y -= h;
    };
    if (o.header !== false) { this.need(50); drawRow(cols.map((c) => c.label), true); }
    for (const r of rows) drawRow(r, false);
    this.y -= 6;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Sign in first." }, 401);
    const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { reviewId } = await req.json().catch(() => ({}));
    if (!reviewId || typeof reviewId !== "string") return json({ error: "Which report?" }, 400);

    // May the caller read this review? (Row-level security answers.)
    const { data: allowed } = await user.from("validation_reviews").select("id").eq("id", reviewId).maybeSingle();
    if (!allowed) return json({ error: "You can't see this report." }, 403);

    const { data: r, error } = await admin.from("validation_reviews").select("*").eq("id", reviewId).single();
    if (error || !r) return json({ error: "Report not found." }, 404);
    const [{ data: s }, { data: t }, { data: members }, { data: followups }, { data: endorsements }, { data: settings }] = await Promise.all([
      admin.from("validation_sittings").select("*, committee:validation_committees(name)").eq("id", r.sitting_id).single(),
      admin.from("assessment_tools").select("*").eq("id", r.tool_id).single(),
      admin.from("validation_sitting_members").select("*").eq("sitting_id", r.sitting_id),
      admin.from("validation_followups").select("*").eq("review_id", r.id).order("checked_at"),
      admin.from("assessment_endorsements").select("*").eq("review_id", r.id).order("acted_at"),
      admin.from("assessment_settings").select("wording").eq("id", 1).maybeSingle(),
    ]);
    // Correction rounds that answer this review, and the review this one re-checks.
    const [{ data: rounds }, { data: prevReview }] = await Promise.all([
      admin.from("assessment_corrections").select("*").in("review_id", [r.id, r.previous_review_id].filter(Boolean)).order("round"),
      r.previous_review_id
        ? admin.from("validation_reviews").select("id, sitting:validation_sittings(held_on)").eq("id", r.previous_review_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (!s || !t) return json({ error: "Report not found." }, 404);
    const { data: trainer } = await admin.from("profiles").select("full_name").eq("user_id", t.trainer_id).maybeSingle();
    const order = (role: string) => (role === "CHAIR" ? 0 : role === "SECRETARY" ? 1 : 2);
    const panel = (members || []).sort((a, b) => order(a.role) - order(b.role) || a.full_name.localeCompare(b.full_name));
    // The template the review was filled in with (none kept: the built-in one).
    const tpl = resolveTemplate(r.template);
    const v = toReviewData(r, tpl);
    const words = resolveWording(settings?.wording);
    const hodStep = `the ${words.HOD.office} to ${words.HOD.verb.toLowerCase()}`;
    const trainerName = trainer?.full_name || "the trainer";

    const d = await Doc.create();
    // Letterhead
    try {
      const logo = await d.pdf.embedJpg(institutionLogoJpeg());
      const lh = 56, lw = (logo.width / logo.height) * lh;
      d.page.drawImage(logo, { x: (W - lw) / 2, y: d.y - lh, width: lw, height: lh });
      d.y -= lh + 6;
    } catch { /* no logo */ }
    const centre = (txt: string, size: number, bold = true, color = INK) => {
      const f = bold ? d.bold : d.regular, c = clean(txt);
      d.page.drawText(c, { x: (W - f.widthOfTextAtSize(c, size)) / 2, y: d.y - size, size, font: f, color });
      d.y -= size + 5;
    };
    centre(INSTITUTION_NAME.toUpperCase(), 13);
    centre(`${s.department}`, 10, false, MUTED);
    centre(tpl.title.toUpperCase(), 12, true, HEAD);
    if (s.status !== "FINAL") centre("DRAFT: not yet confirmed by every member present", 9, true, rgb(0.7, 0.1, 0.1));
    d.y -= 4;

    d.heading(tpl.sections.details);
    d.table([{ label: "", w: 0.3 }, { label: "", w: 0.7 }], [
      ["Institution", INSTITUTION_NAME],
      ["Date of validation", day(s.held_on)],
      ["Venue", s.venue],
      ["Qualification level", t.level ? `Level ${t.level}` : "Not set"],
      ["Unit of competency", `${t.unit_code}${t.unit_name ? ` - ${t.unit_name}` : ""}`],
      ["Assessment", `${t.code}${t.number} (${CATEGORY[t.category] || t.category})${t.covers ? ` - ${t.covers}` : ""}`],
      ["Class and candidates", `${t.class_code} - ${t.candidates} candidates`],
      ["Prepared by", trainerName],
      ["Validation committee", s.committee?.name || ""],
    ], { header: false });

    // A corrected paper: the items flagged last time, checked again.
    const flagged = (r.flagged || null) as { documents?: string[]; checklist?: string[]; dimensions?: string[] } | null;
    if (flagged && ((flagged.documents?.length ?? 0) + (flagged.checklist?.length ?? 0) + (flagged.dimensions?.length ?? 0)) > 0) {
      const held = (prevReview as { sitting?: { held_on?: string } } | null)?.sitting?.held_on;
      d.heading(`Corrections checked${t.correction_round ? ` (correction ${t.correction_round})` : ""}`);
      d.text(`This paper was returned${held ? ` at the sitting of ${day(held)}` : ""}. The items below were answered No or Not met then and were checked again; the other answers were carried over.`, { color: MUTED });
      const now = (x: boolean | undefined, yes: string, no: string) => (x === undefined ? "-" : x ? yes : no);
      const rows: string[][] = [];
      for (const k of flagged.documents || []) {
        const doc = tpl.documents.find((x) => x.key === k);
        rows.push([doc?.label || k, "Not availed", now(v.documents[k], "Corrected", "Not corrected")]);
      }
      tpl.parts.forEach((part, pi) => part.items.forEach((c, ci) => {
        if ((flagged.checklist || []).includes(c.key)) rows.push([`${itemNumber(pi, ci)} ${c.text}`, "No", now(v.checklist[c.key], "Corrected", "Not corrected")]);
      }));
      for (const k of flagged.dimensions || []) {
        const dim = tpl.dimensions.find((x) => x.key === k);
        rows.push([dim?.label || k, "Not met", now(v.dimensions[k], "Corrected", "Not corrected")]);
      }
      d.table([{ label: "Item", w: 0.6 }, { label: "Last time", w: 0.18 }, { label: "Now", w: 0.22 }], rows);
    }

    d.heading(tpl.sections.panel);
    d.table([{ label: "Name", w: 0.36 }, { label: "Designation", w: 0.18 }, { label: "Contact", w: 0.32 }, { label: "Attendance", w: 0.14 }],
      panel.map((m) => [m.full_name, ROLE[m.role] || m.role, m.email || "", m.present ? "Present" : "Absent"]));

    d.heading(tpl.sections.documents);
    d.table([{ label: "Document", w: 0.82 }, { label: "Availed", w: 0.18 }],
      tpl.documents.map((x) => [x.label, v.documents[x.key] === undefined ? "-" : v.documents[x.key] ? "Yes" : "No"]));

    if (tpl.dimensions.length) {
      d.heading(tpl.sections.quality);
      d.table([{ label: "Principle", w: 0.2 }, { label: "Finding", w: 0.14 }, { label: "Remark", w: 0.66 }],
      tpl.dimensions.map((x) => [x.label, v.dimensions[x.key] === undefined ? "-" : v.dimensions[x.key] ? "Met" : "Not met",
        v.dimensions[x.key] === undefined ? "" : v.dimensions[x.key] ? x.met : x.notMet]));
    }

    tpl.parts.forEach((part, pi) => {
      if (!part.items.length) return;
      d.heading(`${tpl.sections.checklist}${part.title ? ` ${part.title}` : ""}`);
      d.table([{ label: "No.", w: 0.08 }, { label: "Criterion", w: 0.76 }, { label: "Yes / No", w: 0.16 }],
        part.items.map((c, ci) => [itemNumber(pi, ci), c.text, v.checklist[c.key] === undefined ? "-" : v.checklist[c.key] ? "Yes" : "No"]));
    });

    d.heading(tpl.sections.comments);
    if (v.comments.length) v.comments.forEach((c, i) => d.text(`${i + 1}. ${c}`, { x: M + 4, width: W - 2 * M - 8 }));
    else d.text("None.", { color: MUTED });
    if (v.marked_copy_name) d.text(`A marked copy of the paper (${v.marked_copy_name}) is attached to the paper in the system.`, { color: MUTED });

    d.heading(tpl.sections.decision);
    d.table([{ label: "", w: 0.3 }, { label: "", w: 0.7 }], [
      ["Decision", decisionLabel(v.decision)],
      ["Person responsible", v.decision && v.decision !== "NO_CHANGE" ? trainerName : "-"],
      ["Due date", v.due_on ? day(v.due_on) : "-"],
      ["Next step", v.decision === "NO_CHANGE" ? `Passed validation; forwarded to ${hodStep}.`
        : v.decision === "MINOR" ? `Trainer corrects; the Chair or Secretary checks the corrections and forwards them to ${hodStep}.`
        : v.decision === "SIGNIFICANT" ? "Trainer reworks; validated again in full at a sitting." : "-"],
    ], { header: false });

    if (v.actions.length) {
      d.heading(tpl.sections.actions);
      d.table([{ label: "No.", w: 0.08 }, { label: "Action", w: 0.56 }, { label: "Responsible", w: 0.18 }, { label: "Due", w: 0.18 }],
        v.actions.map((a, i) => [String(i + 1), a, trainerName, v.due_on ? day(v.due_on) : ""]));
    }

    // What the trainer did about it: each item ticked, with any note.
    if (rounds?.length) {
      d.heading("Corrections by the trainer");
      const OUTCOME: Record<string, string> = { PASSED: "Accepted", RETURNED: "Returned again" };
      for (const c of rounds) {
        const items = (Array.isArray(c.items) ? c.items : []) as { action: string; done?: boolean; note?: string | null }[];
        d.text(`Correction ${c.round}: ${c.resubmitted_at ? `submitted again on ${day(c.resubmitted_at)}` : "not yet submitted again"}${c.outcome ? ` · ${OUTCOME[c.outcome] || c.outcome}` : ""}`, { color: MUTED });
        if (items.length) {
          d.table([{ label: "No.", w: 0.08 }, { label: "Correction", w: 0.5 }, { label: "Done", w: 0.1 }, { label: "Trainer's note", w: 0.32 }],
            items.map((i, n) => [String(n + 1), i.action, i.done ? "Yes" : "No", i.note || ""]));
        }
      }
    }

    if (followups?.length) {
      d.heading(tpl.sections.followup);
      const OUT: Record<string, string> = { PASSED: `Corrections accepted; forwarded to the ${words.HOD.office}`, RETURNED: "Returned to the trainer", FULL: "Sent for full re-validation" };
      d.table([{ label: "Date", w: 0.18 }, { label: "Checked by", w: 0.26 }, { label: "Outcome", w: 0.26 }, { label: "Note", w: 0.3 }],
        followups.map((f) => [day(f.checked_at), f.checked_by_name || "", OUT[f.outcome] || f.outcome, f.note || ""]));
    }

    if (endorsements?.length) {
      d.heading(tpl.sections.approvals);
      // With no DP step the IQAO's step is the last: it verifies and approves.
      const doneWord = (stage: Stage) => (stage === "IQA" && t.endorsed_at && !t.dp_endorsed_at
        ? `${words.IQA.done} and ${words.DP.done.toLowerCase()}` : (words[stage]?.done ?? stage));
      d.table([{ label: "Date", w: 0.18 }, { label: "Office", w: 0.24 }, { label: "Name", w: 0.22 }, { label: "Action", w: 0.36 }],
        endorsements.map((e) => [day(e.acted_at), words[e.stage as Stage]?.office || e.stage, e.acted_by_name || "",
          e.action === "ENDORSED" ? doneWord(e.stage as Stage) : `Sent back for full re-validation: ${e.reason || ""}`]));
    }

    // Sign-off: names and signatures of the members present (no stamp).
    d.heading(tpl.sections.signoff);
    const present = panel.filter((m) => m.present);
    const { data: profs } = await admin.from("profiles").select("user_id, signature_url").in("user_id", present.map((m) => m.user_id));
    const sigOf = new Map((profs || []).map((p) => [p.user_id, p.signature_url as string | null]));
    const rows: (string | { image: PDFImage } | null)[][] = [];
    for (const m of present) {
      let cell: string | { image: PDFImage } = m.confirmed_at ? `Confirmed in the system on ${day(m.confirmed_at)}` : "Not yet confirmed";
      const ref = sigOf.get(m.user_id);
      if (m.confirmed_at && ref) {
        try {
          const m2 = ref.match(/\/storage\/v1\/object\/(?:public\/|sign\/)?signatures\/(.+?)(?:\?|$)/);
          const path = m2 ? decodeURIComponent(m2[1]) : ref.replace(/^\/+/, "");
          const { data: blob } = await admin.storage.from("signatures").download(path);
          if (blob) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
            cell = { image: isPng ? await d.pdf.embedPng(bytes) : await d.pdf.embedJpg(bytes) };
          }
        } catch { /* keep the text */ }
      }
      rows.push([m.full_name, ROLE[m.role] || m.role, cell, m.confirmed_at ? day(m.confirmed_at) : ""]);
    }
    d.table([{ label: "Name", w: 0.32 }, { label: "Designation", w: 0.16 }, { label: "Signature", w: 0.32 }, { label: "Date", w: 0.2 }], rows, { minRow: 40 });

    // Footer on every page.
    const pages = d.pdf.getPages();
    const stamp = `Validation report - ${t.code}${t.number} ${t.unit_code} - generated ${day(new Date().toISOString())}`;
    pages.forEach((p, i) => {
      p.drawLine({ start: { x: M, y: M - 6 }, end: { x: W - M, y: M - 6 }, thickness: 0.5, color: LINE });
      p.drawText(clean(stamp), { x: M, y: M - 18, size: 7.5, font: d.regular, color: MUTED });
      const pg = `Page ${i + 1} of ${pages.length}`;
      p.drawText(pg, { x: W - M - d.regular.widthOfTextAtSize(pg, 7.5), y: M - 18, size: 7.5, font: d.regular, color: MUTED });
    });
    d.pdf.setTitle(`${tpl.title} ${t.code}${t.number} ${t.unit_code}`);
    d.pdf.setProducer(SYSTEM_SHORT);

    const bytes = await d.pdf.save();
    return new Response(bytes, { headers: { ...corsHeaders, "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="validation-report-${t.code}${t.number}-${String(t.unit_code).replace(/[^\w-]+/g, "_")}.pdf"` } });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
