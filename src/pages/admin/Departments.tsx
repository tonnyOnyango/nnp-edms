import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, X, Building2, Layers, UserCog } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useDepartments } from '@/hooks/useDepartments';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';

type HodAssignment = { id: string; user_id: string; department: string; ends_on: string | null; note: string | null };
type HodPerson = { user_id: string; full_name: string; department: string | null };

const today = () => new Date().toISOString().slice(0, 10);

/** System admin: departments, their sections, and HODs who head more than one department. */
export default function Departments() {
  const { currentUser, loading } = useAuth();
  const qc = useQueryClient();
  const { all, sections, isLoading } = useDepartments();
  const refresh = () => qc.invalidateQueries({ queryKey: ['departments'] });

  const [newDept, setNewDept] = useState('');
  const [sectionDraft, setSectionDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const fail = (title: string, e: { message: string }) =>
    toast({ title, description: e.message, variant: 'destructive' });

  const addDepartment = async () => {
    const name = newDept.trim().replace(/\s+/g, ' ');
    if (name.length < 2) return;
    if (all.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
      toast({ title: 'That department is already listed' });
      return;
    }
    setBusy(true);
    const order = Math.max(0, ...all.map((d) => d.sort_order)) + 1;
    const { error } = await supabase.from('departments' as never).insert({ name, sort_order: order } as never);
    setBusy(false);
    if (error) return fail('Could not add the department', error);
    setNewDept('');
    toast({ title: `${name} added` });
    refresh();
  };

  const setDeptActive = async (name: string, active: boolean) => {
    const { error } = await supabase.from('departments' as never).update({ active } as never).eq('name' as never, name as never);
    if (error) return fail('Could not update the department', error);
    toast({ title: active ? `${name} switched on` : `${name} switched off`, description: active ? undefined : 'Existing records keep it; it is no longer offered in lists.' });
    refresh();
  };

  const addSection = async (department: string) => {
    const name = (sectionDraft[department] || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) return;
    const { error } = await supabase.from('department_sections' as never).insert({
      department, name, sort_order: sections.filter((s) => s.department === department).length + 1,
    } as never);
    if (error) return fail('Could not add the section', error);
    setSectionDraft((d) => ({ ...d, [department]: '' }));
    refresh();
  };

  const setSectionActive = async (id: string, active: boolean) => {
    const { error } = await supabase.from('department_sections' as never).update({ active } as never).eq('id' as never, id as never);
    if (error) return fail('Could not update the section', error);
    refresh();
  };

  // HOD assignments
  const hodQuery = useQuery({
    queryKey: ['hod-assignments'],
    queryFn: async () => {
      const [a, r] = await Promise.all([
        supabase.from('hod_departments' as never).select('id, user_id, department, ends_on, note').order('department' as never),
        supabase.from('user_roles').select('user_id').eq('role', 'HOD'),
      ]);
      const ids = Array.from(new Set((r.data || []).map((x) => x.user_id)));
      const p = ids.length
        ? await supabase.from('profiles').select('user_id, full_name, department').in('user_id', ids)
        : { data: [] as HodPerson[] };
      return {
        assignments: (a.data || []) as unknown as HodAssignment[],
        hods: ((p.data || []) as HodPerson[]).sort((x, y) => x.full_name.localeCompare(y.full_name)),
      };
    },
  });
  const hods = useMemo(() => hodQuery.data?.hods ?? [], [hodQuery.data]);
  const assignments = hodQuery.data?.assignments ?? [];
  const nameOf = (uid: string) => hods.find((h) => h.user_id === uid)?.full_name ?? 'Unknown person';

  const [hodUser, setHodUser] = useState('');
  const [hodDept, setHodDept] = useState('');
  const [hodEnds, setHodEnds] = useState('');
  const [hodNote, setHodNote] = useState('');
  const chosenHod = hods.find((h) => h.user_id === hodUser);
  const deptChoices = all.filter((d) => d.active && d.name !== chosenHod?.department).map((d) => d.name);

  const assign = async () => {
    if (!hodUser || !hodDept) return;
    setBusy(true);
    const { error } = await supabase.from('hod_departments' as never).insert({
      user_id: hodUser, department: hodDept, ends_on: hodEnds || null, note: hodNote.trim() || null,
    } as never);
    setBusy(false);
    if (error) {
      return fail('Could not assign the department',
        error.message.includes('duplicate') ? { message: 'This HOD already heads that department.' } : error);
    }
    toast({ title: `${nameOf(hodUser)} now also heads ${hodDept}`, description: 'They see it the next time they sign in or reload.' });
    setHodDept(''); setHodEnds(''); setHodNote('');
    qc.invalidateQueries({ queryKey: ['hod-assignments'] });
  };

  const unassign = async (a: HodAssignment) => {
    const { error } = await supabase.from('hod_departments' as never).delete().eq('id' as never, a.id as never);
    if (error) return fail('Could not remove the assignment', error);
    toast({ title: `${nameOf(a.user_id)} no longer heads ${a.department}` });
    qc.invalidateQueries({ queryKey: ['hod-assignments'] });
  };

  if (loading) return null;
  if (!currentUser?.roles.includes('SUPER_ADMIN')) return <Navigate to="/" replace />;

  return (
    <div className="space-y-6">
      <PageHeader title="Departments" subtitle="Departments, their sections, and HODs who head more than one department" />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><Building2 className="h-5 w-5 text-primary" /> Departments and sections</CardTitle>
          <p className="text-sm text-muted-foreground">
            People choose from the departments switched on here. A department can't be renamed, because documents and Drive folders use its name:
            add the new name and switch the old one off. Sections are optional; trainers in a department with sections are asked to pick one.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={newDept}
              onChange={(e) => setNewDept(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') addDepartment(); }}
              placeholder="New department name"
              aria-label="New department name"
              className="sm:max-w-md"
            />
            <Button onClick={addDepartment} disabled={busy || newDept.trim().length < 2}>
              <Plus className="h-4 w-4 mr-1" /> Add department
            </Button>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
          ) : (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,26rem),1fr))]">
              {all.map((d) => {
                const own = sections.filter((s) => s.department === d.name);
                return (
                  <div key={d.name} className={`rounded-lg border p-3 space-y-3 ${d.active ? '' : 'bg-muted/40'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium break-words">{d.name}</p>
                        {!d.active && <p className="text-sm text-muted-foreground">Switched off: not offered in lists</p>}
                      </div>
                      <label className="flex items-center gap-2 text-sm shrink-0">
                        <Switch checked={d.active} onCheckedChange={(v) => setDeptActive(d.name, v)} aria-label={`${d.name} in use`} />
                        {d.active ? 'On' : 'Off'}
                      </label>
                    </div>

                    <div className="space-y-2">
                      <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Layers className="h-4 w-4" /> Sections</p>
                      {own.length === 0 && <p className="text-sm text-muted-foreground">No sections.</p>}
                      <div className="flex flex-wrap gap-2">
                        {own.map((s) => (
                          <Badge
                            key={s.id}
                            variant={s.active ? 'secondary' : 'outline'}
                            className={`gap-1 text-sm font-normal ${s.active ? '' : 'line-through opacity-70'}`}
                          >
                            {s.name}
                            <button
                              type="button"
                              className="ml-1 rounded hover:text-destructive"
                              onClick={() => setSectionActive(s.id, !s.active)}
                              aria-label={s.active ? `Switch off section ${s.name}` : `Switch on section ${s.name}`}
                              title={s.active ? 'Switch off' : 'Switch on'}
                            >
                              {s.active ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                            </button>
                          </Badge>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <Input
                          value={sectionDraft[d.name] || ''}
                          onChange={(e) => setSectionDraft((x) => ({ ...x, [d.name]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') addSection(d.name); }}
                          placeholder="Add a section"
                          aria-label={`New section for ${d.name}`}
                          className="h-9"
                        />
                        <Button size="sm" variant="outline" className="h-9" onClick={() => addSection(d.name)}
                          disabled={(sectionDraft[d.name] || '').trim().length < 2}>
                          Add
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><UserCog className="h-5 w-5 text-primary" /> HODs heading more than one department</CardTitle>
          <p className="text-sm text-muted-foreground">
            A HOD always heads the department on their profile. Here you can give them another one, with one account.
            They then verify that department's documents too, while its reports, exports and Drive folders stay separate.
            Add an end date for an acting HOD; the department drops off by itself after that day.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1.5">
              <Label>HOD</Label>
              <Select value={hodUser} onValueChange={(v) => { setHodUser(v); setHodDept(''); }}>
                <SelectTrigger><SelectValue placeholder={hods.length ? 'Choose a HOD' : 'No one has the HOD role'} /></SelectTrigger>
                <SelectContent>
                  {hods.map((h) => (
                    <SelectItem key={h.user_id} value={h.user_id}>{h.full_name}{h.department ? ` (${h.department})` : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Also heads</Label>
              <Select value={hodDept} onValueChange={setHodDept} disabled={!hodUser}>
                <SelectTrigger><SelectValue placeholder="Choose a department" /></SelectTrigger>
                <SelectContent>
                  {deptChoices.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hod-ends">Until (optional)</Label>
              <Input id="hod-ends" type="date" min={today()} value={hodEnds} onChange={(e) => setHodEnds(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hod-note">Note (optional)</Label>
              <Input id="hod-note" value={hodNote} onChange={(e) => setHodNote(e.target.value)} placeholder="e.g. Acting, memo ref." />
            </div>
          </div>
          <Button onClick={assign} disabled={busy || !hodUser || !hodDept}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Plus className="h-4 w-4 mr-1" />} Assign department
          </Button>

          {assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No HOD heads more than one department.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {assignments.map((a) => {
                const ended = !!a.ends_on && a.ends_on < today();
                return (
                  <li key={a.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium">{nameOf(a.user_id)} <span className="font-normal text-muted-foreground">also heads</span> {a.department}</p>
                      <p className="text-sm text-muted-foreground">
                        {a.ends_on ? (ended ? `Ended ${a.ends_on}` : `Until ${a.ends_on}`) : 'No end date'}
                        {a.note ? ` • ${a.note}` : ''}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => unassign(a)} className="self-start sm:self-auto">
                      Remove
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
