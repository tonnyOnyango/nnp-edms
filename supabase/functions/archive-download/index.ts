// Approved-documents archive download, for HODs (their departments), the
// IQAO, the Deputy Principal and the system administrator (any department).
//
// Two steps, so the browser's own download manager saves the file straight to
// disk (no huge file held in the page's memory, normal download progress):
//   1. POST (signed in): { year, term, department, trainerIds?, partLabel? }
//      checks who is asking and returns a one-time ticket (valid 5 minutes).
//   2. GET ?ticket=…: the browser opens this link; the ZIP is streamed.
// The GET carries no sign-in token, so the router lets this function through
// without one (NNP_PUBLIC_FUNCTIONS); the ticket is the proof.
//
// Read-only: no status changes, no deletions, no export jobs. Every document
// downloaded is recorded in the audit log.

import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { APPROVED_STATUSES, DOC_COLUMNS, MAX_DOCS_PER_ZIP, clean, streamApprovedZip } from "../_shared/archiveZip.ts";
import { hodDepartments, isDemoDepartment, isDemoUser } from "../_shared/demo.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const TERMS = ["JAN_APR", "MAY_AUG", "SEP_DEC"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function page(message: string, status: number) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Download</title><body style="font-family:system-ui;padding:2rem;max-width:40rem">` +
      `<h1 style="font-size:1.25rem">Download not available</h1><p>${message}</p><p>Go back to the portal and press Download again.</p>`,
    { status, headers: { ...corsHeaders, "Content-Type": "text/html; charset=utf-8" } },
  );
}

interface Params { year: number; term: string; department: string; trainerIds: string[] | null; partLabel: string }

// deno-lint-ignore no-explicit-any
function docsQuery(admin: any, p: Params, columns = DOC_COLUMNS) {
  let q = admin.from("documents").select(columns)
    .eq("department", p.department)
    .eq("session_year", p.year)
    .eq("session_term", p.term)
    .in("status", APPROVED_STATUSES)
    .order("trainer_id").order("unit_code").order("document_type").order("week_number")
    .limit(MAX_DOCS_PER_ZIP + 1);
  if (p.trainerIds) q = q.in("trainer_id", p.trainerIds);
  return q;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    // ---------------------------------------------------------------- 1. ticket
    if (req.method === "POST") {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
      const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
      const { data: u } = await userClient.auth.getUser();
      const userId = u?.user?.id;
      if (!userId) return json({ error: "Unauthorized" }, 401);

      const b = await req.json().catch(() => ({}));
      const p: Params = {
        year: Number(b.year),
        term: String(b.term || ""),
        department: String(b.department || "").trim(),
        trainerIds: Array.isArray(b.trainerIds) ? b.trainerIds.filter((x: unknown) => typeof x === "string" && UUID.test(x as string)) : null,
        partLabel: typeof b.partLabel === "string" ? clean(b.partLabel, 24) : "",
      };
      if (!p.year || !TERMS.includes(p.term) || !p.department) return json({ error: "year, term and department are required" }, 400);
      if (p.trainerIds && (p.trainerIds.length === 0 || p.trainerIds.length > 200)) return json({ error: "Choose between 1 and 200 trainers" }, 400);

      const { data: roleRows } = await admin.from("user_roles").select("role").eq("user_id", userId);
      const roles = new Set((roleRows || []).map((r: { role: string }) => r.role));
      const institutionWide = roles.has("SUPER_ADMIN") || roles.has("IQA") || roles.has("DP_ACADEMICS");
      const allowed = institutionWide || (roles.has("HOD") && (await hodDepartments(admin, userId)).includes(p.department));
      if (!allowed) return json({ error: "You can download only the departments you head" }, 403);
      if ((await isDemoUser(admin, userId)) !== isDemoDepartment(p.department)) return json({ error: "Forbidden" }, 403);

      const { data: found, error } = await docsQuery(admin, p, "id");
      if (error) throw error;
      if (!found?.length) return json({ error: "No fully approved documents match this choice" }, 404);
      if (found.length > MAX_DOCS_PER_ZIP) return json({ error: `More than ${MAX_DOCS_PER_ZIP} documents: download in parts` }, 413);

      // Old tickets are removed as new ones are made.
      await admin.from("download_tickets").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString());
      const { data: t, error: tErr } = await admin.from("download_tickets")
        .insert({ user_id: userId, params: { ...p, email: u.user?.email ?? null } })
        .select("id").single();
      if (tErr) throw tErr;
      return json({ ticket: t.id, documents: found.length });
    }

    // ---------------------------------------------------------------- 2. download
    if (req.method === "GET") {
      const ticket = new URL(req.url).searchParams.get("ticket") || "";
      if (!UUID.test(ticket)) return page("This download link is not valid.", 400);
      // Use the ticket once: only the first request to mark it wins.
      const { data: t } = await admin.from("download_tickets")
        .update({ used_at: new Date().toISOString() })
        .eq("id", ticket).is("used_at", null).gt("expires_at", new Date().toISOString())
        .select("user_id, params").maybeSingle();
      if (!t) return page("This download link has expired or was already used.", 410);

      const p = t.params as Params & { email?: string | null };
      const { data: docs, error } = await docsQuery(admin, p);
      if (error) throw error;
      if (!docs?.length) return page("No fully approved documents match this choice any more.", 404);

      const session = `${p.year} ${p.term.replace("_", "-")}`;
      const name = `${clean(p.department, 50)} - ${session}${p.partLabel ? ` - ${p.partLabel}` : ""}`;
      const asciiName = `${name}.zip`.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");

      const stream = await streamApprovedZip({
        admin,
        docs,
        title: `Approved documents: ${p.department}, training session ${session}${p.partLabel ? ` (${p.partLabel})` : ""}`,
        preparedBy: p.email || t.user_id,
        onDone: async (included) => {
          if (!included.length) return;
          const details = { session_year: p.year, session_term: p.term, department: p.department, part: p.partLabel || null, scope: p.trainerIds ? "trainers" : "department" };
          const { error: aErr } = await admin.from("audit_logs").insert(
            included.map((id) => ({ document_id: id, action: "ARCHIVE_DOWNLOAD", performed_by: t.user_id, details })),
          );
          if (aErr) console.error("audit insert failed", aErr.message);
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}.zip`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return json({ error: "Method not allowed" }, 405);
  } catch (e) {
    console.error("archive-download error", e);
    return req.method === "GET"
      ? page("Something went wrong while preparing the download.", 500)
      : json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
