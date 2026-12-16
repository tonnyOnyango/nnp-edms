// Remembers, per user and role, whether the dashboard guides (setup checklist
// and role guide) are hidden. Components stay in sync through a window event,
// so hiding or reopening one updates the dashboard layout straight away.
import { useCallback, useEffect, useState } from 'react';
import type { UserRole } from '@/contexts/AuthContext';

const EVENT = 'edms-guide-prefs';

export const checklistHiddenKey = (role: UserRole, userId?: string) => `edms_checklist_hidden_${userId || 'anon'}_${role}`;
/** Same key the role guide has always used, so earlier dismissals still count. */
export const roleGuideHiddenKey = (role: UserRole, userId?: string) => `edms_guide_dismissed_${userId || 'anon'}_${role}`;

function read(key: string): boolean {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

export function setGuideHidden(key: string, hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(EVENT));
}

export function useGuideHidden(key: string | null): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(() => (key ? read(key) : false));
  useEffect(() => {
    if (!key) return;
    setHidden(read(key));
    const sync = () => setHidden(read(key));
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [key]);
  const set = useCallback((h: boolean) => { if (key) setGuideHidden(key, h); }, [key]);
  return [hidden, set];
}
