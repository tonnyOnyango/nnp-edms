// Weekday morning summary email, run by the server's scheduled tasks.
//
// Quiet by design: each person gets at most ONE email a day, and only when
// something needs them:
//   - HOD: documents waiting for verification in the departments they head.
//   - IQAO: documents waiting for review and waiting to be archived.
//   - DP: documents waiting for approval.
//   - Escalation, inside the same email: documents past their target time at
//     the previous stage go to the next office (HOD stage -> IQAO;
//     IQAO review and archiving -> DP).
//   - Trainers: only when a document of theirs was rejected since the last
//     summary, listing everything they still need to correct.
//   - Formative assessments (formative_attention_for, per role held): papers
//     to correct or confirm, to recommend/verify/approve, to print or issue,
//     missing timetables, and validation sittings. Things to do only: drafts
//     and papers ready for collection (emailed when printed) are left out.
// Target times come from sla_targets (Efficiency page), else 48 hours.
// Demo accounts are never mailed and demo documents never reach real people.
//
// Calls: the scheduled task (x-cron-secret header) sends; a system admin may
// call it with { preview: true } to see who would get what, or
// { test: true } to receive a short test email.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.95.0";
import { esc, layout, mailConfigured, portalUrl, sendMail } from "../_shared/mail.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (p: unknown, s = 200) => new Response(JSON.stringify(p), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const DEFAULT_TARGET_H = 48;
const isDemoDept = (d: unknown) => String(d ?? "").trim() === "Demo";

type Doc = {
  id: string; status: string; department: string; trainer_id: string; document_type: string;
  unit_code: string | null; week_number: number | null; rejection_reason: string | null;
  submitted_at: string | null; hod_approved_at: string | null; iqa_reviewed_at: string | null;
  dp_approved_at: string | null; last_rejected_at: string | null; updated_at: string;
};
type Person = { id: string; name: string; email: string; department: string | null; roles: Set<string>; hodDepts: string[] };

/** Where a waiting document sits, since when, and who acts / who is told when late. */
const STAGES: Record<string, { stage: string; since: keyof Doc; office: string; next: string | null; label: string }> = {
  SUBMITTED:    { stage: "HOD",        since: "submitted_at",    office: "HOD", next: "IQA",          label: "verification by the HOD" },
  HOD_APPROVED: { stage: "IQA_REVIEW", since: "hod_approved_at", office: "IQA", next: "DP_ACADEMICS", label: "review by the IQAO" },
  IQA_REVIEWED: { stage: "DP",         since: "iqa_reviewed_at", office: "DP_ACADEMICS", next: null, label: "approval by the DP" },
  DP_APPROVED:  { stage: "IQA",        since: "dp_approved_at",  office: "IQA", next: "DP_ACADEMICS", label: "archiving by the IQAO" },
};

async function allRows<T>(q: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0);
const age = (h: number) => {
  const n = h >= 48 ? Math.floor(h / 24) : Math.max(1, Math.round(h));
  return `${n} ${h >= 48 ? "day" : "hour"}${n === 1 ? "" : "s"}`;
};
const what = (d: Doc) => [d.document_type, d.unit_code, d.week_number ? `week ${d.week_number}` : null].filter(Boolean).join(" · ");

async function loadPeople(db: SupabaseClient): Promise<Map<string, Person>> {
  const roles = await allRows<{ user_id: string; role: string }>(() => db.from("user_roles").select("user_id, role"));
  const profiles = await allRows<{ user_id: string; full_name: string | null; email: string | null; department: string | null; account_status: string | null }>(
    () => db.from("profiles").select("user_id, full_name, email, department, account_status"));
  const people = new Map<string, Person>();
  for (const p of profiles) {
    if (p.account_status && !["APPROVED", "ACTIVE"].includes(p.account_status.toUpperCase())) continue;
    people.set(p.user_id, { id: p.user_id, name: p.full_name || "colleague", email: p.email || "", department: p.department, roles: new Set(), hodDepts: [] });
  }
  for (const r of roles) people.get(r.user_id)?.roles.add(r.role);
  for (const p of people.values()) {
    if (!p.roles.has("HOD")) continue;
    const { data } = await db.rpc("hod_departments_of", { _user_id: p.id });
    p.hodDepts = Array.isArray(data) ? data : [];
  }
  return people;
}

interface Section { title: string; lines: string[]; late: number; paper?: boolean }

type Attention = { key: string; tone: string; title: string; detail: string; rows: { label: string; sub: string }[] };
// Left out: drafts, collection and round notices (they have their own emails), and late papers (home page only).
const QUIET = new Set(["drafts", "collect", "progress", "due", "late"]);

