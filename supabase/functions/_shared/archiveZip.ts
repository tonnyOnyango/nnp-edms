// Streams a ZIP of approved documents to the browser.
//
// Why it is built this way (tested on this server's function runtime):
//  * Streamed, not built in memory: a 400 MB archive downloads with about
//    66 MB of memory; building it in memory first fails at the 256 MB worker
//    limit, and sends nothing until the end (the gateway drops idle requests
//    after 150 s).
//  * Several files are fetched at once (a sliding window), and written to the
//    ZIP in order; each write waits for the browser, so memory stays bounded.
//  * PDFs are stored without re-compressing (they hardly shrink; it costs CPU).

import { TextReader, Uint8ArrayReader, ZipWriter } from "https://deno.land/x/zipjs@v2.7.45/index.js";
import { DRIVE_BASE, driveCredentials } from "./drive.ts";

/** Fully approved: approved by the DP, archived by the IQAO, or exported. */
export const APPROVED_STATUSES = ["DP_APPROVED", "ARCHIVED", "EXPORTED"];
/** Most documents in one ZIP; the app splits larger downloads into parts. */
export const MAX_DOCS_PER_ZIP = 300;
const CONCURRENCY = 6;
const SESSION_LEVEL = new Set(["Workload Allocation", "Personal Timetable"]);

export const DOC_COLUMNS = [
  "id", "department", "trainer_id", "document_type", "status", "unit_code", "unit_name", "class_code",
  "term_number", "module_number", "week_number", "session_index", "file_url", "signed_file_url",
  "gdrive_file_id", "storage_tier", "hod_approved_at", "hod_approved_by", "iqa_reviewed_at",
  "iqa_reviewed_by", "dp_approved_at", "dp_approved_by", "archived_at", "iqa_archived_by",
].join(",");

/** Folder/file names that read well and are safe on Windows, macOS and in ZIPs. */
export function clean(name: unknown, max = 80): string {
  const s = String(name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  return (s || "Unnamed").slice(0, max).replace(/[. ]+$/, "") || "Unnamed";
}

function csv(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

type StorageRef = { bucket: string; path: string };
function storageRef(ref: string | null | undefined): StorageRef | null {
  if (!ref || ref.startsWith("gdrive://")) return null;
  if (/^https?:\/\//i.test(ref)) {
    const m = ref.match(/\/storage\/v1\/object\/(?:public\/|sign\/)?([^/]+)\/(.+?)(?:\?.*)?$/);
    return m ? { bucket: decodeURIComponent(m[1]), path: decodeURIComponent(m[2]) } : null;
  }
  return { bucket: "documents", path: ref.replace(/^\/+/, "") };
}

export interface ArchiveOptions {
  // deno-lint-ignore no-explicit-any
  admin: any;
  // deno-lint-ignore no-explicit-any
  docs: any[];
  title: string;
  preparedBy: string;
  /** Extra text files added at the end (e.g. a verification pack's INDEX.txt). */
  extraFiles?: Array<{ name: string; text: string }>;
  onDone?: (includedIds: string[]) => Promise<void>;
}

/**
 * Reads every row of a query in pages: the API returns at most 1000 rows per
 * request, which would otherwise cut big archives short without warning.
 */
// deno-lint-ignore no-explicit-any
export async function fetchAllRows<T>(makeQuery: () => any, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...((data || []) as T[]));
    if (!data || data.length < pageSize) return rows;
  }
}

