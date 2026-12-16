import type { UserRole } from '@/contexts/AuthContext';
import { WORKFLOW } from '@/lib/roleGuides';
import { ChevronRight } from 'lucide-react';

/** The approval route as a row of steps, with this role's own steps highlighted. */
export function WorkflowStrip({ role, className = '' }: { role: UserRole; className?: string }) {
  return (
    <ol className={`flex flex-wrap items-center gap-x-1 gap-y-1 text-[0.6875rem] ${className}`} aria-label="Approval route">
      {WORKFLOW.map((s, i) => {
        const mine = s.role === role;
        return (
          <li key={s.key} className="flex items-center gap-1">
            <span className={`rounded-full px-2 py-0.5 border ${mine
              ? 'bg-primary text-primary-foreground border-primary font-semibold'
              : 'bg-card text-muted-foreground'}`}>
              {s.label}
            </span>
            {i < WORKFLOW.length - 1 && <ChevronRight className="w-3 h-3 text-muted-foreground/60" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
