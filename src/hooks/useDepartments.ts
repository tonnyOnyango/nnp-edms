import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { DEPARTMENTS } from '@/lib/sessions';

export interface DepartmentRow { name: string; active: boolean; sort_order: number }
export interface SectionRow { id: string; department: string; name: string; active: boolean; sort_order: number }

export interface DepartmentsData {
  /** Every department, active or not, in display order. */
  all: DepartmentRow[];
  /** Active department names: what people choose from. */
  active: string[];
  /** Every section, active or not. */
  sections: SectionRow[];
  /** Active section names per department (only departments that have sections). */
  sectionsOf: (department: string | null | undefined) => string[];
}

const FALLBACK: DepartmentRow[] = DEPARTMENTS.map((name, i) => ({ name, active: true, sort_order: i }));

const byOrder = <T extends { sort_order: number; name: string }>(a: T, b: T) =>
  a.sort_order - b.sort_order || a.name.localeCompare(b.name);

/**
 * Departments and sections, edited by the system administrator.
 * Before the database has the departments table, the built-in list is used.
 */
export function useDepartments() {
  const query = useQuery({
    queryKey: ['departments'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [d, s] = await Promise.all([
        supabase.from('departments' as never).select('name, active, sort_order'),
        supabase.from('department_sections' as never).select('id, department, name, active, sort_order'),
      ]);
      const all = d.error || !d.data
        ? FALLBACK
        : ((d.data as unknown as DepartmentRow[]).slice().sort(byOrder));
      const sections = s.error || !s.data ? [] : (s.data as unknown as SectionRow[]).slice().sort(byOrder);
      return { all, sections };
    },
  });

  const data = useMemo<DepartmentsData>(() => {
    const all = query.data?.all ?? FALLBACK;
    const sections = query.data?.sections ?? [];
    return {
      all,
      active: all.filter((d) => d.active).map((d) => d.name),
      sections,
      sectionsOf: (department) =>
        department ? sections.filter((x) => x.department === department && x.active).map((x) => x.name) : [],
    };
  }, [query.data]);
  return { ...data, isLoading: query.isLoading, refetch: query.refetch };
}
