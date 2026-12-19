import { TopBar } from './TopBar';
import { BottomNav } from './BottomNav';
import { SideNav } from './SideNav';
import { Footer } from './Footer';
import { SystemLockBanner } from '@/components/common/SystemLockBanner';
import { IdleLogout } from './IdleLogout';
import { NotificationPopups } from './NotificationPopups';
import { WaitingReminder } from './WaitingReminder';
import { DemoBanner } from '@/components/common/DemoBanner';
import { ProfileGapBanner } from '@/components/common/ProfileGapBanner';
import { SectionPrompt } from '@/components/common/SectionPrompt';

/**
 * Layout:
 *  - phones/tablets: top bar, full-width content, compact footer, fixed bottom bar
 *  - desktops (lg+): top bar, sticky sidebar on the left, content uses the remaining width
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col">
      <TopBar />
      <SystemLockBanner />
      <DemoBanner />
      <ProfileGapBanner />
      <div className="flex flex-1 min-h-0">
        <SideNav />
        <div className="flex flex-col flex-1 min-w-0">
          <main className="page-container flex-1 py-4 sm:py-6 lg:py-8">
            {children}
          </main>
          <Footer variant="compact" />
        </div>
      </div>
      <BottomNav />
      <IdleLogout />
      <NotificationPopups />
      <WaitingReminder />
      <SectionPrompt />
    </div>
  );
}
