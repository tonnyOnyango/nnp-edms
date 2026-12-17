// Bulk approval queue.
//
// The approver queues documents; the server signs and stamps them one by one
// in the background, so the approver can close the tab. Each document goes
// through exactly the same steps as approving it on screen, performed AS the
// approver: a short-lived token for their account is made here, so every
// database rule and check that applies to them still applies.
//
// POST (signed in) { action: "queue", status, docIds, label? }  -> { jobId, total }
// POST (signed in) { action: "resume" | "cancel" | "retry", jobId }
// POST (internal, service key) { action: "run", jobId }
//
// Whether a role may bulk approve is the system admin's switch in
// bulk_approval_settings (HOD off, IQAO and DP on by default).

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.95.0";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET = Deno.env.get("JWT_SECRET") || "";

const MAX_DOCS = 1000;
const RUN_BUDGET_MS = 240_000; // then hand over to a fresh run
const CONCURRENCY = 2; // stamping is heavy; two at a time keeps memory low

type Status = "HOD_APPROVED" | "IQA_REVIEWED" | "DP_APPROVED" | "ARCHIVED";
const FLOW: Record<Status, { role: string; from: string; stage: string }> = {
  HOD_APPROVED: { role: "HOD", from: "SUBMITTED", stage: "HOD" },
  IQA_REVIEWED: { role: "IQA", from: "HOD_APPROVED", stage: "IQA_REVIEW" },
  DP_APPROVED: { role: "DP_ACADEMICS", from: "IQA_REVIEWED", stage: "DP" },
  ARCHIVED: { role: "IQA", from: "DP_APPROVED", stage: "IQA" },
};
const DEFAULT_POLICY = { signature_only_allowed: false, stamp_required: true };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const admin = () => createClient(URL_, SERVICE, { auth: { persistSession: false } });

// ------------------------------------------------------------ acting as the approver
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = new TextEncoder();

