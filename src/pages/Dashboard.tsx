import { useTrainerDue } from '@/hooks/useTrainerDue';
import { AttentionList } from '@/components/dashboard/AttentionList';
import { FormativeAttention } from '@/components/dashboard/FormativeAttention';
import { useMyUnitConfigs } from '@/hooks/useUnitSessionConfig';
import { useCurrentSession } from '@/hooks/useAcademicSession';
import { unitCoverage, sessionLevelCoverage, type ReportDoc } from '@/lib/reportMetrics';
import type { SessionTerm } from '@/lib/sessions';
import { useAuth, UserRole } from '@/contexts/AuthContext';
import { useMyDocuments } from '@/hooks/useDocuments';
import { useMyAssignments } from '@/hooks/useAssignments';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/common/PageHeader';
import { DocumentCard } from '@/components/common/DocumentCard';
import { FileText, Clock, CheckCircle2, XCircle, Archive, Users, BookOpen, Loader2, Shield, Upload, AlertTriangle, ClipboardCheck, CalendarClock, Printer, FileStack } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HodBlock, DpBlock, IqaBlock, SuperAdminBlock } from '@/components/dashboard/RoleDashboardBlocks';
import { GettingStarted, ShowGuidesButton } from '@/components/common/GettingStarted';
import { PendingAccountsPanel } from '@/components/common/PendingAccountsPanel';


// Shown when no formative work is waiting, per role.
const formativeEmpty: Record<UserRole, string> = {
  TRAINER: 'No formative papers need your attention.',
  HOD: 'No formative papers are waiting for you.',
  IQA: 'No formative papers are waiting for you.',
  DP_ACADEMICS: 'No formative papers are waiting for you.',
  SUPER_ADMIN: 'No formative papers this term yet.',
  EXAM_OFFICER: 'Nothing to print or issue right now.',
};

const roleInfo: Record<UserRole, { label: string; desc: string; icon: React.ReactNode }> = {
  TRAINER: { label: 'Trainer', desc: 'Submit & track documents', icon: <FileText className="w-6 h-6 text-primary" /> },
  HOD: { label: 'Head of Dept', desc: 'Review department submissions', icon: <Users className="w-6 h-6 text-primary" /> },
  DP_ACADEMICS: { label: 'DP Academics', desc: 'Approve across departments', icon: <CheckCircle2 className="w-6 h-6 text-primary" /> },
  IQA: { label: 'IQAO', desc: 'Archive final documents', icon: <Archive className="w-6 h-6 text-primary" /> },
  SUPER_ADMIN: { label: 'Super Admin', desc: 'System setup & roles', icon: <Shield className="w-6 h-6 text-primary" /> },
  EXAM_OFFICER: { label: 'Assessment Officer', desc: 'Formative assessment periods, printing and issue', icon: <ClipboardCheck className="w-6 h-6 text-primary" /> },
};

