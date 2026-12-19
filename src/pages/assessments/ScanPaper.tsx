import { Navigate, useParams } from 'react-router-dom';
import { QrCode } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { useWording } from '@/hooks/useAssessment';

/**
 * Where a paper's envelope label QR code leads. The Assessment Officer (or the
 * system admin) goes straight to the paper in the print room, ready to issue.
 */
export default function ScanPaper() {
  const { code = '' } = useParams();
  const { currentUser, activeRole, setActiveRole } = useAuth();
  const { wording } = useWording();
  const roles = currentUser?.roles ?? [];
  const officerRole = activeRole === 'EXAM_OFFICER' || activeRole === 'SUPER_ADMIN'
    ? activeRole : roles.find((r) => r === 'EXAM_OFFICER' || r === 'SUPER_ADMIN');
  if (officerRole) {
    if (officerRole !== activeRole) setTimeout(() => setActiveRole(officerRole), 0);
    return <Navigate to={`/assessments/print-room?code=${encodeURIComponent(code)}`} replace />;
  }
  return (
    <div className="mx-auto max-w-md py-8">
      <Card>
        <CardContent className="space-y-2 p-6 text-sm">
          <p className="flex items-center gap-2 text-base font-semibold"><QrCode className="h-5 w-5 text-primary" />Paper {code}</p>
          <p>The {wording.AO.office} scans this label to issue the paper.</p>
          <p className="text-muted-foreground">Collecting and reporting on a paper by scanning its label is coming soon.</p>
        </CardContent>
      </Card>
    </div>
  );
}