/** Returns a stream of ZIP bytes; documents are fetched and written as the browser reads. */
export async function streamApprovedZip(o: ArchiveOptions): Promise<ReadableStream<Uint8Array>> {
  const { admin, docs } = o;

  const ids = new Set<string>();
  for (const d of docs) for (const k of ["trainer_id", "hod_approved_by", "iqa_reviewed_by", "dp_approved_by", "iqa_archived_by"]) if (d[k]) ids.add(d[k]);
  const people = new Map<string, { name: string; pf: string }>();
  const idList = [...ids];
  for (let i = 0; i < idList.length; i += 200) {
    const { data } = await admin.from("profiles").select("user_id, full_name, pf_number").in("user_id", idList.slice(i, i + 200));
    for (const p of data || []) people.set(p.user_id, { name: p.full_name || "Unknown", pf: p.pf_number || "" });
  }
  const nameOf = (id?: string | null) => (id ? people.get(id)?.name ?? "" : "");
  const trainerFolder = (id: string) => {
    const p = people.get(id);
    return clean(p ? (p.pf ? `${p.name} (${p.pf})` : p.name) : `Trainer ${id.slice(0, 8)}`);
  };

  const { lovableKey, gdriveKey } = await driveCredentials();
  const fromDrive = async (fileId: string) => {
    const r = await fetch(`${DRIVE_BASE}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": gdriveKey },
    });
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  const fromStorage = async (ref: StorageRef) => {
    const { data, error } = await admin.storage.from(ref.bucket).download(ref.path);
    if (error || !data) throw new Error(error?.message || "storage");
    return new Uint8Array(await data.arrayBuffer());
  };
  // The final stamped copy: stamping replaces the Drive file in place for
  // Drive-stored documents; older documents keep it in storage.
  // deno-lint-ignore no-explicit-any
  const load = async (d: any): Promise<Uint8Array | null> => {
    const ref = storageRef(d.signed_file_url) ?? storageRef(d.file_url);
    const tries: Array<() => Promise<Uint8Array>> = [];
    const driveFirst = !!d.gdrive_file_id && (d.storage_tier === "drive" || !ref);
    if (driveFirst) tries.push(() => fromDrive(d.gdrive_file_id));
    if (ref) tries.push(() => fromStorage(ref));
    if (d.gdrive_file_id && !driveFirst) tries.push(() => fromDrive(d.gdrive_file_id));
    for (const attempt of tries) {
      for (let i = 0; i < 2; i++) {
        try {
          const b = await attempt();
          if (b.length) return b;
        } catch { await new Promise((r) => setTimeout(r, 300 * (i + 1))); }
      }
    }
    return null;
  };

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const out = writable.getWriter();
  const sink = new WritableStream<Uint8Array>({
    write: (chunk) => out.write(chunk),
    close: () => out.close(),
    abort: (reason) => out.abort(reason),
  });
  const zip = new ZipWriter(sink, { level: 0, bufferedWrite: false, useWebWorkers: false });

  const run = async () => {
    const manifest: string[] = [[
      "department", "trainer", "pf_number", "document_type", "unit_code", "unit_name", "class", "term_or_module",
      "week", "status", "hod_verified", "hod", "iqao_reviewed", "iqao", "dp_approved", "dp", "archived", "file_in_zip",
    ].join(",")];
    const missing: string[] = [];
    const used = new Set<string>();
    const included: string[] = [];

    const pending: Array<Promise<Uint8Array | null>> = [];
    let next = 0;
    const fill = () => { while (next < docs.length && pending.length < CONCURRENCY) pending.push(load(docs[next++])); };
    fill();
    for (let i = 0; i < docs.length; i++) {
      const bytes = await pending.shift()!;
      fill();
      const d = docs[i];
      const dept = clean(d.department || "No department");
      const trainer = trainerFolder(d.trainer_id);
      const unit = clean([d.unit_code, d.unit_name].filter(Boolean).join(" - ") || "No unit", 70);
      const where = SESSION_LEVEL.has(d.document_type) ? "Session documents" : unit;
      const extra = [
        d.week_number ? `Week ${d.week_number}` : "",
        d.session_index ? `Session ${d.session_index}` : "",
        d.class_code ? clean(d.class_code, 20) : "",
      ].filter(Boolean).join(" ");
      let path = `${dept}/${trainer}/${where}/${clean(d.document_type, 50)}${extra ? ` - ${extra}` : ""}.pdf`;
      if (used.has(path)) path = path.replace(/\.pdf$/, ` (${String(d.id).slice(0, 6)}).pdf`);
      used.add(path);

      if (!bytes) {
        missing.push(`${dept} / ${trainer} / ${where} / ${d.document_type}${extra ? ` (${extra})` : ""}  [id ${d.id}]`);
        continue;
      }
      await zip.add(path, new Uint8ArrayReader(bytes));
      included.push(d.id);
      const p = people.get(d.trainer_id);
      manifest.push([
        d.department, p?.name ?? "", p?.pf ?? "", d.document_type, d.unit_code, d.unit_name, d.class_code,
        d.module_number ? `Module ${d.module_number}` : d.term_number ? `Term ${d.term_number}` : "",
        d.week_number, d.status, d.hod_approved_at, nameOf(d.hod_approved_by), d.iqa_reviewed_at,
        nameOf(d.iqa_reviewed_by), d.dp_approved_at, nameOf(d.dp_approved_by), d.archived_at, path,
      ].map(csv).join(","));
    }

    await zip.add("manifest.csv", new TextReader(manifest.join("\n")));
    if (missing.length) {
      await zip.add("MISSING FILES.txt", new TextReader(
        "These approved documents could not be fetched from storage and are not in this ZIP.\n" +
        "Ask the system administrator to check them (Integration health / Retry Drive sync).\n\n" +
        missing.join("\n") + "\n",
      ));
    }
    for (const f of o.extraFiles ?? []) await zip.add(f.name, new TextReader(f.text));
    await zip.add("README.txt", new TextReader(
      `${o.title}\n` +
      `Prepared ${new Date().toISOString()} by ${o.preparedBy}\n` +
      `Documents included: ${included.length}${missing.length ? `; not available: ${missing.length}` : ""}\n\n` +
      "Each document is the final stamped copy, approved by the HOD, the IQAO and the\n" +
      "Deputy Principal (Academics). manifest.csv lists who approved what and when.\n\n" +
      "DATA PROTECTION (Kenya Data Protection Act, 2019): this archive holds personal\n" +
      "data of trainers and approving officers. Share it only with authorised auditors,\n" +
      "keep it on secure institutional storage and delete copies when no longer needed.\n",
    ));
    await zip.close();
    if (o.onDone) await o.onDone(included);
  };

  // An error after streaming started can't change the HTTP status: abort the
  // stream so the browser reports a failed download instead of a broken ZIP.
  run().catch(async (e) => {
    console.error("archive zip failed", e);
    try { await out.abort(e); } catch { /* already closed */ }
  });

  return readable;
}
