import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { AppShell } from "@/components/layout/AppShell";
import Auth from "./pages/Auth";
import ResetPassword from "./pages/ResetPassword";
import Dashboard from "./pages/Dashboard";
import MyTeaching from "./pages/trainer/MyTeaching";
import UploadDocuments from "./pages/trainer/UploadDocuments";
import FixRejected from "./pages/trainer/FixRejected";
import MySubmissions from "./pages/trainer/MySubmissions";
import ApprovedDocuments from "./pages/trainer/ApprovedDocuments";
import DepartmentQueue from "./pages/hod/DepartmentQueue";
import HodDashboard from "./pages/hod/Dashboard";
import ApprovalQueue from "./pages/dp/ApprovalQueue";
import ArchiveScreen from "./pages/iqa/ArchiveScreen";
import ReviewQueue from "./pages/iqa/ReviewQueue";
import Courses from "./pages/admin/Courses";
import ManageUsers from "./pages/admin/ManageUsers";
import Departments from "./pages/admin/Departments";
import ApprovedArchive from "./pages/ApprovedArchive";
import ManageAssignments from "./pages/admin/ManageAssignments";
import SystemSetup from "./pages/admin/SystemSetup";
import Assessments from "./pages/assessments/Assessments";
import MyAssessments from "./pages/assessments/MyAssessments";
import Committees from "./pages/hod/Committees";
import MyCommittee from "./pages/committee/MyCommittee";
import Sitting from "./pages/committee/Sitting";
import Endorse from "./pages/assessments/Endorse";
import PrintRoom from "./pages/assessments/PrintRoom";
import Received from "./pages/assessments/Received";
import Timetables from "./pages/assessments/Timetables";
import SystemBackups from "./pages/admin/SystemBackups";
import ApprovalPolicies from "./pages/admin/ApprovalPolicies";
import AuditLog from "./pages/admin/AuditLog";
import OffloadSchedules from "./pages/admin/OffloadSchedules";
import StorageAudit from "./pages/admin/StorageAudit";
import IntegrationHealth from "./pages/admin/IntegrationHealth";
import SessionConfig from "./pages/admin/SessionConfig";
import Templates from "./pages/admin/Templates";
import EfficiencyDashboard from "./pages/admin/EfficiencyDashboard";
import AllDocuments from "./pages/admin/AllDocuments";
import StampLayouts from "./pages/admin/StampLayouts";

import Reports from "./pages/Reports";
import ProfileSettings from "./pages/ProfileSettings";
import Notifications from "./pages/Notifications";
import Help from "./pages/Help";
import { AccountPending, PendingShell } from "./pages/AccountPending";
import VerifyDocument from "./pages/VerifyDocument";
import VerifyPack from "./pages/VerifyPack";
import VerifierPacks from "./pages/iqa/VerifierPacks";
import Verifiers from "./pages/iqa/Verifiers";
import PackReviews from "./pages/iqa/PackReviews";
import PackCapacity from "./pages/iqa/PackCapacity";
import BulkAssign from "./pages/iqa/BulkAssign";
import NotFound from "./pages/NotFound";
import ScanPaper from "./pages/assessments/ScanPaper";
import { Loader2 } from "lucide-react";

/** The audit log's old address, with its filters (e.g. ?denied=1). */
function ToAuditLog() {
  const { search } = useLocation();
  return <Navigate to={`/admin/audit${search}`} replace />;
}

const queryClient = new QueryClient();

function ProtectedRoutes() {
  const { user, currentUser, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    // A scanned label comes back to its paper after signing in.
    if (location.pathname.startsWith('/p/')) sessionStorage.setItem('adams.after-login', location.pathname);
    return <Navigate to="/auth" replace />;
  }

  // New accounts wait for approval: they may only complete their profile.
  if (currentUser && currentUser.accountStatus !== 'APPROVED') {
    return (
      <PendingShell>
        <Routes>
          <Route path="/profile" element={<ProfileSettings />} />
          <Route path="*" element={<AccountPending />} />
        </Routes>
      </PendingShell>
    );
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/teaching" element={<MyTeaching />} />
        <Route path="/upload" element={<UploadDocuments />} />
        <Route path="/teaching/:assignmentId" element={<UploadDocuments />} />
        <Route path="/submissions" element={<MySubmissions />} />
        <Route path="/fix/:id" element={<FixRejected />} />
        <Route path="/approved" element={<ApprovedDocuments />} />
        <Route path="/hod/queue" element={<DepartmentQueue />} />
        <Route path="/hod/dashboard" element={<HodDashboard />} />
        <Route path="/dp/queue" element={<ApprovalQueue />} />
        <Route path="/iqa/review" element={<ReviewQueue />} />
        <Route path="/iqa/archive" element={<ArchiveScreen />} />
        <Route path="/iqa/verifier-packs" element={<VerifierPacks />} />
        <Route path="/iqa/verifiers" element={<Verifiers />} />
        <Route path="/iqa/packs/:packId/reviews" element={<PackReviews />} />
        <Route path="/iqa/pack-capacity" element={<PackCapacity />} />
        <Route path="/iqa/bulk-assign" element={<BulkAssign />} />
        <Route path="/admin/users" element={<ManageUsers />} />
        <Route path="/admin/departments" element={<Departments />} />
        <Route path="/archive" element={<ApprovedArchive />} />
        <Route path="/admin/assignments" element={<ManageAssignments />} />
        <Route path="/admin/exports" element={<Navigate to="/archive" replace />} />
        <Route path="/admin/setup" element={<SystemSetup />} />
        <Route path="/admin/backups" element={<SystemBackups />} />
        <Route path="/admin/policies" element={<ApprovalPolicies />} />
        <Route path="/admin/audit" element={<AuditLog />} />
        <Route path="/admin/audit-log" element={<ToAuditLog />} />
        <Route path="/admin/offload-schedules" element={<OffloadSchedules />} />
        <Route path="/admin/storage-audit" element={<StorageAudit />} />
        <Route path="/admin/integration-health" element={<IntegrationHealth />} />
        <Route path="/admin/session-config" element={<SessionConfig />} />
        <Route path="/admin/templates" element={<Templates />} />
        <Route path="/admin/courses" element={<Courses />} />
        <Route path="/admin/efficiency" element={<EfficiencyDashboard />} />
        <Route path="/admin/documents" element={<AllDocuments />} />
        <Route path="/admin/stamp-layouts" element={<StampLayouts />} />

        <Route path="/assessments" element={<Assessments />} />
        <Route path="/assessments/mine" element={<MyAssessments />} />
        <Route path="/hod/committees" element={<Committees />} />
        <Route path="/committee" element={<MyCommittee />} />
        <Route path="/committee/sitting/:id" element={<Sitting />} />
        <Route path="/assessments/endorse" element={<Endorse />} />
        <Route path="/assessments/print-room" element={<PrintRoom />} />
        <Route path="/assessments/received" element={<Received />} />
        <Route path="/assessments/timetables" element={<Timetables />} />
        <Route path="/p/:code" element={<ScanPaper />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/profile" element={<ProfileSettings />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/help" element={<Help />} />
        <Route path="/verify/:documentId" element={<VerifyDocument />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AppShell>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      {/* On phones, keep pop-ups above the bottom navigation bar. */}
      <Sonner mobileOffset={{ bottom: '5rem' }} />
      <BrowserRouter>
        <AuthProvider>
          <Routes>
          <Route path="/auth" element={<Auth />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify/pack" element={<VerifyPack />} />
          <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
