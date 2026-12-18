import { RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/** "Correction 1", "Correction 2"...: the paper came back after being returned. Bold while it is being checked again. */
export function CorrectionBadge({ round, active = true, className }: { round?: number | null; active?: boolean; className?: string }) {
  if (!round) return null;
  return (
    <Badge variant="outline" title="This paper was returned for correction and submitted again"
      className={cn('gap-1', active ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'
        : 'border-amber-300 text-amber-800 dark:text-amber-200', className)}>
      <RotateCcw className="h-3.5 w-3.5" />Correction {round}
    </Badge>
  );
}