function DueNowCard() {
  const due = useTrainerDue();
  if (!due.ready || due.items.length === 0) return null;
  const shown = due.items.slice(0, 6);
  return (
    <Card className="border-amber-500/40 bg-amber-500/5">
      <CardContent className="p-3 sm:p-4 space-y-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
          Due now · teaching week {due.currentWeek}
        </p>
        <ul className="divide-y divide-amber-500/20">
          {shown.map((it) => (
            <li key={`${it.unit_code}-${it.type}-${it.label}`} className="flex items-center gap-2 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm truncate">{it.type === 'Session Plan' ? 'Session plans' : 'Class attendance'} · {it.unit_code}</p>
                <p className={`text-xs truncate ${it.overdue ? 'text-destructive' : 'text-muted-foreground'}`}>{it.label}{it.overdue ? ' · overdue' : ''}</p>
              </div>
              <Link to={it.link} className="text-xs font-medium underline shrink-0">Upload</Link>
            </li>
          ))}
        </ul>
        {due.items.length > shown.length && <Link to="/teaching" className="text-xs underline">See all {due.items.length} in My teaching</Link>}
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const { currentUser, activeRole } = useAuth();
  const { data: openSession } = useCurrentSession();
  const { data: unitConfigs = [] } = useMyUnitConfigs(openSession?.session_year, openSession?.session_term as SessionTerm | undefined);
  const { data: myDocs, isLoading: loadingDocs } = useMyDocuments();
  const { data: assignments, isLoading: loadingAssignments } = useMyAssignments();

  if (!currentUser) return null;

  const isLoading = loadingDocs || loadingAssignments;
  const docs = myDocs || [];
  const info = roleInfo[activeRole];

  const submitted = docs.filter(d => d.status === 'SUBMITTED').length;
  const approved = docs.filter(d => ['HOD_APPROVED', 'DP_APPROVED', 'ARCHIVED'].includes(d.status)).length;
  const rejectedDocs = docs.filter(d => d.status === 'REJECTED');
  // Required documents still missing in the open session (rejected ones are
  // listed separately above, so they are not counted again here).
  const sessionDocs = (openSession
    ? docs.filter((d) => d.session_year === openSession.session_year && d.session_term === openSession.session_term)
    : []) as unknown as ReportDoc[];
  const missingCount = !openSession ? 0
    : sessionLevelCoverage(sessionDocs).missing.filter((t) => !sessionLevelCoverage(sessionDocs).rejected.includes(t)).length
      + unitConfigs.reduce((n, u) => {
        const c = unitCoverage(sessionDocs, u.unit_code);
        return n + c.missing.filter((t) => !c.rejected.includes(t)).length;
      }, 0);
  const rejected = rejectedDocs.length;
  const recentDocs = docs.slice(0, 5);

  return (
    <div>
      <PageHeader title={`Welcome, ${currentUser.name.split(' ')[0]}`} subtitle={`${currentUser.department || ''} • ${currentUser.pfNumber || ''}`} action={<ShowGuidesButton />} />

      {/* Flex, not a fixed grid: when the guides are hidden or finished the
          aside is empty and hidden, and the main column takes the full width. */}
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
      {/* Guidance column: first on phones, a side column on wide screens */}
      <aside className="space-y-4 xl:order-last xl:w-[22rem] 2xl:w-[26rem] xl:shrink-0 [&>*]:mb-0 empty:hidden">
        <GettingStarted />
      </aside>

      <div className="min-w-0 flex-1">
      <PendingAccountsPanel />
      <Card className="mb-4">
        <CardContent className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            {info.icon}
          </div>
          <div>
            <p className="font-semibold text-sm">{info.label}</p>
            <p className="text-xs text-muted-foreground">{info.desc}</p>
          </div>
        </CardContent>
      </Card>

      {/* Formative work first: it has dates attached (sittings, assessment days). */}
      <div className="mb-6 space-y-3">
        <FormativeAttention emptyNote={formativeEmpty[activeRole]} />
        {activeRole === 'EXAM_OFFICER' && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <QuickLink to="/assessments/print-room" icon={<Printer className="w-5 h-5" />} label="Print room" value="Print, store, issue" />
            <QuickLink to="/assessments" icon={<ClipboardCheck className="w-5 h-5" />} label="Assessments" value="Periods and timetables" />
            <QuickLink to="/assessments/endorse" icon={<FileStack className="w-5 h-5" />} label="Formative papers" value="All papers and their stage" />
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 sm:gap-4 mb-6">
            <StatCard icon={<Clock className="w-4 h-4 text-primary" />} label="My pending" value={submitted} />
            <StatCard icon={<CheckCircle2 className="w-4 h-4 text-primary" />} label="My approved" value={approved} />
            <StatCard icon={<XCircle className="w-4 h-4 text-destructive" />} label="My rejected" value={rejected} />
          </div>

          {['HOD', 'IQA', 'DP_ACADEMICS'].includes(activeRole) && <div className="mb-6"><AttentionList /></div>}

          {/* Role-aware live widgets */}
          {activeRole === 'HOD' && currentUser.hodDepartments.length > 0 && (
            <div className="mb-6"><HodBlock departments={currentUser.hodDepartments} /></div>
          )}
          {activeRole === 'DP_ACADEMICS' && <div className="mb-6"><DpBlock /></div>}
          {activeRole === 'IQA' && <div className="mb-6"><IqaBlock /></div>}
          {activeRole === 'SUPER_ADMIN' && <div className="mb-6"><SuperAdminBlock /></div>}


          {activeRole === 'TRAINER' && (
            <div className="mb-6 space-y-3">
              <h2 className="text-sm font-semibold">What needs your attention?</h2>
              {rejected > 0 ? (
                <Card className="border-destructive/40 bg-destructive/5">
                  <CardContent className="p-3 sm:p-4 space-y-2">
                    <p className="flex items-center gap-2 text-sm font-semibold">
                      <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
                      {rejected} document{rejected === 1 ? '' : 's'} to correct
                    </p>
                    <ul className="divide-y divide-destructive/15">
                      {rejectedDocs.slice(0, 5).map((d) => (
                        <li key={d.id} className="flex items-center gap-2 py-1.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm truncate">{[d.document_type, d.unit_code, d.week_number ? `Week ${d.week_number}` : null].filter(Boolean).join(' · ')}</p>
                            {d.rejection_reason && <p className="text-xs text-muted-foreground truncate">{d.rejection_reason}</p>}
                          </div>
                          <Link to={`/fix/${d.id}`} className="text-xs font-medium underline shrink-0">Review &amp; fix</Link>
                        </li>
                      ))}
                    </ul>
                    {rejected > 5 && <Link to="/submissions" className="text-xs underline">See all {rejected} in My Submissions</Link>}
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardContent className="p-4 flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div><p className="text-sm font-semibold">No rejected documents</p><p className="text-xs text-muted-foreground">Keep your unit records up to date.</p></div>
                  </CardContent>
                </Card>
              )}
              <DueNowCard />
              {missingCount > 0 && (
                <Link to="/teaching" className="block">
                  <Card className="hover:bg-muted/50 transition-colors">
                    <CardContent className="p-4 flex items-center gap-3">
                      <Upload className="w-5 h-5 text-primary shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold">{missingCount} required document{missingCount === 1 ? '' : 's'} not uploaded yet</p>
                        <p className="text-xs text-muted-foreground">Open My teaching: each missing item has its own Upload button.</p>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <QuickLink to="/teaching" icon={<BookOpen className="w-5 h-5" />} label="My teaching" value={`${unitConfigs.length} unit${unitConfigs.length === 1 ? "" : "s"}`} />
                <QuickLink to="/upload" icon={<Upload className="w-5 h-5" />} label="Upload" value="Add document" />
                <QuickLink to="/submissions" icon={<FileText className="w-5 h-5" />} label="Submissions" value={`${docs.length} total`} />
                <QuickLink to="/approved" icon={<Archive className="w-5 h-5" />} label="Approved" value={`${approved} ready`} />
              </div>
            </div>
          )}

          {recentDocs.length > 0 && (
            <>
              <h2 className="text-sm font-semibold mb-3">Recent documents</h2>
              <div className="doc-grid">
                {recentDocs.map(doc => <DocumentCard key={doc.id} doc={doc} />)}
              </div>
            </>
          )}

          {recentDocs.length === 0 && (
            <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">No documents yet</CardContent></Card>
          )}
        </>
      )}
      </div>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <Card>
      <CardContent className="p-3 text-center">
        <div className="flex justify-center mb-1">{icon}</div>
        <p className="text-xl font-bold">{value}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </CardContent>
    </Card>
  );
}


function QuickLink({ to, icon, label, value }: { to: string; icon: React.ReactNode; label: string; value: string }) {
  return (
    <Link to={to}>
      <Card className="h-full hover:border-primary/50 hover:shadow-sm transition-all">
        <CardContent className="p-3">
          <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-2">{icon}</div>
          <p className="text-xs font-semibold">{label}</p>
          <p className="text-[0.6875rem] text-muted-foreground mt-0.5">{value}</p>
        </CardContent>
      </Card>
    </Link>
  );
}
