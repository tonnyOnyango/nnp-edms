// Role guides: what each role does, the steps to get started, and tips.
// Used by the dashboard "Getting started" panel and the Help page. Written
// without institution-specific wording so the portal can serve any college.
import type { UserRole } from '@/contexts/AuthContext';

export type GuideStepId =
  | 'profile' | 'signature'
  | 'session-docs' | 'units' | 'unit-docs'
  | 'first-verify' | 'first-approve' | 'first-review' | 'first-archive'
  | 'session' | 'courses' | 'templates' | 'approvers' | 'backup'
  | 'period';

export interface GuideStep {
  id: GuideStepId;
  title: string;
  detail: string;
  to: string;
  cta: string;
}

export interface RoleGuide {
  role: UserRole;
  label: string;
  summary: string;
  steps: GuideStep[];
  tips: string[];
}

export const ROLE_LABELS: Record<UserRole, string> = {
  TRAINER: 'Trainer',
  HOD: 'Head of Department',
  IQA: 'IQAO (Quality Assurance)',
  DP_ACADEMICS: 'Deputy Principal (Academics)',
  SUPER_ADMIN: 'System Administrator',
  EXAM_OFFICER: 'Examination Officer',
};

/** The approval route every document follows, in order. */
export const WORKFLOW: { key: string; label: string; role: UserRole }[] = [
  { key: 'submit', label: 'Trainer submits', role: 'TRAINER' },
  { key: 'verify', label: 'HOD verifies', role: 'HOD' },
  { key: 'review', label: 'IQAO reviews', role: 'IQA' },
  { key: 'approve', label: 'DP Academics approves', role: 'DP_ACADEMICS' },
  { key: 'archive', label: 'IQAO archives', role: 'IQA' },
];

const PROFILE: GuideStep = {
  id: 'profile',
  title: 'Check your profile',
  detail: 'Your full name, PF number and department appear on your documents and decide where they are filed. Only the system administrator can change your department once it is set.',
  to: '/profile',
  cta: 'Open profile',
};

const SIGNATURE: GuideStep = {
  id: 'signature',
  title: 'Add your signature and stamp',
  detail: 'Upload, draw or type your signature and add your official stamp. They are placed on every document you approve.',
  to: '/profile',
  cta: 'Add signature',
};