/** A 10-minute access token for the approver, used only inside this function. */
async function tokenFor(userId: string, email: string | null): Promise<string> {
  if (!JWT_SECRET) throw new Error("JWT_SECRET is not available to functions");
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({
    sub: userId, role: "authenticated", aud: "authenticated", email: email ?? undefined,
    iat: now, exp: now + 600, iss: "nnp-bulk-approval",
  })));
  const key = await crypto.subtle.importKey("raw", enc.encode(JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

async function callFunction(name: string, token: string, body: unknown) {
  const res = await fetch(`${URL_}/functions/v1/${name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok || data?.error) throw new Error(String(data?.error || text || `${name} failed (${res.status})`));
  return data;
}

// ------------------------------------------------------------ one document
type Item = { id: number; document_id: string; expected_status: string };
type Approver = {
  id: string; email: string | null; full_name: string | null;
  signature_url: string | null; stamp_url: string | null; stamp_required: boolean | null;
};

async function approveOne(db: SupabaseClient, token: string, me: Approver, status: Status, item: Item) {
  const user = createClient(URL_, ANON, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  // Re-check right before signing: someone may have rejected or moved it.
  const { data: doc, error } = await user.from("documents").select("id, status, document_type").eq("id", item.document_id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!doc) return { state: "SKIPPED", message: "No longer visible to you" };
  if (doc.status !== item.expected_status) return { state: "SKIPPED", message: `Status is now ${doc.status}` };

  const { data: pol } = await user.from("document_type_policy").select("signature_only_allowed, stamp_required").eq("document_type", doc.document_type).maybeSingle();
  const policy = { ...DEFAULT_POLICY, ...(pol || {}) };
  const stampRequired = policy.stamp_required && !(policy.signature_only_allowed && me.stamp_required === false);
  if (!me.signature_url) throw new Error("Add a signature in Profile Settings first");
  if (stampRequired && !me.stamp_url) throw new Error(`A stamp is required for "${doc.document_type}"`);

  const stage = FLOW[status].stage;
  const stamped = await callFunction("stamp-document", token, {
    documentId: doc.id, stage, signatureUrl: me.signature_url, stampUrl: me.stamp_url || "",
    approverName: me.full_name || "", placement: null, mode: "IMAGE",
  });

  const now = new Date().toISOString();
  const updates: Record<string, unknown> = { status };
  if (typeof stamped.signedFileUrl === "string") updates.signed_file_url = stamped.signedFileUrl;
  if (status === "HOD_APPROVED") Object.assign(updates, {
    hod_approved_at: now, verified_by_hod_at: now, hod_approved_by: me.id,
    hod_signature_url: me.signature_url, hod_stamp_url: me.stamp_url,
  });
  if (status === "IQA_REVIEWED") Object.assign(updates, { iqa_reviewed_at: now, iqa_reviewed_by: me.id });
  if (status === "DP_APPROVED") Object.assign(updates, {
    dp_approved_at: now, approved_by_dp_academics_at: now, dp_approved_by: me.id,
    dp_signature_url: me.signature_url, dp_stamp_url: me.stamp_url,
  });
  if (status === "ARCHIVED") Object.assign(updates, {
    archived_at: now, iqa_archived_by: me.id, iqa_signature_url: me.signature_url, iqa_stamp_url: me.stamp_url,
  });

  // Only moves the document if it is still where it was when queued.
  const { data: moved, error: upErr } = await user.from("documents").update(updates)
    .eq("id", doc.id).eq("status", item.expected_status).select("id");
  if (upErr) throw new Error(upErr.message);
  if (!moved?.length) return { state: "SKIPPED", message: "Changed by someone else while signing" };

  if (status === "DP_APPROVED" || status === "ARCHIVED") {
    try { await callFunction("gdrive-upload", token, { documentId: doc.id, replace: true }); }
    catch (e) { return { state: "DONE", message: `Signed; Drive filing to retry: ${(e as Error).message}` }; }
  }
  return { state: "DONE", message: null };
}

// ------------------------------------------------------------ the worker
async function runJob(jobId: string) {
  const db = admin();
  const started = Date.now();
  const { data: job } = await db.from("approval_jobs").select("*").eq("id", jobId).maybeSingle();
  if (!job || job.state === "DONE" || job.state === "CANCELLED") return;

  const { data: prof } = await db.from("profiles")
    .select("full_name, email, signature_url, stamp_url, stamp_required").eq("user_id", job.approver_id).maybeSingle();
  const me: Approver = { id: job.approver_id, email: prof?.email ?? null, ...(prof || {}) } as Approver;
  await db.from("approval_jobs").update({ state: "RUNNING", heartbeat_at: new Date().toISOString() }).eq("id", jobId);

  // The switch can be turned off mid-way; stop there.
  const enabled = async () => {
    const { data } = await db.from("bulk_approval_settings").select("enabled").eq("role", job.role).maybeSingle();
    return !!data?.enabled;
  };

  let token = await tokenFor(job.approver_id, me.email);
  let tokenAt = Date.now();
  let outOfTime = true;
  while (Date.now() - started < RUN_BUDGET_MS) {
    const { data: fresh } = await db.from("approval_jobs").select("state").eq("id", jobId).maybeSingle();
    if (fresh?.state === "CANCELLED") return;
    if (!(await enabled())) {
      await db.from("approval_job_items").update({ state: "SKIPPED", message: "Bulk approval was turned off by the system admin", processed_at: new Date().toISOString() })
        .eq("job_id", jobId).in("state", ["PENDING", "WORKING"]);
      outOfTime = false;
      break;
    }
    const { data: lock } = await db.from("system_settings").select("lock_active").eq("id", 1).maybeSingle();
    if (lock?.lock_active) { await sleep(30_000); continue; }

    const { data: items } = await db.rpc("claim_approval_items", { _job: jobId, _limit: CONCURRENCY });
    if (!items?.length) { outOfTime = false; break; }
    if (Date.now() - tokenAt > 300_000) { token = await tokenFor(job.approver_id, me.email); tokenAt = Date.now(); }

    await Promise.all((items as Item[]).map(async (item) => {
      let out: { state: string; message: string | null };
      try { out = await approveOne(db, token, me, job.target_status as Status, item); }
      catch (e) { out = { state: "FAILED", message: (e as Error).message.slice(0, 500) }; }
      await db.from("approval_job_items").update({ state: out.state, message: out.message, processed_at: new Date().toISOString() }).eq("id", item.id);
    }));
    await db.from("approval_jobs").update({ heartbeat_at: new Date().toISOString() }).eq("id", jobId);
  }

  // An item whose worker died three times counts as failed for good.
  await db.from("approval_job_items").update({ state: "FAILED", message: "Could not be signed after 3 attempts" })
    .eq("job_id", jobId).eq("state", "WORKING").gte("attempts", 3)
    .lt("claimed_at", new Date(Date.now() - 300_000).toISOString());
  const { data: prog } = await db.rpc("approval_job_progress", { _job: jobId });
  const p = (prog?.[0] || { pending: 0, done: 0, failed: 0, skipped: 0 }) as Record<string, number>;

  if (p.pending > 0) {
    // Time's up for this run: hand over to a fresh one. Otherwise another
    // worker still holds the last items and will finish the job.
    if (outOfTime) await kick(jobId);
    return;
  }
  // Only one worker closes the job and sends the notification.
  const { data: closed } = await db.from("approval_jobs")
    .update({ state: "DONE", finished_at: new Date().toISOString(), heartbeat_at: new Date().toISOString() })
    .eq("id", jobId).in("state", ["QUEUED", "RUNNING"]).select("id");
  if (!closed?.length) return;
  await db.from("notifications").insert({
    user_id: job.approver_id,
    kind: "BULK_DONE",
    title: `Bulk signing finished: ${p.done} signed`,
    message: `${job.label || "Your queued documents"}: ${p.done} signed${p.failed ? `, ${p.failed} failed` : ""}${p.skipped ? `, ${p.skipped} skipped` : ""}. Open the queue to see any that need attention.`,
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Starts (or continues) a job in a fresh worker and returns at once. */
async function kick(jobId: string) {
  try {
    await fetch(`${URL_}/functions/v1/bulk-approval`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE}`, apikey: ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "run", jobId }),
    });
  } catch { /* the approver's screen resumes stalled jobs */ }
}

