import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useLocation, Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useIsCommitteeMember } from '@/hooks/useCommittees';
import { navMap, moreNavMap, isNavActive, type NavItem } from './navItems';
import { useWaitingCounts } from '@/hooks/useWaitingCounts';
import { CountBadge } from './CountBadge';

const MAX_TABS = 5;
const tabClass =
  'relative flex flex-col items-center justify-center flex-1 min-w-0 px-0.5 text-[0.6875rem] leading-tight gap-1 transition-colors active:bg-muted/60';

/**
 * Phone and tablet navigation. Desktops (lg and up) use the SideNav instead.
 * Roles with more than five destinations get four tabs plus a "More" sheet, so nothing
 * is hidden off-screen in a sideways-scrolling bar.
 */
export function BottomNav() {
  const { pathname } = useLocation();
  const { activeRole, currentUser } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const { data: counts = {} } = useWaitingCounts();
  const onCommittee = useIsCommitteeMember();

  useEffect(() => setMoreOpen(false), [pathname]);

  if (!currentUser) return null;

  const all = navMap[activeRole] || navMap.TRAINER;
  const extra = (moreNavMap[activeRole] || []).filter((i) => !i.committeeOnly || onCommittee);
  const needsMore = all.length > MAX_TABS || extra.length > 0;
  const tabs = needsMore ? all.slice(0, MAX_TABS - 1) : all;
  const overflow: NavItem[] = needsMore ? [...all.slice(MAX_TABS - 1), ...extra] : [];
  const overflowCount = overflow.reduce((n, i) => n + (counts[i.to] || 0), 0);
  const moreActive = overflow.some(i => isNavActive(pathname, i.to));

  return (
    <nav
      aria-label="Main"
      className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80 border-t border-border pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex items-stretch h-16">
        {tabs.map(item => {
          const active = isNavActive(pathname, item.to);
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={cn(tabClass, active ? 'text-primary font-semibold' : 'text-muted-foreground')}
            >
              {active && <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-primary" />}
              <span className="relative">
                <Icon className="w-5 h-5" />
                {!!counts[item.to] && <CountBadge n={counts[item.to]} className="absolute -top-2 -right-3" />}
              </span>
              <span className="truncate max-w-full">{item.label}</span>
            </Link>
          );
        })}

        {needsMore && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            className={cn(tabClass, moreActive ? 'text-primary font-semibold' : 'text-muted-foreground')}
          >
            {moreActive && <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-primary" />}
            <span className="relative">
              <MoreHorizontal className="w-5 h-5" />
              {overflowCount > 0 && <CountBadge n={overflowCount} className="absolute -top-2 -right-3" />}
            </span>
            <span>More</span>
          </button>
        )}
      </div>

      {needsMore && (
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetContent side="bottom" className="rounded-t-2xl pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <SheetHeader className="text-left">
              <SheetTitle>More</SheetTitle>
            </SheetHeader>
            <div className="mt-4 grid grid-cols-3 sm:grid-cols-4 gap-2">
              {overflow.map(item => {
                const active = isNavActive(pathname, item.to);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      'flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-xs text-center min-h-[5rem] transition-colors',
                      active ? 'border-primary bg-primary/10 text-primary font-semibold' : 'hover:bg-muted'
                    )}
                  >
                    <span className="relative">
                      <Icon className="w-5 h-5" />
                      {!!counts[item.to] && <CountBadge n={counts[item.to]} className="absolute -top-2 -right-3" />}
                    </span>
                    <span className="leading-tight">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </nav>
  );
}
