import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/**
 * Signs the user out after a period with no keyboard, mouse, touch or scroll
 * activity. Shows a warning for the last minute. The last-activity time is kept
 * in localStorage so all open tabs share one clock, and it is checked again
 * when the device wakes up or the app is reopened later (e.g. a shared PC).
 *
 * Minutes come from VITE_IDLE_TIMEOUT_MINUTES (default 30; 0 turns it off).
 */
const LAST_ACTIVITY_KEY = 'edms-last-activity';
export const IDLE_SIGNOUT_FLAG = 'edms-idle-signout';
const WARN_MS = 60_000;
const CHECK_MS = 5_000;
const WRITE_THROTTLE_MS = 5_000;

function timeoutMs(): number {
  const raw = Number(import.meta.env.VITE_IDLE_TIMEOUT_MINUTES ?? 30);
  return Number.isFinite(raw) && raw > 0 ? raw * 60_000 : 0;
}

function readLast(): number {
  try { return Number(localStorage.getItem(LAST_ACTIVITY_KEY)) || 0; } catch { return 0; }
}
function idleSignOut(signOut: () => Promise<void>) {
  try { sessionStorage.setItem(IDLE_SIGNOUT_FLAG, '1'); } catch { /* storage blocked */ }
  return signOut();
}
function writeLast(t: number) {
  try { localStorage.setItem(LAST_ACTIVITY_KEY, String(t)); } catch { /* storage blocked */ }
}

export function IdleLogout() {
  const { user, signOut } = useAuth();
  const limit = timeoutMs();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastWrite = useRef(0);
  const signingOut = useRef(false);

  const markActive = useCallback(() => {
    const now = Date.now();
    if (now - lastWrite.current < WRITE_THROTTLE_MS) return;
    lastWrite.current = now;
    writeLast(now);
  }, []);

  const stayActive = useCallback(() => {
    lastWrite.current = 0;
    markActive();
    setSecondsLeft(null);
  }, [markActive]);

  useEffect(() => {
    if (!user || !limit) return;
    signingOut.current = false;

    // Reopened after being away longer than the limit: sign out at once.
    const last = readLast();
    if (last && Date.now() - last > limit) {
      signingOut.current = true;
      idleSignOut(signOut);
      return;
    }
    lastWrite.current = 0;
    markActive();

    const check = () => {
      if (signingOut.current) return;
      const idle = Date.now() - (readLast() || Date.now());
      if (idle >= limit) {
        signingOut.current = true;
        setSecondsLeft(null);
        idleSignOut(signOut);
      } else if (idle >= limit - WARN_MS) {
        setSecondsLeft(Math.ceil((limit - idle) / 1000));
      } else {
        setSecondsLeft(null);
      }
    };

    // While the warning is open, activity elsewhere on the page doesn't count:
    // only the "Stay signed in" button does.
    const onActivity = () => { if (!document.querySelector('[data-idle-warning]')) markActive(); };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, CHECK_MS);

    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [user, limit, signOut, markActive]);

  // Count down smoothly while the warning is showing.
  useEffect(() => {
    if (secondsLeft === null) return;
    const t = window.setTimeout(() => setSecondsLeft((s) => (s && s > 1 ? s - 1 : s)), 1000);
    return () => window.clearTimeout(t);
  }, [secondsLeft]);

  if (!user || !limit) return null;

  return (
    <AlertDialog open={secondsLeft !== null}>
      <AlertDialogContent data-idle-warning>
        <AlertDialogHeader>
          <AlertDialogTitle>Still there?</AlertDialogTitle>
          <AlertDialogDescription>
            You haven't used the portal for a while. For security you'll be signed out in{' '}
            <strong className="text-foreground tabular-nums">{secondsLeft ?? 0}s</strong>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => { signingOut.current = true; setSecondsLeft(null); signOut(); }}>
            Sign out now
          </AlertDialogCancel>
          <AlertDialogAction onClick={stayActive}>Stay signed in</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
