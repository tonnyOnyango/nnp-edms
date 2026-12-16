// Demo accounts belong to the "Demo" department. The database keeps their data
// apart from real records (see migration 20261217120000_demo_department.sql),
// and their uploads go to a separate demo Shared Drive.
export const DEMO_DEPARTMENT = 'Demo';

export function isDemoDepartment(department: string | null | undefined): boolean {
  return (department ?? '').trim() === DEMO_DEPARTMENT;
}
