// Deletes the Cloud Storage copy of a document after confirming a valid
// Google Drive mirror exists. Sets storage_tier='drive'.
//
// Body: { documentIds: string[] } OR { sessionYear, sessionTerm, department?, trainerId?, markExported? }
// Without documentIds it handles up to 150 eligible documents per call and returns
// `remaining`; the caller repeats until remaining is 0. Department may be left out
// by SUPER_ADMIN only.
// Only IQAO / SUPER_ADMIN may call this.

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

import { DRIVE_BASE as GATEWAY, driveCredentials } from "../_shared/drive.ts";
import { DEMO_VIEW_ONLY, isDemoUser } from "../_shared/demo.ts";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function pathFromUrl(url: string | null): string | null {
  if (!url) return null;
  const markers = ["/object/public/documents/", "/object/sign/documents/"];
  for (const m of markers) {
    const idx = url.indexOf(m);
    if (idx >= 0) return decodeURIComponent(url.substring(idx + m.length).split("?")[0]);
  }
  // bare path
  if (!/^https?:/i.test(url)) return url.replace(/^\/+/, "");
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);

    const { lovableKey, gdriveKey } = await driveCredentials();
    if (!lovableKey || !gdriveKey) return json({ error: "Google Drive not configured" }, 500);

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: u } = await userClient.auth.getUser();
    if (!u.user) return json({ error: "Invalid token" }, 401);

    const { data: rolesRows } = await admin
      .from("user_roles").select("role").eq("user_id", u.user.id);
    const roles = new Set((rolesRows || []).map((r) => r.role));
    if (!roles.has("IQA") && !roles.has("SUPER_ADMIN")) {
      return json({ error: "Forbidden" }, 403);
    }
    // Demo accounts (Demo department) may not act on the whole institution.
    if (await isDemoUser(admin, u.user.id)) return json({ error: DEMO_VIEW_ONLY }, 403);

    const body = await req.json().catch(() => ({}));
    let docIds: string[] = Array.isArray(body?.documentIds) ? body.documentIds : [];
    const markExported = body?.markExported === true;
    const BATCH = 150;
    let remaining = 0;

    if (docIds.length === 0) {
      if (!body?.department && !roles.has("SUPER_ADMIN")) {
        return json({ error: "Choose a department" }, 400);
      }
      // Eligible: approved and archived, still holding a storage copy, and safely on Drive.
      const eligible = (head: boolean) => {
        let q = admin.from("documents")
          .select("id", head ? { count: "exact", head: true } : undefined)
          .in("status", ["ARCHIVED", "EXPORTED"])
          .eq("storage_tier", "cloud")
          .not("gdrive_file_id", "is", null);
        if (body.department) q = q.eq("department", body.department);
        if (body.trainerId) q = q.eq("trainer_id", body.trainerId);
        if (body.sessionYear) q = q.eq("session_year", body.sessionYear);
        if (body.sessionTerm) q = q.eq("session_term", body.sessionTerm);
        return q;
      };
      // afterId lets the caller walk past documents that failed, instead of retrying them forever.
      let page = eligible(false);
      if (typeof body.afterId === "string") page = page.gt("id", body.afterId);
      const { data, error } = await page.order("id").limit(BATCH);
      if (error) return json({ error: error.message }, 500);
      docIds = (data || []).map((d: { id: string }) => d.id);
      let rest = eligible(true);
      if (docIds.length) rest = rest.gt("id", docIds[docIds.length - 1]);
      const { count } = await rest;
      remaining = count ?? 0;
      if (docIds.length === 0) return json({ total: 0, offloaded: 0, remaining: 0, results: [] });
    }

    if (docIds.length === 0) return json({ error: "No eligible documents" }, 400);
    if (docIds.length > 500) return json({ error: "At most 500 documents per call" }, 400);

    const { data: docs, error: dErr } = await admin
      .from("documents")
      .select("id, status, file_url, signed_file_url, gdrive_file_id, storage_tier")
      .in("id", docIds);
    if (dErr) return json({ error: dErr.message }, 500);

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    const now = () => new Date().toISOString();

    type Doc = { id: string; status: string; file_url: string | null; signed_file_url: string | null; gdrive_file_id: string | null };
    async function offloadOne(d: Doc) {
      if (!d.gdrive_file_id) {
        results.push({ id: d.id, ok: false, error: "No Drive mirror" });
        return;
      }
      // Confirm the Drive copy really exists before deleting anything.
      const verify = await fetch(
        `${GATEWAY}/drive/v3/files/${d.gdrive_file_id}?fields=id,size,trashed&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": gdriveKey } },
      );
      if (!verify.ok) {
        await verify.body?.cancel();
        results.push({ id: d.id, ok: false, error: `Drive verify HTTP ${verify.status}` });
        return;
      }
      const meta = await verify.json().catch(() => ({}));
      if (meta?.trashed || Number(meta?.size ?? 1) === 0) {
        results.push({ id: d.id, ok: false, error: "Drive copy is empty or in the bin" });
        return;
      }

      const paths = [pathFromUrl(d.file_url), pathFromUrl(d.signed_file_url)]
        .filter((p): p is string => !!p);
      if (paths.length) {
        const { error: rmErr } = await admin.storage.from("documents").remove(paths);
        if (rmErr) {
          results.push({ id: d.id, ok: false, error: `Storage delete: ${rmErr.message}` });
          return;
        }
      }

      const patch: Record<string, unknown> = {
        storage_tier: "drive",
        drive_offloaded_at: now(),
        drive_offloaded_by: u.user!.id,
      };
      if (markExported && d.status === "ARCHIVED") {
        patch.status = "EXPORTED";
        patch.exported_at = now();
        patch.exported_by = u.user!.id;
      }
      await admin.from("documents").update(patch).eq("id", d.id);

      await admin.from("audit_logs").insert({
        document_id: d.id,
        action: "OFFLOADED_TO_DRIVE",
        performed_by: u.user!.id,
        details: { drive_file_id: d.gdrive_file_id, removed_paths: paths, marked_exported: !!patch.status },
      });

      results.push({ id: d.id, ok: true });
    }

    // A few at a time: fast, without flooding Drive or storage.
    const queue = [...((docs || []) as Doc[])];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        try { await offloadOne(d); }
        catch (e) { results.push({ id: d.id, ok: false, error: (e as Error).message }); }
      }
    }));

    const okCount = results.filter((r) => r.ok).length;
    return json({
      total: results.length, offloaded: okCount, remaining,
      lastId: docIds[docIds.length - 1] ?? null,
      results: results.filter((r) => !r.ok),
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
