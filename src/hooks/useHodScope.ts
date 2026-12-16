import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';

const KEY = 'edms-hod-department';
const EVENT = 'edms-hod-department';

/**
 * The departments a HOD is working on right now. A HOD may head more than one
 * department (assigned by the system administrator); they can work on all of
 * them together or pick one. The choice is shared by every HOD page for the
 * rest of the browser session.
 */
export function useHodScope() {
  const { currentUser } = useAuth();
  const departments = useMemo(() => {
    const list = currentUser?.hodDepartments ?? [];
    if (list.length) return list;
    return currentUser?.department ? [currentUser.department] : [];
  }, [currentUser?.hodDepartments, currentUser?.department]);

  const read = () => { try { return sessionStorage.getItem(KEY) || 'ALL'; } catch { return 'ALL'; } };
  const [choice, setChoiceState] = useState<string>(read);

  useEffect(() => {
    const sync = () => setChoiceState(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);

  const setChoice = (value: string) => {
    try { sessionStorage.setItem(KEY, value); } catch { /* storage blocked */ }
    setChoiceState(value);
    window.dispatchEvent(new Event(EVENT));
  };

  const selected = choice !== 'ALL' && departments.includes(choice) ? choice : 'ALL';
  const scope = useMemo(() => (selected === 'ALL' ? departments : [selected]), [selected, departments]);

  return {
    /** Every department this HOD heads. */
    departments,
    /** 'ALL' or one department name. */
    selected,
    setSelected: setChoice,
    /** The departments to show now. */
    scope,
    /** Readable label for headers. */
    label: scope.join(' + '),
    multiple: departments.length > 1,
  };
}
