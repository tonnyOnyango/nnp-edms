import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import type { Tables } from '@/integrations/supabase/types';

// The role a person last switched to, per user, so it survives the hourly
// token refresh (which reloads the profile) and page reloads.
const ROLE_KEY = (userId: string) => `edms-active-role:${userId}`;

export type UserRole = 'TRAINER' | 'HOD' | 'DP_ACADEMICS' | 'IQA' | 'SUPER_ADMIN' | 'EXAM_OFFICER';

export interface AppUser {
  id: string; // auth user id
  profileId: string;
  name: string;
  email: string;
  pfNumber: string | null;
  department: string | null;
  /** Section within the department, where the department has sections. */
  section: string | null;
  /** Departments this person heads as HOD: their own plus any the admin assigned. Empty if not a HOD. */
  hodDepartments: string[];
  roles: UserRole[];
  /** New self sign-ups wait for approval by their HOD or the system administrator. */
  accountStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  accountReviewNote: string | null;
}

interface AuthContextType {
  user: SupabaseUser | null;
  currentUser: AppUser | null;
  activeRole: UserRole;
  setActiveRole: (role: UserRole) => void;
  loading: boolean;
  signOut: () => Promise<void>;
  /** Reload the profile after the person changes it (department, section, name). */
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [activeRole, setActiveRoleState] = useState<UserRole>('TRAINER');
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (authUser: SupabaseUser) => {
    // Fetch profile (with one retry for fault tolerance)
    let profile = null;
    for (let attempt = 0; attempt < 2 && !profile; attempt++) {
      const { data } = await supabase.from('profiles').select('*').eq('user_id', authUser.id).maybeSingle();
      profile = data;
      if (!profile && attempt === 0) await new Promise(r => setTimeout(r, 600));
    }

    // Auto-bootstrap super admin for designated email
    if (authUser.email?.toLowerCase() === 'tonny.omondi@nyamirapoly.ac.ke') {
      try { await supabase.rpc('bootstrap_super_admin' as never, { target_email: authUser.email } as never); } catch { /* already set */ }
    }

    // Fetch roles
    const { data: roles } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', authUser.id);

    const userRoles = (roles?.map(r => r.role) as UserRole[]) || ['TRAINER'];

    // Departments headed (own + assigned). Falls back to the profile department
    // if the database doesn't have hod_departments_of yet.
    let hodDepartments: string[] = [];
    if (userRoles.includes('HOD')) {
      const { data: depts, error: deptErr } = await supabase.rpc('hod_departments_of' as never, { _user_id: authUser.id } as never);
      hodDepartments = !deptErr && Array.isArray(depts)
        ? (depts as string[])
        : (profile?.department ? [profile.department] : []);
    }

    setCurrentUser({
      id: authUser.id,
      profileId: profile?.id ?? authUser.id,
      name: profile?.full_name ?? authUser.email ?? 'User',
      email: profile?.email ?? authUser.email ?? '',
      pfNumber: profile?.pf_number ?? null,
      department: profile?.department ?? null,
      section: (profile as { section?: string | null } | null)?.section ?? null,
      hodDepartments,
      roles: userRoles.length > 0 ? userRoles : ['TRAINER'],
      // Missing column (before the migration) or a system administrator: approved.
      accountStatus: userRoles.includes('SUPER_ADMIN')
        ? 'APPROVED'
        : ((profile as { account_status?: AppUser['accountStatus'] } | null)?.account_status ?? 'APPROVED'),
      accountReviewNote: (profile as { account_review_note?: string | null } | null)?.account_review_note ?? null,
    });
    const allowed = userRoles.length > 0 ? userRoles : (['TRAINER'] as UserRole[]);
    let saved: string | null = null;
    try { saved = localStorage.getItem(ROLE_KEY(authUser.id)); } catch { /* storage blocked */ }
    setActiveRoleState(saved && allowed.includes(saved as UserRole) ? (saved as UserRole) : allowed[0]);
  }, []);

  const setActiveRole = useCallback((role: UserRole) => {
    setActiveRoleState(role);
    if (user) {
      try { localStorage.setItem(ROLE_KEY(user.id), role); } catch { /* storage blocked */ }
    }
  }, [user]);

  useEffect(() => {
    // Get initial session
    // Stay in the loading state until the profile and roles are known, so
    // role-guarded pages opened directly (refresh, shared link) don't
    // redirect before the roles arrive.
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        try { await loadProfile(session.user); } catch { /* fall through */ }
      }
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        // Not awaited: Supabase calls must not be awaited inside this callback.
        loadProfile(session.user).catch(() => {}).finally(() => setLoading(false));
      } else {
        setCurrentUser(null);
        setLoading(false);
        // Start the idle clock afresh for whoever signs in next.
        try { localStorage.removeItem('edms-last-activity'); } catch { /* storage blocked */ }
      }
    });

    return () => subscription.unsubscribe();
  }, [loadProfile]);

  const refreshProfile = useCallback(async () => {
    if (user) await loadProfile(user).catch(() => {});
  }, [user, loadProfile]);

  const signOut = useCallback(async () => {
    // If the server can't be reached, still clear this browser's session.
    const { error } = await supabase.auth.signOut().catch((e) => ({ error: e }));
    if (error) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    setCurrentUser(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, currentUser, activeRole, setActiveRole, loading, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