/** Formative work for one person, over every role they hold (TRAINER is everyone's). */
async function formativeSections(db: SupabaseClient, person: Person): Promise<Section[]> {
  const seen = new Set<string>();
  const out: Section[] = [];
  for (const role of new Set(["TRAINER", ...person.roles])) {
    const { data } = await db.rpc("formative_attention_for", { p_user: person.id, p_role: role });
    for (const it of (Array.isArray(data) ? data : []) as Attention[]) {
      if (it.tone !== "action" || QUIET.has(it.key) || it.key.startsWith("round-") || seen.has(it.key)) continue;
      seen.add(it.key);
      out.push({ title: it.title, lines: [it.detail, ...it.rows.map((r) => [r.label, r.sub].filter(Boolean).join(" · "))].filter(Boolean), late: 0, paper: true });
    }
  }
  return out;
}

function buildDigests(docs: Doc[], people: Map<string, Person>, targets: Map<string, number>, since: string) {
  const target = (stage: string, type: string) => targets.get(`${stage}|${type}`) ?? targets.get(`${stage}|`) ?? DEFAULT_TARGET_H;
  const waiting = docs.filter((d) => STAGES[d.status]).map((d) => {
    const s = STAGES[d.status];
    const h = hoursSince(d[s.since] as string | null);
    return { d, s, h, late: h > target(s.stage, d.document_type) };
  });
  const digests: { person: Person; sections: Section[] }[] = [];

  for (const person of people.values()) {
    const demo = isDemoDept(person.department);
    const mine = waiting.filter((w) => isDemoDept(w.d.department) === demo);
    const sections: Section[] = [];
    const own = (status: string, filter: (w: typeof mine[number]) => boolean, title: string) => {
      const list = mine.filter((w) => w.d.status === status && filter(w));
      if (!list.length) return;
      const late = list.filter((w) => w.late).length;
      const byDept = new Map<string, number>();
      list.forEach((w) => byDept.set(w.d.department, (byDept.get(w.d.department) || 0) + 1));
      sections.push({
        title: `${list.length} document${list.length === 1 ? "" : "s"} ${title}`,
        lines: [
          `Oldest waiting ${age(Math.max(...list.map((w) => w.h)))}${late ? `; ${late} past the target time` : ""}.`,
          ...(byDept.size > 1 ? Array.from(byDept).map(([dep, n]) => `${dep}: ${n}`) : []),
        ],
        late,
      });
    };
    if (person.roles.has("HOD") && person.hodDepts.length) own("SUBMITTED", (w) => person.hodDepts.includes(w.d.department), "waiting for your verification");
    if (person.roles.has("IQA")) { own("HOD_APPROVED", () => true, "waiting for your review"); own("DP_APPROVED", () => true, "waiting to be archived"); }
    if (person.roles.has("DP_ACADEMICS")) own("IQA_REVIEWED", () => true, "waiting for your approval");

    // Escalation: late documents at the stage before this office.
    for (const [status, s] of Object.entries(STAGES)) {
      if (!s.next || !person.roles.has(s.next)) continue;
      const late = mine.filter((w) => w.d.status === status && w.late);
      if (!late.length) continue;
      const byDept = new Map<string, { n: number; oldest: number }>();
      late.forEach((w) => { const c = byDept.get(w.d.department) || { n: 0, oldest: 0 }; c.n++; c.oldest = Math.max(c.oldest, w.h); byDept.set(w.d.department, c); });
      sections.push({
        title: `Past the target time, waiting for ${s.label}`,
        lines: Array.from(byDept).map(([dep, c]) => `${dep}: ${c.n} document${c.n === 1 ? "" : "s"}, oldest ${age(c.oldest)}`),
        late: late.length,
      });
    }

    // Trainers: rejected documents, only when something new was rejected.
    const rejected = docs.filter((d) => d.status === "REJECTED" && d.trainer_id === person.id);
    if (rejected.some((d) => (d.last_rejected_at || d.updated_at) > since)) {
      sections.push({
        title: `${rejected.length} of your document${rejected.length === 1 ? "" : "s"} to correct`,
        lines: rejected.slice(0, 10).map((d) => `${what(d)}${d.rejection_reason ? `: "${d.rejection_reason}"` : ""}`),
        late: 0,
      });
    }
    digests.push({ person, sections });
  }
  return digests;
}

