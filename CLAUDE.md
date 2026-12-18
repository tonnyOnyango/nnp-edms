# NNP ADAMS on the campus server

This copy runs the Nyamira National Polytechnic Academic Documents and Assessment Management System (ADAMS) on jitume-server. The name lives in `src/lib/systemName.ts` (app) and `supabase/functions/_shared/systemName.ts` (PDFs, mail sender).

## Branches
- `campus` is ours: Lovable's code + self-hosting changes + our own UI work. Commit here and `git push` (the server's push is limited to `campus`).
- `master` belongs to Lovable, which syncs it to the live Lovable app. Never commit to, merge into, or push master.
- Newer Lovable work arrives by merging `origin/master` into `campus`, only when asked.

## Don't touch
- `src/integrations/supabase/*` and `src/integrations/lovable/*` (generated).
- `.env` (points at the old Lovable Cloud project). The server build uses `.env.production.local`, written by the installer.
- `/opt/supabase` and its `.env` files (database and secrets).

## Making a change live
1. Edit, then check: `npx tsc --noEmit -p tsconfig.app.json` and `npm run build`.
2. `edms-publish` rebuilds and copies `dist/` to `/var/www/edms` (nginx, port 8080). No sudo needed.
3. Commit with a clear message and `git push`.

## Front end conventions
- React + Vite + Tailwind + shadcn/ui. Layout shell: `src/components/layout/` (AppShell, TopBar, SideNav on desktops, BottomNav on phones; menu items in `navItems.ts`).
- Page width comes from `.page-container`; the root font size is fluid (16px phones to 18px wide screens), so use rem-based Tailwind sizes, not `text-[10px]`.
- Check new screens at 390px (phone), 1366px (laptop) and 1920px wide.
