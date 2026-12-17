import { FlaskConical } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { isDemoDepartment } from '@/lib/demo';

/** Shown on every page for demo accounts, so nobody mistakes practice data for real records. */
export function DemoBanner() {
  const { currentUser, activeRole } = useAuth();
  if (!isDemoDepartment(currentUser?.department)) return null;
  const admin = activeRole === 'SUPER_ADMIN';
  return (
    <div role="status" className="border-b border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800">
      <div className="page-container flex items-center gap-2 py-2 text-sm">
        <FlaskConical className="h-4 w-4 shrink-0" aria-hidden />
        {admin ? (
          <span>
            <strong>Demo administrator.</strong> You manage demo people and demo data only. Settings that apply to the
            whole institution (training sessions, approval rules, sheet layouts, departments, Drive, backups, the system
            lock) are view-only, and real staff are not shown.
          </span>
        ) : (
          <span><strong>Demo account.</strong> You see only practice data, kept apart from real records and stored in the demo Drive.</span>
        )}
      </div>
    </div>
  );
}
