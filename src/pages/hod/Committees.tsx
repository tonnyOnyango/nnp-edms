import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Power, Search, Trash2, UsersRound } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useDepartments } from '@/hooks/useDepartments';
import { useAssessmentSettings } from '@/hooks/useAssessment';
import { isDemoDepartment } from '@/lib/demo';
import {
  COMMITTEE_ROLES, notReadyReason, roleLabel, useCommitteesOverview, useDeleteCommittee, useMoveTool,
  useSaveCommittee, useSetCommitteeActive,
  type Committee, type CommitteePaper, type CommitteeRole, type DepartmentPerson,
} from '@/hooks/useCommittees';

const NO_SECTION = 'No section yet';

export default function Committees() {
  const { currentUser, activeRole } = useAuth();
  const { active: allDepartments, sectionsOf } = useDepartments();
  const isAdmin = activeRole === 'SUPER_ADMIN';
  const choices = useMemo(() => {
    if (isAdmin) return isDemoDepartment(currentUser?.department) ? ['Demo'] : allDepartments;
    return currentUser?.hodDepartments ?? [];
  }, [isAdmin, allDepartments, currentUser]);
  const [department, setDepartment] = useState('');
  useEffect(() => { if (!department && choices.length) setDepartment(choices[0]); }, [choices, department]);

  const { data, isLoading, error } = useCommitteesOverview(department || null);
  const { data: settings } = useAssessmentSettings();
  const minimum = (settings as { minimum_committee_size?: number } | undefined)?.minimum_committee_size ?? 3;
  const [editing, setEditing] = useState<Committee | 'new' | null>(null);
  const sections = sectionsOf(department);

  if (activeRole !== 'HOD' && !isAdmin) {
    return (<div><PageHeader title="Validation committees" /><p className="text-sm text-muted-foreground">This page is for HODs.</p></div>);
  }

  const committees = data?.committees ?? [];
  const papers = data?.papers ?? [];
  const waiting = papers.filter((p) => p.status === 'SUBMITTED' && !p.committee_id);
  const ready = committees.filter((c) => c.active && !c.not_ready);
  const noSection = (data?.people ?? []).filter((p) => !p.section).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Validation committees"
        subtitle="Set up the committees that validate formative assessments in your department"
        action={department ? <Button onClick={() => setEditing('new')}><Plus className="mr-1 h-4 w-4" />New committee</Button> : undefined}
      />

      {choices.length > 1 && (
        <div className="max-w-sm">
          <Label>Department</Label>
          <Select value={department} onValueChange={setDepartment}>
            <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>{choices.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}

      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        {sections.length
          ? <>Sections in {department}: <strong>{sections.join(', ')}</strong>. They guide who sits on which committee; you can add anyone from the department.</>
          : <>{department} has no sections, so one committee can cover the whole department.</>}
        {' '}A committee needs an odd number of members (at least {minimum}), with a Chair and a Secretary.
        {sections.length > 0 && noSection > 0 && <> {noSection} {noSection === 1 ? 'person has' : 'people have'} not chosen a section yet.</>}
      </div>

      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isLoading && <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}

      {waiting.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-amber-600" />Papers without a committee ({waiting.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {!ready.length && <p className="text-sm text-muted-foreground">Set up a committee that is ready; waiting papers go to it when you save.</p>}
            <PaperList papers={waiting} committees={ready} />
          </CardContent>
        </Card>
      )}

      {!isLoading && !committees.length && (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No committees yet. Choose <strong>New committee</strong> to set one up.</CardContent></Card>
      )}

      {committees.map((c) => (
        <CommitteeCard key={c.id} committee={c} department={department} activeSections={sections}
          papers={papers.filter((p) => p.committee_id === c.id && p.status === 'SUBMITTED')}
          others={ready.filter((x) => x.id !== c.id)} onEdit={() => setEditing(c)} />
      ))}

      {editing && data && (
        <CommitteeDialog
          key={editing === 'new' ? 'new' : editing.id}
          department={department}
          committee={editing === 'new' ? null : editing}
          people={data.people}
          sections={sections}
          minimum={minimum}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PaperList({ papers, committees }: { papers: CommitteePaper[]; committees: Committee[] }) {
  const move = useMoveTool();
  return (
    <ul className="divide-y rounded-md border">
      {papers.map((p) => (
        <li key={p.id} className="flex flex-col gap-2 px-3 py-2 text-sm sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <span className="font-semibold">{p.label}</span> · {p.unit_code}{p.unit_name ? ` · ${p.unit_name}` : ''} · Class {p.class_code}
            <div className="text-muted-foreground">{p.trainer ?? 'Trainer not found'}{p.section ? ` · ${p.section}` : ''}</div>
          </div>
          {committees.length > 0 && (
            <Select value="" onValueChange={async (cid) => {
              try { await move.mutateAsync({ toolId: p.id, committeeId: cid }); toast({ title: `${p.label} sent to ${committees.find((c) => c.id === cid)?.name}` }); }
              catch (e) { toast({ title: 'Not moved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
            }}>
              <SelectTrigger className="h-9 w-full sm:w-56"><SelectValue placeholder={p.committee_id ? 'Move to…' : 'Send to…'} /></SelectTrigger>
              <SelectContent>{committees.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </li>
      ))}
    </ul>
  );
}

function CommitteeCard({ committee: c, department, activeSections, papers, others, onEdit }: {
  committee: Committee; department: string; activeSections: string[]; papers: CommitteePaper[]; others: Committee[]; onEdit: () => void;
}) {
  const setActive = useSetCommitteeActive();
  const del = useDeleteCommittee();
  const offSections = c.sections.filter((s) => !activeSections.includes(s));
  return (
    <Card className={cn(!c.active && 'opacity-70')}>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold"><UsersRound className="h-4 w-4" />{c.name}</p>
            <p className="text-sm text-muted-foreground">{c.sections.length ? `Covers ${c.sections.join(', ')}` : 'Covers the whole department'}</p>
          </div>
          {!c.active ? <Badge variant="outline">Switched off</Badge>
            : c.not_ready ? <Badge variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-200">Not ready: {c.not_ready.toLowerCase()}</Badge>
            : <Badge variant="outline" className="border-emerald-400 text-emerald-800 dark:text-emerald-200"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Ready</Badge>}
        </div>
        {offSections.length > 0 && (
          <p className="text-sm text-amber-800 dark:text-amber-300">{offSections.join(', ')} {offSections.length === 1 ? 'has' : 'have'} been switched off. Update what this committee covers.</p>
        )}
        <ul className="flex flex-wrap gap-2 text-sm">
          {c.members.map((m) => {
            const borrowed = c.sections.length > 0 && m.section && !c.sections.includes(m.section);
            return (
              <li key={m.user_id} className="rounded-full border px-2.5 py-0.5">
                {m.full_name}{m.role !== 'MEMBER' && <span className="font-semibold"> · {roleLabel(m.role)}</span>}
                {borrowed && <span className="text-muted-foreground"> · from {m.section}</span>}
              </li>
            );
          })}
          {!c.members.length && <li className="text-muted-foreground">No members yet</li>}
        </ul>
        {papers.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-medium">Waiting for validation ({papers.length})</p>
            <PaperList papers={papers} committees={others} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
          <Button size="sm" variant="ghost" disabled={setActive.isPending} onClick={async () => {
            try { await setActive.mutateAsync({ id: c.id, active: !c.active, department }); toast({ title: c.active ? `${c.name} switched off` : `${c.name} switched on` }); }
            catch (e) { toast({ title: 'Not changed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
          }}><Power className="mr-1 h-4 w-4" />{c.active ? 'Switch off' : 'Switch on'}</Button>
          {!c.active && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={del.isPending} onClick={async () => {
              try { await del.mutateAsync(c.id); toast({ title: `${c.name} deleted` }); }
              catch (e) { toast({ title: 'Not deleted', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
            }}><Trash2 className="mr-1 h-4 w-4" />Delete</Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function CommitteeDialog({ department, committee, people, sections, minimum, onClose }: {
  department: string; committee: Committee | null; people: DepartmentPerson[]; sections: string[]; minimum: number; onClose: () => void;
}) {
  const save = useSaveCommittee();
  const before = useMemo(() => (committee?.members ?? []).map((m) => ({ user_id: m.user_id, role: m.role })), [committee]);
  const [name, setName] = useState(committee?.name ?? '');
  const [covers, setCovers] = useState<string[]>(committee?.sections ?? []);
  const [members, setMembers] = useState<Map<string, CommitteeRole>>(() => new Map(before.map((m) => [m.user_id, m.role])));
  const [search, setSearch] = useState('');

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const shown = people.filter((p) => !q || p.full_name.toLowerCase().includes(q) || members.has(p.user_id));
    const by = new Map<string, DepartmentPerson[]>();
    for (const p of shown) {
      const k = p.section || NO_SECTION;
      by.set(k, [...(by.get(k) ?? []), p]);
    }
    // The committee's own sections first, then the other sections, then people without one.
    const order = (k: string) => (covers.includes(k) ? 0 : k === NO_SECTION ? 2 : 1);
    return [...by.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]));
  }, [people, search, covers, members]);

  const list = [...members.entries()].map(([user_id, role]) => ({ user_id, role }));
  const reason = notReadyReason(list, minimum);
  const nameOf = (id: string) => people.find((p) => p.user_id === id)?.full_name ?? '';

  const setRole = (id: string, role: CommitteeRole | null) => setMembers((cur) => {
    const next = new Map(cur);
    if (!role) { next.delete(id); return next; }
    // Only one Chair and one Secretary: the previous one becomes a member.
    if (role !== 'MEMBER') for (const [k, r] of next) if (r === role) next.set(k, 'MEMBER');
    next.set(id, role);
    return next;
  });

  const submit = async () => {
    if (!name.trim()) { toast({ title: 'Name the committee', variant: 'destructive' }); return; }
    try {
      const routed = await save.mutateAsync({ id: committee?.id, department, name: name.trim(), sections: covers, members: list, before });
      toast({
        title: committee ? `${name.trim()} saved` : `${name.trim()} set up`,
        description: [reason ? `Not ready yet: ${reason.toLowerCase()}.` : 'Ready to validate.', routed ? `${routed} waiting paper${routed > 1 ? 's' : ''} sent to a committee.` : ''].filter(Boolean).join(' '),
      });
      onClose();
    } catch (e) {
      toast({ title: 'Not saved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{committee ? `Edit ${committee.name}` : 'New validation committee'}</DialogTitle>
          <DialogDescription>{department}</DialogDescription>
        </DialogHeader>

        <div>
          <Label htmlFor="cname">Name</Label>
          <Input id="cname" value={name} onChange={(e) => setName(e.target.value)} className="mt-1"
            placeholder={sections.length ? 'e.g. Computing section committee' : `e.g. ${department} committee`} />
        </div>

        {sections.length > 0 && (
          <div>
            <Label>Covers</Label>
            <p className="text-sm text-muted-foreground">Papers from these sections come to this committee. Tick none for the whole department.</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {sections.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={covers.includes(s)} onCheckedChange={(v) => setCovers((cur) => (v ? [...cur, s] : cur.filter((x) => x !== s)))} />{s}
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <Label>Members</Label>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a person" className="h-9 pl-8" aria-label="Find a person" />
            </div>
          </div>
          <div className="max-h-80 space-y-3 overflow-y-auto rounded-md border p-2">
            {groups.map(([group, ps]) => (
              <div key={group}>
                <p className="px-1 text-sm font-semibold text-muted-foreground">
                  {group}{covers.includes(group) ? ' (this committee)' : ''}
                </p>
                <ul>
                  {ps.map((p) => {
                    const role = members.get(p.user_id);
                    const borrowed = role && covers.length > 0 && !covers.includes(p.section || '');
                    return (
                      <li key={p.user_id} className="flex flex-wrap items-center gap-2 rounded px-1 py-1 hover:bg-muted/50">
                        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                          <Checkbox checked={!!role} onCheckedChange={(v) => setRole(p.user_id, v ? 'MEMBER' : null)} aria-label={p.full_name} />
                          <span className="truncate">{p.full_name}</span>
                          {borrowed && <Badge variant="outline" className="shrink-0">borrowed</Badge>}
                        </label>
                        {role && (
                          <Select value={role} onValueChange={(r) => setRole(p.user_id, r as CommitteeRole)}>
                            <SelectTrigger className="h-8 w-32" aria-label={`Role of ${p.full_name}`}><SelectValue /></SelectTrigger>
                            <SelectContent>{COMMITTEE_ROLES.map((r) => <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>)}</SelectContent>
                          </Select>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {!groups.length && <p className="p-2 text-sm text-muted-foreground">Nobody found.</p>}
          </div>
          <p className={cn('text-sm', reason ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300')}>
            {list.length} member{list.length === 1 ? '' : 's'}
            {list.some((m) => m.role === 'CHAIR') && ` · Chair: ${nameOf(list.find((m) => m.role === 'CHAIR')!.user_id)}`}
            {list.some((m) => m.role === 'SECRETARY') && ` · Secretary: ${nameOf(list.find((m) => m.role === 'SECRETARY')!.user_id)}`}
            {' · '}{reason ?? 'Ready to validate'}
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
