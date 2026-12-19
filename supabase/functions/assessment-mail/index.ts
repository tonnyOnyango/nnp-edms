// Sends the validation emails queued in assessment_mail_outbox:
//   RETURNED: one email per returned paper (decision, comments, action plan, due date)
//   PASSED:   one summary of the papers that passed and went to the HOD
//   PRINTED:  the paper is printed, sealed and stored: when and where to collect it
// Called by the app after a sitting is finalised or minor corrections are
// checked (any signed-in user may ask: it only sends what is queued). An email
// that failed is tried again on later calls, up to five times.

import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { esc, layout, mailConfigured, portalUrl, sendMail } from "../_shared/mail.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (p: unknown, s = 200) => new Response(JSON.stringify(p), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const MAX_ATTEMPTS = 5;

type Paper = { tool: string; unit_code: string; unit_name: string | null; class_code: string };
type Row = { id: string; to_user: string; kind: "RETURNED" | "PASSED" | "PRINTED"; payload: Record<string, any>; attempts: number }; // deno-lint-ignore-line no-explicit-any

const day = (iso: string | null | undefined) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
const paperLine = (p: Paper) => `${p.tool} · ${p.unit_code}${p.unit_name ? ` ${p.unit_name}` : ""} · Class ${p.class_code}`;
const list = (items: string[], ordered = false) =>
  items.length ? `<${ordered ? "ol" : "ul"} style="margin:4px 0 12px;padding-left:20px">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</${ordered ? "ol" : "ul"}>` : "";

