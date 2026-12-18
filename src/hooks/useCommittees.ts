import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

// The committee tables are newer than the generated types, hence the casts.
const db = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type CommitteeRole = 'CHAIR' | 'SECRETARY' | 'MEMBER';
export const COMMITTEE_ROLES: { key: CommitteeRole; label: string }[] = [
  { key: 'CHAIR', label: 'Chair' },
  { key: 'SECRETARY', label: 'Secretary' },
  { key: 'MEMBER', label: 'Member' },
];
export const roleLabel = (r: CommitteeRole) => COMMITTEE_ROLES.find((x) => x.key === r)?.label ?? r;

export interface CommitteeMember { user_id: string; role: CommitteeRole; full_name: string | null; section: string | null }
export interface Committee {
  id: string;
  name: string;
  sections: string[];
  active: boolean;
  not_ready: string | null;
  members: CommitteeMember[];
}
export interface DepartmentPerson { user_id: string; full_name: string; section: string | null; roles: string[] | null }
export interface CommitteePaper {
  id: string;
  label: string;
  unit_code: string;
  unit_name: string | null;
  class_code: string;
  section: string | null;
  trainer: string | null;
  committee_id: string | null;
  status: string;
  submitted_at: string | null;
}
export interface CommitteesOverview { committees: Committee[]; people: DepartmentPerson[]; papers: CommitteePaper[] }

export interface MyCommittee {
  id: string;
  name: string;
  department: string;
  sections: string[];
  my_role: CommitteeRole;
  not_ready: string | null;
  members: CommitteeMember[];
  papers: { id: string; label: string; unit_code: string; unit_name: string | null; class_code: string; submitted_at: string; mine: boolean; review_mode?: 'FULL' | 'MINOR_CHECK'; correction_round?: number }[];
  /** The sitting in progress, if any. */
  sitting?: { id: string; status: 'OPEN' | 'CLOSED'; held_on: string; venue: string; i_confirmed: boolean | null; i_present: boolean | null } | null;
  last_venue?: string | null;
  past?: { id: string; held_on: string; venue: string; papers: number }[];
}

/** Same rule as committee_not_ready_reason(): odd, at least the minimum, a Chair and a Secretary. */
export function notReadyReason(members: { role: CommitteeRole }[], minimum = 3): string | null {
  const n = members.length;
  if (n < minimum) return `Needs at least ${minimum} members (has ${n})`;
  if (n % 2 === 0) return `Needs an odd number of members (has ${n})`;
  if (!members.some((m) => m.role === 'CHAIR')) return 'Needs a Chair';
  if (!members.some((m) => m.role === 'SECRETARY')) return 'Needs a Secretary';
  return null;
}

export function useCommitteesOverview(department: string | null | undefined) {
  return useQuery({
    queryKey: ['committees', 'overview', department],
    enabled: !!department,
    queryFn: async (): Promise<CommitteesOverview> => {
      const { data, error } = await db.rpc('committees_overview', { p_department: department });
      if (error) throw error;
      return data as CommitteesOverview;
    },
  });
}

/** True when the signed-in person sits on an active validation committee. */
export function useIsCommitteeMember(): boolean {
  const { data } = useMyCommittees();
  return !!data?.length;
}

export function useMyCommittees() {
  return useQuery({
    queryKey: ['committees', 'mine'],
    staleTime: 60_000,
    queryFn: async (): Promise<MyCommittee[]> => {
      const { data, error } = await db.rpc('my_committees');
      if (error) throw error;
      return (data || []) as MyCommittee[];
    },
  });
}

export interface SaveCommitteeInput {
  id?: string;
  department: string;
  name: string;
  sections: string[];
  members: { user_id: string; role: CommitteeRole }[];
  /** Members as they were, to work out what changed. */
  before: { user_id: string; role: CommitteeRole }[];
}

/**
 * Saves a committee and its members, then sends papers that were waiting
 * without a committee to the ready ones. Returns how many found a committee.
 */
export function useSaveCommittee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveCommitteeInput): Promise<number> => {
      let id = input.id;
      if (!id) {
        const { data, error } = await db.from('validation_committees')
          .insert({ department: input.department, name: input.name, sections: input.sections }).select('id').single();
        if (error) {
          if (String(error.message).includes('validation_committees_name')) throw new Error('A committee with that name already exists.');
          throw error;
        }
        id = data.id as string;
      } else {
        const { error } = await db.from('validation_committees').update({ name: input.name, sections: input.sections }).eq('id', id);
        if (error) {
          if (String(error.message).includes('validation_committees_name')) throw new Error('A committee with that name already exists.');
          throw error;
        }
      }
      const want = new Map(input.members.map((m) => [m.user_id, m.role]));
      const had = new Map(input.before.map((m) => [m.user_id, m.role]));
      // 1. Remove people taken off. 2. Step changed roles down to Member first,
      // so a Chair and a Secretary can swap. 3. Set the new roles and add people.
      const removed = input.before.filter((m) => !want.has(m.user_id)).map((m) => m.user_id);
      if (removed.length) {
        const { error } = await db.from('validation_committee_members').delete().eq('committee_id', id).in('user_id', removed);
        if (error) throw error;
      }
      const changed = input.members.filter((m) => had.has(m.user_id) && had.get(m.user_id) !== m.role);
      for (const m of changed) {
        const { error } = await db.from('validation_committee_members').update({ role: 'MEMBER' }).eq('committee_id', id).eq('user_id', m.user_id);
        if (error) throw error;
      }
      for (const m of changed.filter((x) => x.role !== 'MEMBER')) {
        const { error } = await db.from('validation_committee_members').update({ role: m.role }).eq('committee_id', id).eq('user_id', m.user_id);
        if (error) throw error;
      }
      const added = input.members.filter((m) => !had.has(m.user_id));
      if (added.length) {
        const { error } = await db.from('validation_committee_members').insert(added.map((m) => ({ committee_id: id, user_id: m.user_id, role: m.role })));
        if (error) throw error;
      }
      const { data: routed, error } = await db.rpc('route_waiting_assessment_tools', { p_department: input.department });
      if (error) throw error;
      return Number(routed) || 0;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['committees'] }),
  });
}

export function useSetCommitteeActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, active, department }: { id: string; active: boolean; department: string }) => {
      const { error } = await db.from('validation_committees').update({ active }).eq('id', id);
      if (error) throw error;
      if (active) await db.rpc('route_waiting_assessment_tools', { p_department: department });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['committees'] }),
  });
}

export function useDeleteCommittee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from('validation_committees').delete().eq('id', id);
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['committees'] }),
  });
}

export function useMoveTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ toolId, committeeId }: { toolId: string; committeeId: string }) => {
      const { error } = await db.rpc('move_assessment_tool', { p_tool_id: toolId, p_committee_id: committeeId });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['committees'] }),
  });
}
