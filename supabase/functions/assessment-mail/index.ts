// Sends the validation emails queued in assessment_mail_outbox:
//   RETURNED: one email per returned paper (decision, comments, action plan, due date)
//   PASSED:   one summary of the papers that passed and went to the HOD
//   PRINTED:  the paper is printed, sealed and stored: when and where to collect it
//   SCHEDULE: the training session's formative schedule was published (all staff)
//   ROUND:    a round is near: download the department timetable, check your days
//   TIMETABLE: the department's timetable for a round came out after that reminder
// Before sending, it queues the reminders of rounds that are now near
// (queue_round_reminders, once per round).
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
type Row = { id: string; to_user: string; kind: "RETURNED" | "PASSED" | "PRINTED" | "SCHEDULE" | "ROUND" | "TIMETABLE"; payload: Record<string, any>; attempts: number }; // deno-lint-ignore-line no-explicit-any

const day = (iso: string | null | undefined) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
const weekday = (iso: string | null | undefined) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : "";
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
  const timetablesLink = `${portalUrl()}/assessments/timetables`;
  const timetablesButton = (label: string) =>
    `<p><a href="${esc(timetablesLink)}" style="display:inline-block;background:#0f4c81;color:#fff;text-decoration:none;padding:8px 14px;border-radius:6px">${esc(label)}</a></p>`;
  if (row.kind === "SCHEDULE") {
    const rounds: { round: string; starts_on: string; ends_on: string }[] = Array.isArray(p.rounds) ? p.rounds : [];
    const lines = rounds.map((r) => `${r.round}: ${weekday(r.starts_on)} to ${weekday(r.ends_on)}`);
    const title = p.again ? "Formative schedule updated" : "Formative assessment schedule";
    const due = p.papers_due_on ? `Prepare and submit all your formative papers by ${day(p.papers_due_on)}, so they are validated, approved and stored before their round.` : "";
    const html = layout(title, `${hello}
<p>The formative assessment schedule for ${esc(String(p.title || "this training session"))} has been ${p.again ? "updated" : "published"}:</p>
${list(lines)}
${due ? `<p>${esc(due)}</p>` : ""}
<p>A paper's round is its number: FT1, FO1 and FP1 are Formative 1. Before each round your department's timetable shows the day for each paper.${p.memo ? " The approved schedule memo is on the portal." : ""}</p>
${timetablesButton("Open the schedule")}`);
    const text = [`Dear ${name || "colleague"},`, "", `Formative assessment schedule${p.again ? " (updated)" : ""}:`, ...lines.map((l) => `- ${l}`),
      ...(due ? ["", due] : []), "", timetablesLink].join("\n");
    return { subject: title, html, text };
  }
  if (row.kind === "ROUND") {
    const papers: { label: string; status: string }[] = Array.isArray(p.papers) ? p.papers : [];
    const depts: { department: string; ready: boolean }[] = Array.isArray(p.departments) ? p.departments : [];
    const ready = depts.length > 0 && depts.every((d) => d.ready);
    const title = `${p.round} starts ${weekday(p.starts_on)}`;
    const what = !p.timetables ? "Your HOD will tell you the day for each of your papers."
      : ready ? "Download your department's timetable and check the day for each of your papers. If a paper is missing from it, contact your HOD."
      : "Your department's timetable is not out yet. You will be told when it is; meanwhile ask your HOD for the day of each paper.";
    const html = layout(title, `${hello}
<p><b>${esc(String(p.round))}</b> runs from ${esc(weekday(p.starts_on))} to ${esc(weekday(p.ends_on))}.</p>
<p>${esc(what)}</p>
${papers.length ? `<p style="margin-bottom:0"><b>Your papers in this round</b></p>${list(papers.map((x) => `${x.label}: ${x.status}`))}` : ""}
<p>Printed papers are collected from the Assessment Officer on the day.</p>
${timetablesButton(ready ? "Download the timetable" : "Open the timetables")}`);
    const text = [`Dear ${name || "colleague"},`, "", `${p.round} runs from ${weekday(p.starts_on)} to ${weekday(p.ends_on)}.`, "", what,
      ...(papers.length ? ["", "Your papers in this round:", ...papers.map((x) => `- ${x.label}: ${x.status}`)] : []), "", timetablesLink].join("\n");
    return { subject: title, html, text };
  }
  if (row.kind === "TIMETABLE") {
    const title = `${p.round} timetable for ${p.department} is ${p.replaced ? "updated" : "out"}`;
    const what = "Download it and check the day for each of your papers. If a paper is missing from it, contact your HOD.";
    const html = layout(title, `${hello}
<p>The <b>${esc(String(p.round))}</b> timetable for ${esc(String(p.department))} is ${p.replaced ? "updated" : "out"}. ${esc(String(p.round))} runs from ${esc(weekday(p.starts_on))} to ${esc(weekday(p.ends_on))}.</p>
<p>${esc(what)}</p>${timetablesButton("Download the timetable")}`);
    const text = [`Dear ${name || "colleague"},`, "", `The ${p.round} timetable for ${p.department} is ${p.replaced ? "updated" : "out"}.`, what, timetablesLink].join("\n");
    return { subject: title, html, text };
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

  // Reminders of rounds that are now near (once per round): their notifications go out
  // even when email is not set up.
  const { error: remindError } = await admin.rpc("queue_round_reminders");
  if (remindError) console.error("queue_round_reminders:", remindError.message);

  // Without email set up, leave everything queued for when it is.
  if (!mailConfigured()) return json({ sent: 0, skipped: 0, failed: 0, waiting: "email is not set up" });

  const { data: rows, error } = await admin.from("assessment_mail_outbox")
    .select("id, to_user, kind, payload, attempts").is("sent_at", null).lt("attempts", MAX_ATTEMPTS)
    .order("created_at").limit(40); // a schedule email goes to all staff: the rest go on the next run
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