/** hodStep: where a passed paper goes, in the administrator's words ("the HOD to recommend"). */
function compose(row: Row, name: string, hodStep = "the HOD to recommend") {
  const link = `${portalUrl()}/assessments/mine`;
  const p = row.payload;
  const hello = `<p>Dear ${esc(name || "colleague")},</p>`;
  const button = `<p><a href="${esc(link)}" style="display:inline-block;background:#0f4c81;color:#fff;text-decoration:none;padding:8px 14px;border-radius:6px">Open my assessments</a></p>`;
  if (row.kind === "RETURNED") {
    const paper = paperLine(p as Paper);
    const kind = p.decision === "MINOR" ? "minor" : "significant";
    const title = p.returned_by ? `${p.tool} sent back by ${p.returned_by}`
      : p.again ? `${p.tool} returned again` : `${p.tool} returned by the validation committee`;
    const comments: string[] = Array.isArray(p.comments) ? p.comments : [];
    const actions: string[] = Array.isArray(p.actions) ? p.actions : [];
    const next = p.decision === "MINOR"
      ? "Correct the paper and submit it again. The Chair or Secretary will check the corrections; no new sitting is needed."
      : "Rework the paper and submit it again. The committee will validate it again at its next sitting.";
    const html = layout(title, `${hello}
<p>${p.returned_by ? `After validation, ${esc(p.returned_by)} sent back` : p.again ? "The Chair or Secretary checked your corrections to" : `The validation committee met on ${esc(day(p.held_on))} and reviewed`} <b>${esc(paper)}</b>.
${p.returned_by ? "It needs correcting and will be validated again in full." : `It needs a <b>${kind} change</b>${p.due_on ? `, to be done by <b>${esc(day(p.due_on))}</b>` : ""}.`}</p>
${comments.length ? `<p style="margin-bottom:0"><b>${p.returned_by ? "Reason" : p.again ? "Still to correct" : "Comments"}</b></p>${list(comments)}` : ""}
${actions.length ? `<p style="margin-bottom:0"><b>Action plan</b></p>${list(actions, true)}` : ""}
<p>${esc(next)} The validation report is available on the paper.</p>${button}`);
    const text = [`Dear ${name || "colleague"},`, "", `${paper}: ${kind} change${p.due_on ? `, due ${day(p.due_on)}` : ""}.`,
      ...(comments.length ? ["", p.again ? "Still to correct:" : "Comments:", ...comments.map((c) => `- ${c}`)] : []),
      ...(actions.length ? ["", "Action plan:", ...actions.map((a, i) => `${i + 1}. ${a}`)] : []),
      "", next, link].join("\n");
    return { subject: `${title}: ${p.unit_code}`, html, text };
  }
  if (row.kind === "PRINTED") {
    const paper = paperLine(p as Paper);
    const office = String(p.office || "Assessment Officer");
    const when = p.administer_on
      ? new Date(`${String(p.administer_on).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
      : "";
    const title = `${p.tool} printed and ready for collection`;
    const collect = `Collect it from the ${office}${p.location ? ` (stored: ${p.location})` : ""} on the day of the assessment${when ? `, ${when}` : ""}.`;
    const html = layout(title, `${hello}
<p><b>${esc(paper)}</b> has been printed, sealed and stored by the ${esc(office)}.</p>
<p>${esc(collect)}</p>
<p>When it is handed to you, confirm in the portal that you received it.</p>${button}`);
    const text = [`Dear ${name || "colleague"},`, "", `${paper} has been printed, sealed and stored by the ${office}.`, "", collect,
      "When it is handed to you, confirm that you received it.", link].join("\n");
    return { subject: `${title}: ${p.unit_code}`, html, text };
  }
  const papers: Paper[] = Array.isArray(p.papers) ? p.papers : [];
  const n = papers.length;
  const title = `${n} paper${n === 1 ? "" : "s"} passed validation`;
  const intro = p.corrections
    ? `Your corrections were accepted. This paper passed validation and has gone to ${hodStep}:`
    : `The validation committee met on ${day(p.held_on)}. These papers passed validation and have gone to ${hodStep}:`;
  const html = layout(title, `${hello}<p>${esc(intro)}</p>${list(papers.map(paperLine))}<p>No action is needed from you. The validation reports are available on each paper.</p>${button}`);
  const text = [`Dear ${name || "colleague"},`, "", intro, ...papers.map((x) => `- ${paperLine(x)}`), "", "No action is needed from you.", link].join("\n");
  return { subject: title, html, text };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Either the scheduled task or any signed-in user.
  const cronSecret = Deno.env.get("CRON_SECRET");
  const byCron = !!cronSecret && req.headers.get("x-cron-secret") === cronSecret;
  if (!byCron) {
    const auth = req.headers.get("Authorization") || "";
    const { data, error } = await admin.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (error || !data.user) return json({ error: "Sign in first." }, 401);
  }

  // Without email set up, leave everything queued for when it is.
  if (!mailConfigured()) return json({ sent: 0, skipped: 0, failed: 0, waiting: "email is not set up" });

  const { data: rows, error } = await admin.from("assessment_mail_outbox")
    .select("id, to_user, kind, payload, attempts").is("sent_at", null).lt("attempts", MAX_ATTEMPTS)
    .order("created_at").limit(100);
  if (error) return json({ error: error.message }, 500);

  // The HOD's step in the administrator's words (assessment_settings.wording).
  const { data: settings } = await admin.from("assessment_settings").select("wording").eq("id", 1).maybeSingle();
  const hod = settings?.wording?.HOD || {};
  const hodStep = `the ${String(hod.office || "").trim() || "HOD"} to ${(String(hod.verb || "").trim() || "Recommend").toLowerCase()}`;

  const result = { sent: 0, skipped: 0, failed: 0 };
  for (const row of (rows || []) as Row[]) {
    // Claim the row so two callers never send the same email.
    const { data: claimed } = await admin.from("assessment_mail_outbox")
      .update({ attempts: row.attempts + 1 }).eq("id", row.id).eq("attempts", row.attempts).is("sent_at", null).select("id");
    if (!claimed?.length) continue;
    const { data: person } = await admin.from("profiles").select("full_name, email").eq("user_id", row.to_user).maybeSingle();
    const m = compose(row, person?.full_name || "", hodStep);
    const r = await sendMail({ to: person?.email || "", ...m });
    if (r.ok || r.skipped === "demo address" || r.skipped === "no address") {
      await admin.from("assessment_mail_outbox").update({ sent_at: new Date().toISOString(), error: r.ok ? null : r.skipped }).eq("id", row.id);
      if (r.ok) result.sent++; else result.skipped++;
    } else {
      await admin.from("assessment_mail_outbox").update({ error: r.error || r.skipped || "not sent" }).eq("id", row.id);
      result.failed++;
    }
  }
  return json(result);
});
