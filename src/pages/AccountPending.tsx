import { Link, useLocation } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useProfileCompleteness } from '@/hooks/useProfileCompleteness';
import polytechnicLogo from '@/assets/polytechnic-logo.jpg';
import { Clock, LogOut, UserCircle, XCircle } from 'lucide-react';
import { SYSTEM_NAME, SYSTEM_SHORT } from '@/lib/systemName';

/** Minimal layout for accounts that are waiting for approval. */
export function PendingShell({ children }: { children: React.ReactNode }) {
  const { signOut } = useAuth();
  const { pathname } = useLocation();
  return (
    <div className="min-h-[100dvh] bg-background">
      <header className="border-b bg-card">
        <div className="page-container flex items-center gap-3 py-3">
          <img src={polytechnicLogo} alt="" className="w-9 h-9 object-contain" />
          <p className="flex-1 text-sm font-semibold text-primary">{SYSTEM_NAME} ({SYSTEM_SHORT})</p>
          {pathname === '/profile' && (
            <Button asChild size="sm" variant="ghost"><Link to="/">Account status</Link></Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => signOut()} className="gap-1">
            <LogOut className="w-4 h-4" /> Sign out
          </Button>
        </div>
      </header>
      <main className="page-container py-6 sm:py-10">{children}</main>
    </div>
  );
}

export function AccountPending() {
  const { currentUser } = useAuth();
  const profile = useProfileCompleteness();
  if (!currentUser) return null;
  const rejected = currentUser.accountStatus === 'REJECTED';

  return (
    <Card className="max-w-xl mx-auto">
      <CardContent className="p-6 text-center">
        {rejected
          ? <XCircle className="w-10 h-10 mx-auto text-destructive" />
          : <Clock className="w-10 h-10 mx-auto text-amber-500" />}
        <h1 className="mt-3 text-xl font-bold">
          {rejected ? 'Your account was not approved' : 'Your account is waiting for approval'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {rejected
            ? 'Please contact your HOD or the system administrator.'
            : `Your HOD${currentUser.department ? ` (${currentUser.department})` : ''} or the system administrator will approve it. You can sign in again later to check.`}
        </p>
        {rejected && currentUser.accountReviewNote && (
          <p className="mt-3 text-sm italic">"{currentUser.accountReviewNote}"</p>
        )}
        {!rejected && !profile.loading && (!profile.complete || profile.sectionMissing) && (
          <div className="mt-4 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-left">
            Meanwhile, complete your profile so your HOD can find you. Missing: <strong>{[...profile.missing, ...(profile.sectionMissing ? ['section'] : [])].join(', ')}</strong>.
          </div>
        )}
        <Button asChild variant="outline" className="mt-5 gap-2">
          <Link to="/profile"><UserCircle className="w-4 h-4" /> {rejected ? 'View profile' : 'Complete my profile'}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