function render(person: Person, sections: Section[]) {
  const link = portalUrl();
  const first = person.name.split(" ")[0];
  const html = layout("What needs your attention today", `
<p style="margin:0 0 14px">Good morning ${esc(first)},</p>
${sections.map((s) => `
<div style="border-left:3px solid ${s.late ? "#dc2626" : "#0f4c81"};padding:2px 0 2px 12px;margin:0 0 14px">
<p style="margin:0 0 4px;font-weight:bold">${esc(s.title)}</p>
${s.lines.map((l) => `<p style="margin:0;font-size:13px;color:#475569">${esc(l)}</p>`).join("")}
</div>`).join("")}
${link ? `<p style="margin:18px 0 0"><a href="${esc(link)}" style="background:#0f4c81;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;display:inline-block">Open the portal</a></p>` : ""}
<p style="margin:16px 0 0;font-size:12px;color:#64748b">You get this summary on weekday mornings only when something is waiting for you.</p>`);
  const text = [`Good morning ${first},`, "", ...sections.flatMap((s) => [s.title, ...s.lines.map((l) => `  - ${l}`), ""]),
    link ? `Open the portal: ${link}` : "", "", "You get this summary on weekday mornings only when something is waiting for you."].join("\n");
  const docs = sections.filter((s) => !s.paper);
  const total = docs.reduce((n, s) => n + (Number(s.title.match(/^\d+/)?.[0]) || 0), 0);
  const subject = docs.length === sections.length
    ? (total ? `${total} document${total === 1 ? " needs" : "s need"} your attention` : "Documents past their target time")
    : docs.length ? "What needs your attention today" : "Formative assessments: what needs your attention";
  return { subject, html, text };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({})) as { preview?: boolean; test?: boolean; force?: boolean };

  // Who is calling: the scheduled task, or a signed-in system admin.
  const cronSecret = Deno.env.get("CRON_SECRET");
  const fromCron = !!cronSecret && req.headers.get("x-cron-secret") === cronSecret;
  let caller: { id: string; email: string; demo: boolean } | null = null;
  if (!fromCron) {
    const auth = req.headers.get("Authorization") || "";
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await user.auth.getUser();
    if (!u?.user) return json({ error: "Forbidden" }, 403);
    const { data: isSuper } = await db.rpc("has_role", { _user_id: u.user.id, _role: "SUPER_ADMIN" });
    if (!isSuper) return json({ error: "Only a system admin can do this" }, 403);
    const { data: demo } = await db.rpc("is_demo_user", { _user_id: u.user.id });
    caller = { id: u.user.id, email: u.user.email || "", demo: !!demo };
    if (!body.preview && !body.test) return json({ error: "Choose preview or test" }, 400);
  }

  if (body.test && caller) {
    const r = await sendMail({
      to: caller.email,
      subject: "Test email from the document management system",
      html: layout("Email is working", `<p>This test was sent from the portal's own mailbox. Daily summaries and rejection notices will arrive the same way.</p>`),
      text: "Email is working. Daily summaries and rejection notices will arrive the same way.",
    });
    return json({ to: caller.email, ...r, configured: mailConfigured() });
  }

  try {
    // Last summary run (for "rejected since"), and once-a-day protection.
    const { data: last } = await db.from("audit_logs").select("created_at")
      .eq("action", "DAILY_DIGEST_SENT").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const since = last?.created_at || new Date(Date.now() - 24 * 36e5).toISOString();
    if (fromCron && !body.force && last && hoursSince(last.created_at) < 18) {
      return json({ skipped: "Already sent today" });
    }

    const docs = await allRows<Doc>(() => db.from("documents")
      .select("id, status, department, trainer_id, document_type, unit_code, week_number, rejection_reason, submitted_at, hod_approved_at, iqa_reviewed_at, dp_approved_at, last_rejected_at, updated_at")
      .in("status", ["SUBMITTED", "HOD_APPROVED", "IQA_REVIEWED", "DP_APPROVED", "REJECTED"]).order("id"));
    const { data: sla } = await db.from("sla_targets").select("stage, document_type, target_hours");
    const targets = new Map<string, number>((sla || []).map((s: { stage: string; document_type: string | null; target_hours: number }) => [`${s.stage}|${s.document_type ?? ""}`, Number(s.target_hours)]));
    const people = await loadPeople(db);
    const digests = buildDigests(docs, people, targets, since);
    for (const d of digests) d.sections.push(...await formativeSections(db, d.person));
    const waiting = digests.filter((d) => d.sections.length);

    if (body.preview) {
      return json({
        configured: mailConfigured(),
        // The demo admin sees demo people only.
        recipients: waiting.filter(({ person }) => !caller?.demo || isDemoDept(person.department)).map(({ person, sections }) => ({
          name: person.name, email: person.email, demo: isDemoDept(person.department),
          subject: render(person, sections).subject, sections,
        })),
      });
    }

    const results: { email: string; ok: boolean; skipped?: string; error?: string }[] = [];
    for (const { person, sections } of waiting) {
      if (isDemoDept(person.department)) { results.push({ email: person.email, ok: false, skipped: "demo account" }); continue; }
      const m = render(person, sections);
      results.push({ email: person.email, ...(await sendMail({ to: person.email, ...m })) });
    }
    const sent = results.filter((r) => r.ok).length;
    await db.from("audit_logs").insert({
      action: "DAILY_DIGEST_SENT",
      performed_by: null,
      details: { sent, skipped: results.filter((r) => r.skipped).length, failed: results.filter((r) => r.error).map((r) => ({ email: r.email, error: r.error })) },
    });
    return json({ sent, results });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
