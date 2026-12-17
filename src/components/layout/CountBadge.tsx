import { cn } from '@/lib/utils';

/** Small red count shown on a navigation item (documents waiting there). */
export function CountBadge({ n, className }: { n: number; className?: string }) {
  return (
    <span
      className={cn('min-w-[1.25rem] h-5 px-1 rounded-full bg-destructive text-destructive-foreground text-[0.6875rem] font-semibold leading-5 text-center', className)}
      aria-label={`${n} waiting`}
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}
