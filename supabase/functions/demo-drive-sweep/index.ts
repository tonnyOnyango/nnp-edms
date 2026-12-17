// Tidies the separate demo Shared Drive: moves to the bin every file that no
// demo document points to, then every folder left with nothing in use.
// "Clear demo data" calls it so the demo Drive is emptied along with the
// database; it can also be run on its own to remove leftovers.
//
// Only the demo Shared Drive is ever touched (refused if it is the real one).
// Callers: a system admin (the demo admin included). Body: { dryRun?: boolean }.

import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { DRIVE_BASE, DRIVE_ROOT_FOLDER_ID, driveCredentials, driveCredentialError } from "../_shared/drive.ts";
import { DEMO_DEPARTMENT, DEMO_DRIVE_ROOT_FOLDER_ID } from "../_shared/demo.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { ...cors, "Content-Type": "application/json" } });

const FOLDER = "application/vnd.google-apps.folder";
type Item = { id: string; name: string; mimeType: string; parents?: string[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const user = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
  const { data: u } = await user.auth.getUser();
  if (!u?.user) return json({ error: "Unauthorized" }, 401);
  const admin = createClient(url, service);
  const { data: isSuper } = await admin.rpc("has_role", { _user_id: u.user.id, _role: "SUPER_ADMIN" });
  if (!isSuper) return json({ error: "Only a system admin can tidy the demo Drive" }, 403);

  if (!DEMO_DRIVE_ROOT_FOLDER_ID || DEMO_DRIVE_ROOT_FOLDER_ID === DRIVE_ROOT_FOLDER_ID) {
    return json({ error: "The demo Drive is not set apart from the real Drive; nothing was touched." }, 409);
  }
  const dryRun = !!(await req.json().catch(() => ({})))?.dryRun;

  const { lovableKey, gdriveKey } = await driveCredentials();
  if (!lovableKey) return json({ error: `Google Drive is not available: ${driveCredentialError || "not configured"}` }, 503);
  const headers = { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": gdriveKey };

  // Everything in the demo Shared Drive that is not already in the bin.
  const items: Item[] = [];
  let pageToken = "";
  do {
    const q = encodeURIComponent("trashed=false");
    const r = await fetch(
      `${DRIVE_BASE}/drive/v3/files?corpora=drive&driveId=${DEMO_DRIVE_ROOT_FOLDER_ID}&includeItemsFromAllDrives=true&supportsAllDrives=true` +
        `&q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,mimeType,parents)${pageToken ? `&pageToken=${pageToken}` : ""}`,
      { headers },
    );
    if (!r.ok) return json({ error: `Could not list the demo Drive (${r.status}): ${(await r.text()).slice(0, 200)}` }, 502);
    const j = await r.json();
    items.push(...(j.files || []));
    pageToken = j.nextPageToken || "";
  } while (pageToken);

  // Drive files still used by demo documents.
  const { data: docs, error } = await admin
    .from("documents")
    .select("gdrive_file_id, file_drive_id, file_url, signed_file_url, previous_file_url")
    .eq("department", DEMO_DEPARTMENT);
  if (error) return json({ error: error.message }, 500);
  const inUse = new Set<string>();
  for (const d of docs || []) {
    for (const v of Object.values(d)) {
      const s = String(v || "");
      if (!s) continue;
      inUse.add(s.startsWith("gdrive://") ? s.slice(9) : s);
    }
  }

  const byId = new Map(items.map((i) => [i.id, i]));
  const files = items.filter((i) => i.mimeType !== FOLDER);
  const keepFiles = files.filter((f) => inUse.has(f.id));
  const dropFiles = files.filter((f) => !inUse.has(f.id));

  // A folder stays if a kept file sits anywhere inside it.
  const keepFolders = new Set<string>();
  for (const f of keepFiles) {
    let p = f.parents?.[0];
    while (p && byId.has(p) && !keepFolders.has(p)) { keepFolders.add(p); p = byId.get(p)!.parents?.[0]; }
  }
  // Bin only the topmost unused folders; their contents go with them.
  const dropFolders = items.filter((i) => i.mimeType === FOLDER && !keepFolders.has(i.id))
    .filter((i) => { const p = i.parents?.[0]; return !p || !byId.has(p) || keepFolders.has(p); });
  const inDroppedFolder = (f: Item) => {
    let p = f.parents?.[0];
    while (p && byId.has(p)) { if (dropFolders.some((d) => d.id === p)) return true; p = byId.get(p)!.parents?.[0]; }
    return false;
  };
  const dropLooseFiles = dropFiles.filter((f) => !inDroppedFolder(f));

  let binned = 0;
  const failures: string[] = [];
  if (!dryRun) {
    for (const it of [...dropLooseFiles, ...dropFolders]) {
      const r = await fetch(`${DRIVE_BASE}/drive/v3/files/${it.id}?supportsAllDrives=true&fields=id`, {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ trashed: true }),
      });
      if (r.ok) binned++; else failures.push(`${it.name}: ${r.status}`);
    }
    await admin.from("audit_logs").insert({
      action: "DEMO_DRIVE_SWEPT",
      performed_by: u.user.id,
      details: { files_unused: dropFiles.length, folders_binned: dropFolders.length, items_binned: binned, files_kept: keepFiles.length, failures },
    });
  }

  return json({
    dryRun,
    filesKept: keepFiles.length,
    filesRemoved: dropFiles.length,
    foldersRemoved: dropFolders.length,
    binned,
    failures,
    removed: dryRun ? dropFiles.map((f) => f.name) : undefined,
  });
});
