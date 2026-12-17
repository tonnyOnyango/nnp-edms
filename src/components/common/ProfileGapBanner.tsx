import { Link, useLocation } from 'react-router-dom';
import { UserCog } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useDepartments } from '@/hooks/useDepartments';
import { isDemoDepartment } from '@/lib/demo';

/**
 * What is missing from the signed-in person's profile, so records can be filed
 * under the right department and section. Section is asked only where the
 * administrator has defined sections for the department. Empty when complete.
 */
export function useProfileGaps() {
  const { currentUser, activeRole } = useAuth();
  const { all, sectionsOf, isLoading } = useDepartments();
  if (!currentUser || isLoading || activeRole === 'SUPER_ADMIN') return { gap: null as null | 'department' | 'unknown' | 'section' };
  const dept = currentUser.department?.trim() || '';
  if (!dept) return { gap: 'department' as const };
  if (!isDemoDepartment(dept) && !all.some((d) => d.name === dept)) return { gap: 'unknown' as const, dept };
  if (sectionsOf(dept).length > 0 && !currentUser.section?.trim()) return { gap: 'section' as const, dept };
  return { gap: null };
}

/** Shown on every page until the person's department (and section, where it has sections) is set. */
export function ProfileGapBanner() {
  const { pathname } = useLocation();
  const { gap, dept } = useProfileGaps() as { gap: string | null; dept?: string };
  if (!gap || pathname === '/profile') return null;
  const text =
    gap === 'department' ? <><strong>Choose your department.</strong> Your documents and teaching records are filed under it.</>
    : gap === 'section' ? <><strong>Choose your section.</strong> {dept} now has sections; pick yours so your records are filed under it.</>
    : <><strong>Your department “{dept}” is not on the list.</strong> Ask the system administrator to correct it.</>;
  return (
    <div role="status" className="border-b border-sky-300 bg-sky-50 text-sky-950 dark:bg-sky-950 dark:text-sky-100 dark:border-sky-800">
      <div className="page-container flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        <UserCog className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 min-w-0">{text}</span>
        {gap !== 'unknown' && (
          <Link to="/profile" className="font-semibold underline underline-offset-2">Open my profile</Link>
        )}
      </div>
    </div>
  );
}
