import { useAuth } from '@/contexts/AuthContext';
import { useLocation, Link } from 'react-router-dom';
import { Bell, UserCircle, LifeBuoy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navMap, moreNavMap, isNavActive, type NavItem } from './navItems';
import { useWaitingCounts } from '@/hooks/useWaitingCounts';
import { useIsCommitteeMember } from '@/hooks/useCommittees';
import { CountBadge } from './CountBadge';

/** Desktop navigation (lg and up). Sticks below the top bar and scrolls on its own. */
export function SideNav() {
  const { pathname } = useLocation();
  const { activeRole, currentUser } = useAuth();
  const { data: counts = {} } = useWaitingCounts();
  const onCommittee = useIsCommitteeMember();

  if (!currentUser) return null;

  const items = navMap[activeRole] || navMap.TRAINER;
  const more = (moreNavMap[activeRole] || []).filter((i) => !i.committeeOnly || onCommittee);
  const account: NavItem[] = [
    { to: '/notifications', icon: Bell, label: 'Notifications' },
    { to: '/profile', icon: UserCircle, label: 'Profile & signature' },
    { to: '/help', icon: LifeBuoy, label: 'Help & guides' },
  ];

  return (
    <aside
      aria-label="Main"
      className="hidden lg:flex flex-col w-60 xl:w-64 shrink-0 border-r bg-card sticky top-[var(--topbar-h)] h-[calc(100dvh-var(--topbar-h))] overflow-y-auto"
    >
      <nav className="flex-1 p-3 space-y-6">
        <NavGroup items={items} pathname={pathname} counts={counts} />
        {more.length > 0 && <NavGroup title="More" items={more} pathname={pathname} counts={counts} />}
        <NavGroup title="Account" items={account} pathname={pathname} />
      </nav>
    </aside>
  );
}

function NavGroup({ title, items, pathname, counts = {} }: { title?: string; items: NavItem[]; pathname: string; counts?: Record<string, number> }) {
  return (
    <div>
      {title && (
        <p className="px-3 mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      )}
      <ul className="space-y-0.5">
        {items.map(item => {
          const active = isNavActive(pathname, item.to);
          const Icon = item.icon;
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                  active
                    ? 'bg-primary/10 text-primary font-semibold'
                    : 'text-foreground/80 hover:bg-muted hover:text-foreground'
                )}
              >
                <Icon className="w-[1.125rem] h-[1.125rem] shrink-0" />
                <span className="truncate">{item.label}</span>
                {!!counts[item.to] && <CountBadge n={counts[item.to]} className="ml-auto" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
