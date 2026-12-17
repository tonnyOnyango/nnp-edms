// Demo accounts live in the "Demo" department and must never touch real data
// (and real users must never touch demo data). Row-level security enforces
// this for normal queries; server functions that use the service role call
// these helpers before acting on a document or a department.

export const DEMO_DEPARTMENT = "Demo";

/** The demo Shared Drive. Set DEMO_DRIVE_ROOT_FOLDER_ID to override. */
export const DEMO_DRIVE_ROOT_FOLDER_ID = Deno.env.get("DEMO_DRIVE_ROOT_FOLDER_ID") || "0AGZhMUN2ZEOSUk9PVA";

/** Refusal for demo accounts asking for something that affects the whole institution. */
export const DEMO_VIEW_ONLY =
  "Not available in the demo: this affects the whole institution. Demo accounts can view these settings but not change them.";

export function isDemoDepartment(department: unknown): boolean {
  return String(department ?? "").trim() === DEMO_DEPARTMENT;
}

// deno-lint-ignore no-explicit-any
export async function isDemoUser(admin: any, userId: string): Promise<boolean> {
  const { data } = await admin.from("profiles").select("department").eq("user_id", userId).maybeSingle();
  return isDemoDepartment(data?.department);
}

/** True when the caller and the department are on the same side (both demo or both real). */
// deno-lint-ignore no-explicit-any
export async function sameDemoSide(admin: any, userId: string, department: unknown): Promise<boolean> {
  return (await isDemoUser(admin, userId)) === isDemoDepartment(department);
}

/** Departments a HOD heads today (their own plus any the administrator assigned). */
// deno-lint-ignore no-explicit-any
export async function hodDepartments(admin: any, userId: string): Promise<string[]> {
  const { data, error } = await admin.rpc("hod_departments_of", { _user_id: userId });
  if (!error && Array.isArray(data)) return data as string[];
  // Before the multi-department migration: fall back to the profile department.
  const { data: p } = await admin.from("profiles").select("department").eq("user_id", userId).maybeSingle();
  return p?.department ? [p.department] : [];
}
