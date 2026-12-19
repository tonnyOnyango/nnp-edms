import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useDepartments } from '@/hooks/useDepartments';
import { useProfileGaps } from '@/components/common/ProfileGapBanner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';

/**
 * Once per sign-in: when the person's department has sections (for example
 * added by the administrator after they signed up) and they have none, ask
 * them to tap theirs. Saved at once; after that only their HOD or the
 * administrator can change it. "Later" leaves the banner on every page.
 */
export function SectionPrompt() {
  const { user, refreshProfile } = useAuth();
  const { gap, dept } = useProfileGaps() as { gap: string | null; dept?: string };
  const { sectionsOf } = useDepartments();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const choices = gap === 'section' && dept ? sectionsOf(dept) : [];

  useEffect(() => {
    if (!user || !choices.length) return;
    const key = `adams-section-asked:${user.id}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked */ }
    setOpen(true);
  }, [user, choices.length]);

  const choose = async (section: string) => {
    if (!user) return;
    setSaving(section);
    const { error } = await supabase.from('profiles').update({ section } as never).eq('user_id', user.id);
    setSaving(null);
    if (error) {
      toast({ title: 'Could not save your section', description: error.message, variant: 'destructive' });
      return;
    }
    await refreshProfile();
    qc.invalidateQueries({ queryKey: ['profile-completeness'] });
    setOpen(false);
    toast({ title: `Section saved: ${section}` });
  };

  if (!choices.length) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Choose your section</DialogTitle>
          <DialogDescription>
            {dept} now has sections. Tap yours so your records are filed under it.
            Only your HOD or the system administrator can change it afterwards.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {choices.map((s) => (
            <Button key={s} variant="outline" className="touch-target justify-start h-auto py-3 text-left whitespace-normal"
              disabled={!!saving} onClick={() => choose(s)}>
              {saving === s && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{s}
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={!!saving}>Later</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