export const ROLE_GUIDES: Record<UserRole, RoleGuide> = {
  TRAINER: {
    role: 'TRAINER',
    label: ROLE_LABELS.TRAINER,
    summary: 'You prepare your teaching documents for each training session and upload them as PDFs. Each one is then verified by your HOD, reviewed by the IQAO and approved by the Deputy Principal (Academics), who add their signatures and stamps.',
    steps: [
      PROFILE,
      {
        id: 'session-docs',
        title: 'Upload your session documents',
        detail: 'Personal Timetable and Workload Allocation are submitted once per training session and cover your whole teaching load, so you can upload them before adding any units.',
        to: '/upload',
        cta: 'Upload',
      },
      {
        id: 'units',
        title: 'Add your units for this session',
        detail: 'Add each unit you teach this session with its course, class and sessions per week. The upload form only offers units you have added.',
        to: '/teaching',
        cta: 'My units',
      },
      {
        id: 'unit-docs',
        title: 'Upload a Learning Plan and Course Outline for each unit',
        detail: 'One of each per unit for the session. After that, you submit your teaching records as the session goes on.',
        to: '/upload',
        cta: 'Upload',
      },
    ],
    tips: [
      'There are three kinds of documents. Session documents (Personal Timetable, Workload Allocation) are uploaded once per session. Unit documents (Learning Plan, Course Outline) are uploaded once per unit. Teaching records recur: one Session Plan file per week (all that week\'s sessions in one PDF; pick several PDFs and they are joined), Class Attendance once a month (Month 1, 2 and 3), and Records of Work Covered at mid-session and at the end. Home and My teaching show what is due.',
      'Combine before you upload. If you teach a unit several times in a week, merge that week\'s session plans into one PDF and upload it as that week\'s document.',
      'Use the approved sample templates on the upload page so approvers can check your documents quickly.',
      'Upload PDFs only. Save or export Word documents as PDF first.',
      'You are notified when a document is approved, returned or rejected. If it is returned or rejected, read the comment in My Submissions, correct the document and resubmit it.',
    ],
  },
  HOD: {
    role: 'HOD',
    label: ROLE_LABELS.HOD,
    summary: 'You are the first approver. You verify the documents trainers in your department submit, before they go to the IQAO for review.',
    steps: [
      PROFILE,
      SIGNATURE,
      {
        id: 'first-verify',
        title: 'Verify your first document',
        detail: 'Open your department queue, compare a document with its sample template, then approve it or reject it with a clear reason.',
        to: '/hod/queue',
        cta: 'Open queue',
      },
    ],
    tips: [
      'Your queue lists documents from your department that are waiting for verification. Group them by trainer, course or stage to work through them.',
      'Open each document (View PDF) before you verify it: Quick Verify unlocks once you have opened the PDF. You are the first check, so approval is one document at a time unless the system admin turns bulk approval on.',
      'When you reject, say exactly what to fix. The trainer sees your comment and resubmits.',
      'Use the Trainers view and Reports to see who is behind before the session closes.',
      'If you also teach, switch to the Trainer role at the top of the screen to upload your own documents. They then reach your queue and you verify them like any other.',
      'If you head more than one department, a Department selector appears on your queue and Trainers pages. Each department\'s reports stay separate.',
      'Where your department has sections, you can set each trainer\'s section on the Trainers page.',
      'When auditors ask, open Approved documents: view each trainer\'s final stamped documents, or download one trainer or the whole department as a ZIP.',
    ],
  },
  IQA: {
    role: 'IQA',
    label: ROLE_LABELS.IQA,
    summary: 'You check quality twice: you review documents after the HOD has verified them, and you archive them after the Deputy Principal (Academics) has approved them. You also prepare packs for external verifiers.',
    steps: [
      PROFILE,
      SIGNATURE,
      {
        id: 'first-review',
        title: 'Review your first document',
        detail: 'The review queue holds HOD-verified documents. Check each one against the standard, then mark it reviewed or reject it with a reason.',
        to: '/iqa/review',
        cta: 'Review queue',
      },
      {
        id: 'first-archive',
        title: 'Archive your first approved document',
        detail: 'Documents approved by the Deputy Principal (Academics) wait in the archive. Archive them one by one, or select many and sign them all in the background.',
        to: '/iqa/archive',
        cta: 'Archive',
      },
    ],
    tips: [
      'Review comes before the Deputy Principal: only documents you have reviewed reach the approval queue.',
      'On Approved documents you can download final stamped copies for auditors: one trainer, one department, or the whole institution (large downloads come in parts).',
      'To review or archive many documents, select them and choose Sign & review or Sign & archive. Signing runs in the background; progress shows above your queue and a notification arrives when it finishes.',
      'Verifier packs bundle a department\'s documents for external verifiers, who open them through a secure link. Assign verifiers to many packs at once with Bulk assign.',
      'If you also teach, your own documents come to you at the review and archive stages like everyone else\'s.',
      'Downloading archived files before the session ends needs a recorded reason.',
    ],
  },
  DP_ACADEMICS: {
    role: 'DP_ACADEMICS',
    label: ROLE_LABELS.DP_ACADEMICS,
    summary: 'You give the final academic approval, across all departments, to documents the HOD has verified and the IQAO has reviewed.',
    steps: [
      PROFILE,
      SIGNATURE,
      {
        id: 'first-approve',
        title: 'Approve your first document',
        detail: 'Your queue holds IQAO-reviewed documents. Approve with your signature and stamp, or reject with a note explaining what must change.',
        to: '/dp/queue',
        cta: 'Approvals',
      },
    ],
    tips: [
      'Only documents the IQAO has reviewed reach your queue.',
      'Group the queue by department or stage. To approve many, select them (Select all takes the whole filtered list) and choose Sign & approve: the server signs and stamps them one by one, and you can leave the page while it works.',
      'Approved documents (Archive) lets you download final stamped copies per trainer, per department or for the whole institution.',
      'After your approval the IQAO archives the document and the trainer is notified.',
      'If you also teach, your own documents reach your queue after the IQAO review and you approve them like any other.',
      'Reports show how many documents each department has submitted and approved.',
    ],
  },
  EXAM_OFFICER: {
    role: 'EXAM_OFFICER',
    label: ROLE_LABELS.EXAM_OFFICER,
    summary: 'You open formative assessment periods and, once papers are approved, print them and hand them over for the sitting.',
    steps: [
      PROFILE,
      {
        id: 'period',
        title: 'Open the formative assessment period',
        detail: 'Open a period for the current term so trainers can start submitting their formative assessment tools.',
        to: '/assessments',
        cta: 'Assessments',
      },
    ],
    tips: [
      'One period covers the whole term: trainers submit as many oral (FO), written (FT) and practical (FP) assessments as they need within it.',
      'Close the period when submissions should stop; you can reopen it.',
    ],
  },
  SUPER_ADMIN: {
    role: 'SUPER_ADMIN',
    label: ROLE_LABELS.SUPER_ADMIN,
    summary: 'You set the portal up for each training session and manage users, departments, templates and records.',
    steps: [
      PROFILE,
      {
        id: 'session',
        title: 'Open the training session',
        detail: 'Create the session (year and term) and mark it current. It controls what trainers upload and when.',
        to: '/admin/session-config',
        cta: 'Sessions',
      },
      {
        id: 'courses',
        title: 'Add courses for each department',
        detail: 'Units are linked to courses, so courses must exist before trainers add their units. You can import them from Excel.',
        to: '/admin/courses',
        cta: 'Courses',
      },
      {
        id: 'templates',
        title: 'Publish the sample templates',
        detail: 'Upload the approved sample for each document type so trainers submit, and approvers check, the same format.',
        to: '/admin/templates',
        cta: 'Templates',
      },
      {
        id: 'approvers',
        title: 'Create users and assign approvers',
        detail: 'Every document needs a HOD, an IQAO and a Deputy Principal (Academics). Assign at least one of each. If one HOD heads two departments, assign the second one on the Departments page.',
        to: '/admin/users',
        cta: 'Users',
      },
      {
        id: 'backup',
        title: 'Take a first backup',
        detail: 'Back up before each new session and before any reset.',
        to: '/admin/backups',
        cta: 'Backups',
      },
    ],
    tips: [
      'Departments decide where files are stored in Google Drive. Only you can change a user\'s department.',
      'On the Departments page you add or switch off departments, add sections (such as the sections of a large department), and let one HOD head a second department with the same account.',
      'Demo accounts: set a user\'s department to Demo in Manage Users. They see only demo data, and their uploads go to the separate demo Shared Drive.',
      'A demo administrator (an administrator account in the Demo department) can show every admin screen for training and tutorials: it manages demo people only, and institution-wide settings are view-only.',
      'Download approved documents for any session, department or trainer from Approved documents.',
      'Approval policies set whether a document type needs a stamp as well as a signature, and which roles may approve in bulk (HODs off by default; IQAO and Deputy Principal on).',
      'Efficiency and Reports show how quickly documents move and which trainers or departments are behind.',
      'A person can hold several roles (for example HOD and Trainer) and switch between them at the top of the screen.',
    ],
  },
};
