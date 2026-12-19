import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useAuth } from '@/contexts/AuthContext';
import { useProfileCompleteness } from '@/hooks/useProfileCompleteness';
import { useGuideProgress } from '@/hooks/useGuideProgress';
import { ROLE_GUIDES } from '@/lib/roleGuides';
import { useGuideHidden, checklistHiddenKey } from '@/lib/guidePrefs';
import { WorkflowStrip } from '@/components/common/WorkflowStrip';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Circle, Compass, Info } from 'lucide-react';

/**
 * Dashboard panel: the getting-started steps for the active role, ticked
 * automatically from live data, plus short tips. It disappears once every
 * step is done or when hidden ("Show guides" brings it back).
 */
export function GettingStarted() {
  const { activeRole, currentUser } = useAuth();
  const guide = ROLE_GUIDES[activeRole];
  const progress = useGuideProgress(activeRole);
  const profile = useProfileCompleteness();
  const [hidden, setHidden] = useGuideHidden(currentUser ? checklistHiddenKey(activeRole, currentUser.id) : null);
  const [showDone, setShowDone] = useState(false);
  const [showTips, setShowTips] = useState(false);

  if (!currentUser || !guide || hidden || progress.loading) return null;

  const isDone = (id: string) => !!progress.done[id as keyof typeof progress.done];
  const completed = guide.steps.filter((s) => isDone(s.id)).length;
  if (completed === guide.steps.length && progress.rejected === 0) return null;

  const next = guide.steps.find((s) => !isDone(s.id));
  const visible = guide.steps.filter((s) => showDone || !isDone(s.id));
  const profileBlocked = activeRole === 'TRAINER' && !profile.loading && !profile.complete;

  return (
    <Card className="border-primary/40 bg-primary/5">
      <CardContent className="p-4">
        <div className="flex items-start gap-2">
          <Compass className="w-4 h-4 text-primary mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Getting started: {guide.label}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{completed} of {guide.steps.length} steps done</p>
            <Progress value={(completed / guide.steps.length) * 100} className="h-1.5 mt-2" />
          </div>
        </div>

        <p className="text-xs text-muted-foreground mt-3">{guide.summary}</p>
        <WorkflowStrip role={activeRole} className="mt-3" />

        {profileBlocked && (
          <Notice tone="warn">
            Uploads are blocked until your profile is complete. Missing: <strong>{profile.missing.join(', ')}</strong>.
          </Notice>
        )}
        {!profileBlocked && profile.sectionMissing && (
          <Notice tone="info">
            Choose your section in <Link to="/profile" className="underline font-medium">your profile</Link>, so your work is filed under it.
          </Notice>
        )}
        {progress.noSession && (
          <Notice tone="info">
            No training session is open yet. The system administrator opens it; you can complete your profile meanwhile.
          </Notice>
        )}
        {progress.rejected > 0 && (
          <Notice tone="warn">
            {progress.rejected} document{progress.rejected === 1 ? ' needs' : 's need'} correcting and resubmitting.{' '}
            <Link to="/submissions" className="underline font-medium">My submissions</Link>
          </Notice>
        )}

        <ol className="mt-3 space-y-2">
          {visible.map((s) => {
            const complete = isDone(s.id);
            const isNext = s === next;
            const n = guide.steps.indexOf(s) + 1;
            return (
              <li key={s.id} className={`rounded-md border bg-card p-2.5 flex items-start gap-2 ${isNext ? 'ring-1 ring-primary/40' : ''}`}>
                {complete
                  ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" aria-label="Done" />
                  : <Circle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground/50" aria-label="Not done" />}
                <div className="min-w-0 flex-1">
                  <p className={`text-xs font-semibold ${complete ? 'line-through text-muted-foreground' : ''}`}>{n}. {s.title}</p>
                  {!complete && <p className="text-xs text-muted-foreground mt-0.5">{s.detail}</p>}
                  {!complete && (
                    isNext ? (
                      <Button asChild size="sm" className="mt-2 h-7 text-xs gap-1">
                        <Link to={s.to}>{s.cta} <ArrowRight className="w-3 h-3" /></Link>
                      </Button>
                    ) : (
                      <Link to={s.to} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                        {s.cta} <ArrowRight className="w-3 h-3" />
                      </Link>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <button
          type="button"
          onClick={() => setShowTips((v) => !v)}
          className="mt-3 flex w-full items-center justify-between text-xs font-medium text-primary"
          aria-expanded={showTips}
        >
          How it works for you
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showTips ? 'rotate-180' : ''}`} />
        </button>
        {showTips && (
          <ul className="mt-2 space-y-1.5 list-disc pl-4 text-xs text-muted-foreground">
            {guide.tips.map((t) => <li key={t}>{t}</li>)}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1">
          {completed > 0 && (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setShowDone((v) => !v)}>
              {showDone ? 'Hide finished steps' : `Show finished steps (${completed})`}
            </Button>
          )}
          <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
            <Link to="/help">Full guide</Link>
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={() => setHidden(true)}>
            Hide for now
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Notice({ tone, children }: { tone: 'warn' | 'info'; children: React.ReactNode }) {
  const warn = tone === 'warn';
  const Icon = warn ? AlertTriangle : Info;
  return (
    <div className={`mt-3 rounded-md border p-2.5 text-xs flex items-start gap-2 ${warn
      ? 'border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200'
      : 'border-primary/30 bg-card text-foreground'}`}>
      <Icon className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/** Shown on the dashboard after the panel has been hidden, to bring it back. */
export function ShowGuidesButton() {
  const { activeRole, currentUser } = useAuth();
  const [hidden, setHidden] = useGuideHidden(currentUser ? checklistHiddenKey(activeRole, currentUser.id) : null);
  if (!currentUser || !hidden) return null;
  return (
    <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground" onClick={() => setHidden(false)}>
      <Compass className="w-3.5 h-3.5 mr-1" /> Show guide
    </Button>
  );
}
