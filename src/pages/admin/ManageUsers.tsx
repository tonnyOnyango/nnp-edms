import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, UserRole } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/common/PageHeader';
import { PendingAccountsPanel } from '@/components/common/PendingAccountsPanel';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/hooks/use-toast';
import { Search, X, Loader2, Trash2 } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Link } from 'react-router-dom';
import { DEMO_DEPARTMENT, isDemoDepartment } from '@/lib/demo';
import { ClearDemoDataCard } from '@/components/admin/ClearDemoDataCard';
import { EmailSummaryCard } from '@/components/admin/EmailSummaryCard';
import { useDepartments } from '@/hooks/useDepartments';
import { functionErrorMessage } from '@/lib/errorMessage';

const ALL_ROLES: UserRole[] = ['TRAINER', 'HOD', 'DP_ACADEMICS', 'IQA', 'SUPER_ADMIN'];

interface UserWithRoles {
  userId: string;
  profileId: string;
  fullName: string;
  email: string;
  department: string | null;
  section: string | null;
  roles: UserRole[];
}

export default function ManageUsers() {
  const { active: DEPARTMENTS, sectionsOf } = useDepartments();
  const { currentUser, activeRole } = useAuth();
  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [addingRole, setAddingRole] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<UserWithRoles | null>(null);
  const [removing, setRemoving] = useState(false);
  const [demoMove, setDemoMove] = useState<{ user: UserWithRoles; department: string } | null>(null);
  const isSuperAdmin = activeRole === 'SUPER_ADMIN';


  const fetchUsers = async () => {
    setLoading(true);
    const { data: profiles } = await supabase.from('profiles').select('*');
    const { data: roles } = await supabase.from('user_roles').select('*');

    if (profiles) {
      const mapped: UserWithRoles[] = profiles.map(p => ({
        userId: p.user_id,
        profileId: p.id,
        fullName: p.full_name,
        email: p.email,
        department: p.department,
        section: (p as { section?: string | null }).section ?? null,
        roles: (roles?.filter(r => r.user_id === p.user_id).map(r => r.role) as UserRole[]) || [],
      }));
      setUsers(mapped);
    }
    setLoading(false);
  };

  useEffect(() => { fetchUsers(); }, []);

  const addRole = async (userId: string, role: UserRole) => {
    setAddingRole(userId);
    const { error } = await supabase.from('user_roles').insert({ user_id: userId, role });
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Role added' });
      fetchUsers();
    }
    setAddingRole(null);
  };

  const removeRole = async (userId: string, role: UserRole) => {
    const { error } = await supabase.from('user_roles').delete().eq('user_id', userId).eq('role', role);
    if (error) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Role removed' });
      fetchUsers();
    }
  };

  // Moving someone into or out of Demo changes what they can see, so confirm first.
  const requestDepartment = (user: UserWithRoles, department: string) => {
    if (isDemoDepartment(department) !== isDemoDepartment(user.department)) setDemoMove({ user, department });
    else updateDepartment(user.userId, department);
  };

  const updateSection = async (userId: string, section: string) => {
    const { error } = await supabase.rpc('set_profile_section' as never, { _user_id: userId, _section: section } as never);
    if (error) toast({ title: 'Error', description: error.message, variant: 'destructive' });
    else { toast({ title: 'Section updated' }); fetchUsers(); }
  };

  const updateDepartment = async (userId: string, department: string) => {
    const { error } = await supabase.from('profiles').update({ department }).eq('user_id', userId);
    if (error) toast({ title: 'Error', description: error.message, variant: 'destructive' });
    else { toast({ title: 'Department updated' }); fetchUsers(); }
  };

  const confirmRemoveUser = async () => {
    if (!pendingRemoval) return;
    setRemoving(true);
    try {
      const { data, error } = await supabase.functions.invoke('admin-delete-user', {
        body: { user_id: pendingRemoval.userId },
      });
      if (error) throw new Error(await functionErrorMessage(error, data));
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      toast({ title: 'User removed', description: `${pendingRemoval.fullName} no longer has access.` });
      setPendingRemoval(null);
      fetchUsers();
    } catch (e) {
      toast({ title: 'Could not remove user', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setRemoving(false);
    }
  };

  const filtered = users.filter(u =>
    u.fullName.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase()) ||
    (u.department || '').toLowerCase().includes(search.toLowerCase())
  );


  return (
    <div className="space-y-4">
      <PageHeader title="Admin Panel" subtitle="Manage users, roles, and assignments" />
      <PendingAccountsPanel />

      <Tabs defaultValue="users">
        <TabsList className="w-full">
          <TabsTrigger value="users" className="flex-1" asChild>
            <Link to="/admin/users">Users & Roles</Link>
          </TabsTrigger>
          <TabsTrigger value="assignments" className="flex-1" asChild>
            <Link to="/admin/assignments">Assignments</Link>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {isSuperAdmin && (
        <p className="text-sm text-muted-foreground">
          Departments, sections and HODs who head more than one department are set on the{' '}
          <Link to="/admin/departments" className="text-primary underline-offset-2 hover:underline">Departments</Link> page.
        </p>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="Search by name, email, or department..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      <p className="text-xs text-muted-foreground">
        Everyone who signs up starts as a Trainer. Add extra roles here; removing an account
        revokes access immediately while keeping submitted documents and their approval history.
      </p>

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead>Add Role</TableHead>
                {isSuperAdmin && <TableHead className="text-right">Remove</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map(user => {
                const availableRoles = ALL_ROLES.filter(r => !user.roles.includes(r));
                return (
                  <TableRow key={user.userId}>
                    <TableCell>
                      <div>
                        <div className="font-medium text-sm">
                          {user.fullName}
                          {isDemoDepartment(user.department) && <Badge variant="outline" className="ml-2 text-xs border-amber-400 text-amber-700">Demo</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">{user.email}</div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      <Select value={user.department || ''} onValueChange={(v) => requestDepartment(user, v)}>
                        <SelectTrigger className="w-[200px] h-8 text-xs"><SelectValue placeholder="Set department" /></SelectTrigger>
                        <SelectContent>
                          {DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                          {isSuperAdmin && <SelectItem value={DEMO_DEPARTMENT}>Demo (demo accounts)</SelectItem>}
                        </SelectContent>
                      </Select>
                      {sectionsOf(user.department).length > 0 && (
                        <Select value={user.section || ''} onValueChange={(v) => updateSection(user.userId, v)}>
                          <SelectTrigger className="mt-1 w-[200px] h-8 text-xs" aria-label={`Section for ${user.fullName}`}>
                            <SelectValue placeholder="Section not set" />
                          </SelectTrigger>
                          <SelectContent>
                            {sectionsOf(user.department).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {user.roles.length === 0 && <span className="text-xs text-muted-foreground">No roles</span>}
                        {user.roles.map(role => (
                          <Badge key={role} variant="secondary" className="text-xs gap-1">
                            {role}
                            <button onClick={() => removeRole(user.userId, role)} className="hover:text-destructive">
                              <X className="w-3 h-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>
                      {availableRoles.length > 0 && (
                        <Select onValueChange={(val) => addRole(user.userId, val as UserRole)}>
                          <SelectTrigger className="w-[140px] h-8 text-xs">
                            <SelectValue placeholder="Add role..." />
                          </SelectTrigger>
                          <SelectContent>
                            {availableRoles.map(r => (
                              <SelectItem key={r} value={r}>{r}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    {isSuperAdmin && (
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9 text-destructive hover:text-destructive"
                          disabled={user.userId === currentUser?.id}
                          onClick={() => setPendingRemoval(user)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 5 : 4} className="text-center text-muted-foreground py-8">
                    No users found
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {isSuperAdmin && <EmailSummaryCard />}
      {isSuperAdmin && <ClearDemoDataCard />}

      <AlertDialog open={!!demoMove} onOpenChange={(open) => !open && setDemoMove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {demoMove && isDemoDepartment(demoMove.department)
                ? `Make ${demoMove.user.fullName} a demo account?`
                : `Move ${demoMove?.user.fullName} out of Demo?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {demoMove && isDemoDepartment(demoMove.department)
                ? 'A demo account sees only demo data, and its uploads go to the demo Shared Drive. It will no longer see any real documents, including its own. Use this only for practice accounts.'
                : `This account will become a real ${demoMove?.department} account and will no longer see demo data.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (demoMove) updateDepartment(demoMove.user.userId, demoMove.department); setDemoMove(null); }}>
              Change department
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!pendingRemoval} onOpenChange={(open) => !open && setPendingRemoval(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {pendingRemoval?.fullName}?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRemoval?.email} will lose access to the portal immediately. Their submitted
              documents and approval history are kept for the record. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmRemoveUser(); }}
              disabled={removing}
            >
              {removing ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null} Remove user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>

  );
}
