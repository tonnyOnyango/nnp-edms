// System admin's switch for bulk approval, per approving role.
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Layers } from 'lucide-react';
import { toast } from 'sonner';
import { useBulkApprovalSettings, useSetBulkApproval, type BulkRole } from '@/hooks/useBulkApproval';
import { errorMessage } from '@/lib/errorMessage';

const ROWS: { role: BulkRole; label: string; hint: string }[] = [
  { role: 'HOD', label: 'Heads of department', hint: 'Recommended off: HODs are the first check and should open each document.' },
  { role: 'IQA', label: 'IQAO (review and archive)', hint: 'Handles documents for the whole institution.' },
  { role: 'DP_ACADEMICS', label: 'Deputy Principal (Academics)', hint: 'Handles documents for the whole institution.' },
];

export function BulkApprovalSettingsCard() {
  const { data, isLoading } = useBulkApprovalSettings();
  const set = useSetBulkApproval();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Layers className="w-4 h-4 text-primary" /> Bulk approval</CardTitle>
        <p className="text-sm text-muted-foreground">
          When on, approvers in that role can select many documents and have them signed and stamped in the background.
          When off, they approve one document at a time. Turning a role off also stops any of its signing already in progress.
        </p>
      </CardHeader>
      <CardContent className="divide-y">
        {ROWS.map((r) => (
          <div key={r.role} className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0">
              <Label htmlFor={`bulk-${r.role}`} className="text-sm font-medium">{r.label}</Label>
              <p className="text-sm text-muted-foreground">{r.hint}</p>
            </div>
            <Switch
              id={`bulk-${r.role}`}
              checked={!!data?.[r.role]}
              disabled={isLoading || set.isPending}
              onCheckedChange={(enabled) => set.mutate({ role: r.role, enabled }, {
                onSuccess: () => toast.success(`Bulk approval ${enabled ? 'on' : 'off'} for ${r.label}`),
                onError: (e) => toast.error(errorMessage(e, 'Could not save')),
              })}
            />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
