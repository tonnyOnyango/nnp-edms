import polytechnicLogo from '@/assets/polytechnic-logo.jpg';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SYSTEM_NAME, SYSTEM_SHORT } from '@/lib/systemName';

const APP_VERSION = `${SYSTEM_SHORT} v1.0`;
const SITE_URL = 'https://nyamirapoly.ac.ke';
const DEV_URL = 'https://tonnyomondi.lovable.app';

/**
 * full    – sign-in and public pages: crest, description and credits.
 * compact – inside the signed-in app: one slim strip, so it never competes with page content.
 *           On phones/tablets it reserves room for the fixed bottom bar so nothing is hidden behind it.
 */
export function Footer({ variant = 'full' }: { variant?: 'full' | 'compact' }) {
  const year = new Date().getFullYear();

  if (variant === 'compact') {
    return (
      <footer className="border-t bg-card/60 pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0">
        <div className="page-container py-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-6 text-xs text-muted-foreground">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={polytechnicLogo} alt="" className="w-7 h-7 object-contain shrink-0" />
            <p className="leading-snug">
              <span className="font-semibold text-foreground">The Nyamira National Polytechnic</span>
              <span className="text-secondary font-semibold"> · Home of Innovation</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 md:ml-auto">
            <a href={SITE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-primary transition-colors">
              nyamirapoly.ac.ke <ExternalLink className="w-3 h-3" />
            </a>
            <a href={DEV_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-primary transition-colors">
              Built by the Office of the Systems Administrator <ExternalLink className="w-3 h-3" />
            </a>
            <span>&copy; {year} · {APP_VERSION}</span>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t bg-card">
      <div className="page-container py-6 sm:py-8 grid gap-6 sm:grid-cols-2 sm:divide-x divide-border">
        <div className="flex items-start gap-3 sm:pr-6">
          <img src={polytechnicLogo} alt="The Nyamira National Polytechnic crest" className="w-12 h-12 object-contain shrink-0 rounded" />
          <div className="leading-tight">
            <p className="text-sm font-bold text-primary">The Nyamira National Polytechnic</p>
            <p className="text-xs text-secondary font-semibold uppercase tracking-wide">Home of Innovation</p>
            <a href={SITE_URL} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors">
              nyamirapoly.ac.ke <ExternalLink className="w-3 h-3" />
            </a>
            <p className="mt-2 text-xs text-muted-foreground max-w-prose">
              {SYSTEM_NAME}: CBET / TVET CDACC teaching documents and formative assessments.
            </p>
          </div>
        </div>

        <div className="sm:pl-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Designed &amp; developed by</p>
          <a href={DEV_URL} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm font-bold text-primary hover:underline">
            Office of the Systems Administrator <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <p className="text-xs text-muted-foreground mt-1">The Nyamira National Polytechnic · ICT &amp; Systems</p>
        </div>
      </div>

      <div className="border-t bg-muted/30 pb-[env(safe-area-inset-bottom)]">
        <div className="page-container py-3 flex flex-col sm:flex-row items-center justify-between gap-1 text-center text-xs text-muted-foreground">
          <p>&copy; {year} The Nyamira National Polytechnic. All rights reserved.</p>
          <p>{APP_VERSION}</p>
        </div>
      </div>
    </footer>
  );
}