function background(p: Promise<unknown>) {
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p.catch((e) => console.error("bulk-approval", e)));
  else p.catch((e) => console.error("bulk-approval", e));
}

// ------------------------------------------------------------ HTTP
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const auth = req.headers.get("Authorization") || "";
    const body = await req.json().catch(() => ({}));
    const db = admin();

    if (body.action === "run") {
      if (auth !== `Bearer ${SERVICE}`) return json({ error: "Forbidden" }, 403);
      background(runJob(String(body.jobId)));
      return json({ ok: true }, 202);
    }

    const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "Please sign in again" }, 401);
    const uid = u.user.id;

    if (body.action === "queue") {
      const status = body.status as Status;
      const flow = FLOW[status];
      if (!flow) return json({ error: "This action can't be queued" }, 400);
      const ids: string[] = Array.from(new Set((Array.isArray(body.docIds) ? body.docIds : []).map(String)));
      if (!ids.length) return json({ error: "Select documents first" }, 400);
      if (ids.length > MAX_DOCS) return json({ error: `At most ${MAX_DOCS} documents per batch` }, 400);

      const [{ data: roles }, { data: setting }, { data: prof }] = await Promise.all([
        db.from("user_roles").select("role").eq("user_id", uid),
        db.from("bulk_approval_settings").select("enabled").eq("role", flow.role).maybeSingle(),
        db.from("profiles").select("signature_url, stamp_url").eq("user_id", uid).maybeSingle(),
      ]);
      if (!(roles || []).some((r) => r.role === flow.role)) return json({ error: "You don't hold the role for this step" }, 403);
      if (!setting?.enabled) return json({ error: "Bulk approval is turned off for your role. Approve documents one at a time." }, 403);
      if (!prof?.signature_url) return json({ error: "Add a signature in Profile Settings first" }, 400);

      // Only documents the approver can see and that are at this step.
      const { data: docs, error } = await userClient.from("documents").select("id, status").in("id", ids);
      if (error) return json({ error: error.message }, 500);
      const ready = (docs || []).filter((d) => d.status === flow.from);
      if (!ready.length) return json({ error: "None of the selected documents are waiting for this step" }, 400);

      const { data: job, error: jErr } = await db.from("approval_jobs").insert({
        approver_id: uid, role: flow.role, target_status: status,
        label: typeof body.label === "string" ? body.label.slice(0, 200) : null, total: ready.length,
      }).select("id").single();
      if (jErr) return json({ error: jErr.message }, 500);
      const { error: iErr } = await db.from("approval_job_items").insert(
        ready.map((d) => ({ job_id: job.id, document_id: d.id, expected_status: d.status })),
      );
      if (iErr) { await db.from("approval_jobs").delete().eq("id", job.id); return json({ error: iErr.message }, 500); }

      background(kick(job.id));
      return json({ jobId: job.id, total: ready.length, skipped: ids.length - ready.length });
    }

    // The remaining actions are on one of the caller's own jobs.
    const { data: job } = await db.from("approval_jobs").select("id, approver_id, state, heartbeat_at").eq("id", String(body.jobId)).maybeSingle();
    if (!job || job.approver_id !== uid) return json({ error: "Job not found" }, 404);

    if (body.action === "cancel") {
      await db.from("approval_jobs").update({ state: "CANCELLED", finished_at: new Date().toISOString() }).eq("id", job.id);
      await db.from("approval_job_items").update({ state: "SKIPPED", message: "Cancelled", processed_at: new Date().toISOString() })
        .eq("job_id", job.id).eq("state", "PENDING");
      return json({ ok: true });
    }
    if (body.action === "retry") {
      await db.from("approval_job_items").update({ state: "PENDING", message: null, attempts: 0 }).eq("job_id", job.id).eq("state", "FAILED");
      await db.from("approval_jobs").update({ state: "QUEUED", finished_at: null }).eq("id", job.id);
      background(kick(job.id));
      return json({ ok: true });
    }
    if (body.action === "resume") {
      const stale = !job.heartbeat_at || Date.now() - new Date(job.heartbeat_at).getTime() > 120_000;
      if ((job.state === "QUEUED" || job.state === "RUNNING") && stale) background(kick(job.id));
      return json({ ok: true, resumed: stale });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
