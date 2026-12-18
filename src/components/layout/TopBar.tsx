import { useAuth, UserRole } from '@/contexts/AuthContext';
import { Link } from 'react-router-dom';
import { Bell, LogOut, UserCircle, ChevronDown, LifeBuoy } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useUnreadNotificationCount } from '@/hooks/useNotifications';
import { cn } from '@/lib/utils';
import polytechnicLogo from '@/assets/polytechnic-logo.jpg';
import { SYSTEM_NAME, SYSTEM_SHORT } from '@/lib/systemName';

const roleLabels: Record<UserRole, string> = {
  TRAINER: 'Trainer',
  HOD: 'Head of Dept',
  DP_ACADEMICS: 'DP Academics',
  IQA: 'IQAO',
  SUPER_ADMIN: 'Super Admin',
  EXAM_OFFICER: 'Assessment Officer',
};

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || 'U';
}

export function TopBar() {
  const { currentUser, activeRole, setActiveRole, signOut } = useAuth();
  const unread = useUnreadNotificationCount();

  if (!currentUser) return null;

  const multiRole = currentUser.roles.length > 1;

  const roleSwitcher = (className: string) => (
    <div role="tablist" aria-label="Active role" className={className}>
      {currentUser.roles.map(role => (
        <button
          key={role}
          role="tab"
          aria-selected={activeRole === role}
          onClick={() => setActiveRole(role)}
          className={cn(
            'shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors',
            activeRole === role ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {roleLabels[role]}
        </button>
      ))}
    </div>
  );

  return (
    <header className="sticky top-0 z-50 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80 border-b">
      <div className="topbar-row flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex items-center gap-2.5 min-w-0">
          <img src={polytechnicLogo} alt="" className="w-9 h-9 object-contain shrink-0" />
          <div className="flex flex-col leading-tight min-w-0">
            <span className="font-bold text-sm text-primary truncate">
              <span className="sm:hidden">Nyamira Polytechnic</span>
              <span className="hidden sm:inline">The Nyamira National Polytechnic</span>
            </span>
            <span className="text-xs text-muted-foreground truncate" title={SYSTEM_NAME}>
              <span className="lg:hidden">{SYSTEM_SHORT} · Documents and Assessment</span>
              <span className="hidden lg:inline">{SYSTEM_NAME} ({SYSTEM_SHORT})</span>
            </span>
          </div>
        </Link>

        <div className="flex items-center gap-1 sm:gap-2">
          {multiRole && roleSwitcher('hidden lg:flex items-center gap-1 p-1 rounded-full bg-muted/60 mr-2')}

          <Link
            to="/notifications"
            className="relative p-2.5 rounded-full hover:bg-muted transition-colors"
            aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
          >
            <Bell className="w-5 h-5 text-muted-foreground" />
            {unread > 0 && (
              <span className="absolute top-1 right-1 min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-destructive text-destructive-foreground text-[0.6875rem] font-semibold flex items-center justify-center">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </Link>

          <DropdownMenu>
            <DropdownMenuTrigger className="flex items-center gap-2 rounded-full p-1 sm:pr-2 hover:bg-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="w-8 h-8 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">
                {initials(currentUser.name)}
              </span>
              <span className="hidden md:flex flex-col items-start leading-tight max-w-[12rem]">
                <span className="text-sm font-medium truncate max-w-full">{currentUser.name}</span>
                <span className="text-xs text-muted-foreground">{roleLabels[activeRole]}</span>
              </span>
              <ChevronDown className="hidden md:block w-4 h-4 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="font-normal">
                <p className="text-sm font-semibold truncate">{currentUser.name}</p>
                <p className="text-xs text-muted-foreground truncate">{currentUser.email}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/profile"><UserCircle className="w-4 h-4 mr-2" /> Profile &amp; signature</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/help"><LifeBuoy className="w-4 h-4 mr-2" /> Help &amp; guides</Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => signOut()} className="text-destructive focus:text-destructive">
                <LogOut className="w-4 h-4 mr-2" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {multiRole && roleSwitcher('lg:hidden flex gap-1 px-4 sm:px-6 pb-2 overflow-x-auto no-scrollbar')}
    </header>
  );
}
