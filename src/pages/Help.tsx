import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useAuth, type UserRole } from '@/contexts/AuthContext';
import { ROLE_GUIDES } from '@/lib/roleGuides';
import { WorkflowStrip } from '@/components/common/WorkflowStrip';
import { setGuideHidden, checklistHiddenKey } from '@/lib/guidePrefs';
import { ArrowRight, Lightbulb } from 'lucide-react';

const ORDER: UserRole[] = ['TRAINER', 'HOD', 'IQA', 'DP_ACADEMICS', 'EXAM_OFFICER', 'SUPER_ADMIN'];

/**
 * Guides for each role. People see the guides for the roles they hold; the
 * system administrator sees all of them, for training staff.
 */
export default function Help() {
  const { currentUser, activeRole } = useAuth();
  if (!currentUser) return null;
  const roles = currentUser.roles.includes('SUPER_ADMIN') ? ORDER : ORDER.filter((r) => currentUser.roles.includes(r));

  return (
    <div className="pb-8">
      <PageHeader
        title="Help and guides"
        subtitle="What each role does, how to get started and how documents move through approval"
        action={
          <Button size="sm" variant="outline" onClick={() => setGuideHidden(checklistHiddenKey(activeRole, currentUser.id), false)} asChild>
            <Link to="/">Show my getting-started steps</Link>
          </Button>
        }
      />

      <Card className="mb-6">
        <CardContent className="p-4">
          <p className="text-sm font-semibold">How a document is approved</p>
          <p className="text-xs text-muted-foreground mt-1 mb-3">
            Every document follows the same route. At each stage the approver signs (and stamps, where required) or rejects it with a comment, and the trainer is notified.
          </p>
          <WorkflowStrip role={activeRole} />
        </CardContent>
      </Card>

      {roles.length > 1 && (
        <nav className="mb-4 flex flex-wrap gap-2" aria-label="Guides">
          {roles.map((r) => (
            <a key={r} href={`#guide-${r}`} className="rounded-full border px-3 py-1 text-xs hover:bg-muted">{ROLE_GUIDES[r].label}</a>
          ))}
        </nav>
      )}

      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,34rem),1fr))] items-start">
        {roles.map((r) => {
          const g = ROLE_GUIDES[r];
          return (
            <Card key={r} id={`guide-${r}`} className="scroll-mt-24">
              <CardContent className="p-4 sm:p-5">
                <h2 className="text-base font-semibold">{g.label}</h2>
                <p className="text-sm text-muted-foreground mt-1">{g.summary}</p>

                <h3 className="text-sm font-semibold mt-4">Getting started</h3>
                <ol className="mt-2 space-y-2">
                  {g.steps.map((s, i) => (
                    <li key={s.id} className="text-sm">
                      <span className="font-medium">{i + 1}. {s.title}.</span>{' '}
                      <span className="text-muted-foreground">{s.detail}</span>{' '}
                      {currentUser.roles.includes(r) && (
                        <Link to={s.to} className="inline-flex items-center gap-0.5 text-primary text-xs font-medium hover:underline whitespace-nowrap">
                          {s.cta} <ArrowRight className="w-3 h-3" />
                        </Link>
                      )}
                    </li>
                  ))}
                </ol>

                <h3 className="text-sm font-semibold mt-4 flex items-center gap-1"><Lightbulb className="w-4 h-4 text-amber-500" /> Good to know</h3>
                <ul className="mt-2 space-y-1.5 list-disc pl-5 text-sm text-muted-foreground">
                  {g.tips.map((t) => <li key={t}>{t}</li>)}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
