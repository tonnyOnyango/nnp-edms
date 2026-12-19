import type { UserRole } from '@/contexts/AuthContext';
import {
  Home, BookOpen, FileText, Users, Shield, ClipboardList, BarChart3, Settings, FileArchive, Upload,
  LayoutDashboard, ScrollText, ShieldCheck, UserCheck, Activity, CalendarDays, FileStack,
  DatabaseBackup, ClipboardCheck, ListChecks, HeartPulse, CloudUpload, HardDrive, Stamp, Gauge, UsersRound, Building2, Printer, CalendarRange,
  type LucideIcon,
} from 'lucide-react';

/** committeeOnly: shown only to people the HOD has put on a validation committee. */
export type NavItem = { to: string; icon: LucideIcon; label: string; committeeOnly?: boolean };

const trainerItems: NavItem[] = [
  { to: '/', icon: Home, label: 'Home' },
  { to: '/teaching', icon: BookOpen, label: 'My teaching' },
  { to: '/upload', icon: Upload, label: 'Upload' },
  { to: '/submissions', icon: FileText, label: 'Submissions' },
  { to: '/assessments/mine', icon: ClipboardCheck, label: 'Assessments' },
  { to: '/approved', icon: FileArchive, label: 'Approved' },
];

const hodItems: NavItem[] = [
  { to: '/', icon: Home, label: 'Home' },
  { to: '/hod/dashboard', icon: LayoutDashboard, label: 'Trainers' },
  { to: '/hod/queue', icon: Users, label: 'Queue' },
  { to: '/upload', icon: Upload, label: 'Upload' },
  { to: '/reports', icon: BarChart3, label: 'Reports' },
];

const dpItems: NavItem[] = [
  { to: '/', icon: Home, label: 'Home' },
  { to: '/dp/queue', icon: Shield, label: 'Approvals' },
  { to: '/reports', icon: BarChart3, label: 'Reports' },
  { to: '/archive', icon: FileArchive, label: 'Archive' },
];

const iqaItems: NavItem[] = [
  { to: '/', icon: Home, label: 'Home' },
  { to: '/iqa/review', icon: ShieldCheck, label: 'Review' },
  { to: '/iqa/archive', icon: ClipboardList, label: 'Archive' },
  { to: '/iqa/verifier-packs', icon: FileArchive, label: 'Packs' },
  { to: '/iqa/verifiers', icon: UserCheck, label: 'Verifiers' },
];

const superAdminItems: NavItem[] = [
  { to: '/admin/setup', icon: Settings, label: 'Setup' },
  { to: '/admin/session-config', icon: CalendarDays, label: 'Sessions' },
  { to: '/admin/templates', icon: FileStack, label: 'Templates' },
  { to: '/admin/courses', icon: BookOpen, label: 'Courses' },
  { to: '/admin/documents', icon: FileText, label: 'Docs' },
  { to: '/admin/efficiency', icon: Activity, label: 'Efficiency' },
  { to: '/admin/users', icon: Users, label: 'Users' },
  { to: '/admin/audit', icon: ScrollText, label: 'Audit' },
];

const examOfficerItems: NavItem[] = [
  { to: '/', icon: Home, label: 'Home' },
  { to: '/assessments/print-room', icon: Printer, label: 'Print room' },
  { to: '/assessments', icon: ClipboardCheck, label: 'Assessments' },
  { to: '/assessments/timetables', icon: CalendarRange, label: 'Timetables' },
];

/** Primary destinations per role: bottom bar on phones/tablets, sidebar on desktops. */
export const navMap: Record<UserRole, NavItem[]> = {
  TRAINER: trainerItems,
  HOD: hodItems,
  DP_ACADEMICS: dpItems,
  IQA: iqaItems,
  SUPER_ADMIN: superAdminItems,
  EXAM_OFFICER: examOfficerItems,
};

/**
 * Pages that exist but have no slot in the 5-icon bottom bar. The desktop sidebar has the
 * room to list them, so they no longer need to be found through other pages.
 */
export const moreNavMap: Partial<Record<UserRole, NavItem[]>> = {
  TRAINER: [
    { to: '/assessments/timetables', icon: CalendarRange, label: 'Formative timetables' },
    { to: '/committee', icon: UsersRound, label: 'Validation committee', committeeOnly: true },
  ],
  HOD: [
    { to: '/assessments/endorse', icon: Stamp, label: 'Assessment papers' },
    { to: '/assessments/timetables', icon: CalendarRange, label: 'Formative timetables' },
    { to: '/hod/committees', icon: UsersRound, label: 'Validation committees' },
    { to: '/committee', icon: UsersRound, label: 'My committee', committeeOnly: true },
    { to: '/assessments/mine', icon: ClipboardCheck, label: 'My assessments' },
    { to: '/archive', icon: FileArchive, label: 'Approved documents' },
  ],
  IQA: [
    { to: '/assessments/endorse', icon: Stamp, label: 'Assessment papers' },
    { to: '/assessments/timetables', icon: CalendarRange, label: 'Formative timetables' },
    { to: '/committee', icon: UsersRound, label: 'Validation committee', committeeOnly: true },
    { to: '/archive', icon: FileArchive, label: 'Approved documents' },
    { to: '/iqa/pack-capacity', icon: Gauge, label: 'Pack capacity' },
    { to: '/iqa/bulk-assign', icon: UsersRound, label: 'Bulk assign' },
  ],
  DP_ACADEMICS: [
    { to: '/assessments/endorse', icon: Stamp, label: 'Assessment papers' },
    { to: '/assessments/timetables', icon: CalendarRange, label: 'Formative timetables' },
    { to: '/committee', icon: UsersRound, label: 'Validation committee', committeeOnly: true },
  ],
  EXAM_OFFICER: [
    { to: '/assessments/endorse', icon: FileStack, label: 'Formative papers' },
  ],
  SUPER_ADMIN: [
    { to: '/admin/departments', icon: Building2, label: 'Departments' },
    { to: '/assessments', icon: ClipboardCheck, label: 'Assessments' },
    { to: '/assessments/endorse', icon: FileStack, label: 'Formative papers' },
    { to: '/assessments/print-room', icon: Printer, label: 'Print room' },
    { to: '/assessments/timetables', icon: CalendarRange, label: 'Formative timetables' },
    { to: '/hod/committees', icon: UsersRound, label: 'Validation committees' },
    { to: '/archive', icon: FileArchive, label: 'Approved documents' },
    { to: '/admin/assignments', icon: ListChecks, label: 'Assignments' },
    { to: '/admin/policies', icon: Shield, label: 'Approval policies' },
    { to: '/admin/stamp-layouts', icon: Stamp, label: 'Stamp layouts' },
    { to: '/admin/backups', icon: DatabaseBackup, label: 'Backups' },
    { to: '/admin/offload-schedules', icon: CloudUpload, label: 'Offload schedules' },
    { to: '/admin/storage-audit', icon: HardDrive, label: 'Storage audit' },
    { to: '/admin/integration-health', icon: HeartPulse, label: 'Integration health' },
  ],
};

/** Active for the exact path, or for child routes (e.g. /teaching/123 highlights My Teaching). */
export function isNavActive(pathname: string, to: string) {
  // These have their own menu items under them (My assessments, Print room…).
  if (to === '/' || to === '/assessments') return pathname === to;
  return pathname === to || pathname.startsWith(to + '/');
}
