import { toTitleCase, toUnitCode } from '@/lib/textCase';
import { useState } from 'react';
import { IDLE_SIGNOUT_FLAG } from '@/components/layout/IdleLogout';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable/index';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import polytechnicLogo from '@/assets/polytechnic-logo.jpg';
import { Footer } from '@/components/layout/Footer';
import { useDepartments } from '@/hooks/useDepartments';
import { SYSTEM_NAME, SYSTEM_SHORT } from '@/lib/systemName';

export default function Auth() {
  const { active: DEPARTMENTS, sectionsOf } = useDepartments();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  // Shown once after the idle timer signed this person out.
  const [idleSignedOut] = useState(() => {
    try {
      const v = sessionStorage.getItem(IDLE_SIGNOUT_FLAG) === '1';
      sessionStorage.removeItem(IDLE_SIGNOUT_FLAG);
      return v;
    } catch { return false; }
  });
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [pfNumber, setPfNumber] = useState('');
  const [department, setDepartment] = useState('');
  const [section, setSection] = useState('');
  /** Email of the account just created: shows the next steps instead of the form. */
  const [signedUp, setSignedUp] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: loginEmail,
      password: loginPassword,
    });
    setLoading(false);
    if (error) {
      toast({ title: 'Login failed', description: error.message, variant: 'destructive' });
    } else {
      const back = sessionStorage.getItem('adams.after-login');
      sessionStorage.removeItem('adams.after-login');
      navigate(back && back.startsWith('/p/') ? back : '/');
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName || !pfNumber.trim() || !department || (sectionsOf(department).length > 0 && !section)) {
      toast({ title: 'Missing fields', description: 'Please fill in all fields', variant: 'destructive' });
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.signUp({
      email: signupEmail,
      password: signupPassword,
      options: {
        emailRedirectTo: window.location.origin,
        data: {
          full_name: fullName,
          pf_number: pfNumber,
          department: department,
          section: section || null,
        },
      },
    });
    setLoading(false);
    if (error) {
      toast({ title: 'Signup failed', description: error.message, variant: 'destructive' });
    } else {
      setSignedUp(signupEmail.trim());
      setSignupPassword('');
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(resetEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (error) {
      toast({ title: 'Reset failed', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Check your email', description: 'A password reset link has been sent.' });
      setResetMode(false);
    }
  };

  // "Continue with Google" is off unless the build sets VITE_GOOGLE_SIGNIN=true:
  // staff signed in to several Google accounts in Chrome ended up with more
  // than one account, so ADAMS uses email sign-up with approval.
  const googleEnabled = import.meta.env.VITE_GOOGLE_SIGNIN === 'true';

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    // Self-hosted builds set VITE_AUTH_MODE=supabase to use Supabase's own
    // Google OAuth; Lovable Cloud keeps using the Lovable auth bridge.
    if (import.meta.env.VITE_AUTH_MODE === 'supabase') {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
      if (error) {
        toast({ title: 'Google sign-in failed', description: error.message, variant: 'destructive' });
        setGoogleLoading(false);
      }
      return;
    }
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });

    if (result.error) {
      toast({ title: 'Google sign-in failed', description: String(result.error), variant: 'destructive' });
      setGoogleLoading(false);
      return;
    }

    if (result.redirected) {
      return;
    }

    navigate('/');
    setGoogleLoading(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <div className="flex-1 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <img src={polytechnicLogo} alt="Nyamira National Polytechnic" className="w-20 h-20 mx-auto object-contain mb-2" />
          <CardTitle className="text-xl font-bold text-primary">The Nyamira National Polytechnic</CardTitle>
          <p className="text-xs text-secondary font-medium">Home of Innovation</p>
          <p className="text-sm text-muted-foreground mt-2">{SYSTEM_NAME} ({SYSTEM_SHORT})</p>
        </CardHeader>
        <CardContent>
          {idleSignedOut && (
            <p role="status" className="mb-4 rounded-md border border-amber-500/40 bg-amber-50 dark:bg-amber-950/20 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
              You were signed out after a period of inactivity. Please sign in again.
            </p>
          )}
          {googleEnabled && (<>
          <Button
            variant="outline"
            className="w-full touch-target mb-4 gap-2"
            onClick={handleGoogleSignIn}
            disabled={googleLoading}
          >
            {googleLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <svg className="w-4 h-4" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
            )}
            Continue with Google
          </Button>

          <div className="relative mb-4">
            <Separator />
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-card px-2 text-xs text-muted-foreground">
              or
            </span>
          </div>
          </>)}

          <Tabs defaultValue="login">
            <TabsList className="w-full mb-4">
              <TabsTrigger value="login" className="flex-1">Login</TabsTrigger>
              <TabsTrigger value="signup" className="flex-1">Sign up</TabsTrigger>
            </TabsList>

            <TabsContent value="login">
              {resetMode ? (
                <form onSubmit={handleResetRequest} className="space-y-4">
                  <div>
                    <Label>Email</Label>
                    <Input type="email" value={resetEmail} onChange={e => setResetEmail(e.target.value)} placeholder="you@institution.ac.ke" required className="mt-1" />
                    <p className="text-xs text-muted-foreground mt-2">
                      We'll send a password reset link to this email.
                    </p>
                  </div>
                  <Button type="submit" className="w-full touch-target" disabled={loading}>
                    {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Send reset link
                  </Button>
                  <button
                    type="button"
                    onClick={() => setResetMode(false)}
                    className="w-full text-sm text-muted-foreground hover:text-foreground"
                  >
                    Back to login
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <Label>Email</Label>
                    <Input type="email" value={loginEmail} onChange={e => setLoginEmail(e.target.value)} placeholder="you@institution.ac.ke" required className="mt-1" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <Label>Password</Label>
                      <button
                        type="button"
                        onClick={() => { setResetEmail(loginEmail); setResetMode(true); }}
                        className="text-xs text-primary hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <Input type="password" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} placeholder="••••••••" required className="mt-1" />
                  </div>
                  <Button type="submit" className="w-full touch-target" disabled={loading}>
                    {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Login
                  </Button>
                </form>
              )}
            </TabsContent>

            <TabsContent value="signup">
              {signedUp ? (
                <div role="status" className="space-y-3 text-sm">
                  <p className="font-semibold">Account created. Two steps left:</p>
                  <ol className="list-decimal pl-5 space-y-1.5">
                    <li>Open the email sent to <strong className="break-all">{signedUp}</strong> and click the activation link. Check Spam if it is not in the Inbox.</li>
                    <li>Your HOD or the system administrator approves your account. You can sign in after step 1 to see its status.</li>
                  </ol>
                  <p className="rounded-md border border-amber-500/40 bg-amber-50 dark:bg-amber-950/20 px-3 py-2 text-amber-900 dark:text-amber-100">
                    Please do not sign up again with another email. Forgot your password? Use <strong>Login → Forgot password?</strong> with this email.
                  </p>
                  <Button variant="outline" className="w-full touch-target" onClick={() => setSignedUp(null)}>Back</Button>
                </div>
              ) : (
              <form onSubmit={handleSignup} className="space-y-4">
                <div>
                  <Label>Full name</Label>
                  <Input value={fullName} onChange={e => setFullName(e.target.value)} onBlur={() => setFullName(toTitleCase(fullName))} placeholder="John Doe" required className="mt-1" />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input type="email" value={signupEmail} onChange={e => setSignupEmail(e.target.value)} placeholder="you@institution.ac.ke" required className="mt-1" />
                </div>
                <div>
                  <Label>PF Number</Label>
                  <Input value={pfNumber} onChange={e => setPfNumber(e.target.value)} onBlur={() => setPfNumber(toUnitCode(pfNumber))} placeholder="PF001" required className="mt-1" />
                </div>
                <div>
                  <Label>Department</Label>
                  <Select value={department} onValueChange={(v) => { setDepartment(v); setSection(''); }} required>
                    <SelectTrigger className="mt-1"><SelectValue placeholder="Select your department" /></SelectTrigger>
                    <SelectContent>
                      {DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {sectionsOf(department).length > 0 && (
                  <div>
                    <Label>Section</Label>
                    <Select value={section} onValueChange={setSection} required>
                      <SelectTrigger className="mt-1"><SelectValue placeholder="Select your section" /></SelectTrigger>
                      <SelectContent>
                        {sectionsOf(department).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div>
                  <Label>Password</Label>
                  <Input type="password" value={signupPassword} onChange={e => setSignupPassword(e.target.value)} placeholder="Min 6 characters" required minLength={6} className="mt-1" />
                </div>
                <Button type="submit" className="w-full touch-target" disabled={loading}>
                  {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Sign Up
                </Button>
              </form>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      </div>
      <Footer />
    </div>
  );
}
