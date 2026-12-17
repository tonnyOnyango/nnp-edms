import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Database } from '@/integrations/supabase/types';
import { ApprovalSheetBody } from '@/components/common/ApprovalSheetPreview';
import { BULK_ROLE_FOR, useBulkApprovalSettings, useQueueBulkApproval, type BulkTarget } from '@/hooks/useBulkApproval';

const SHEET_STAGE: Record<BulkTarget, 'HOD' | 'IQA_REVIEW' | 'DP' | 'IQA'> = {
  HOD_APPROVED: 'HOD', IQA_REVIEWED: 'IQA_REVIEW', DP_APPROVED: 'DP', ARCHIVED: 'IQA',
};
const VERB: Record<BulkTarget, string> = {
  HOD_APPROVED: 'verify', IQA_REVIEWED: 'review', DP_APPROVED: 'approve', ARCHIVED: 'archive',
};

type DocumentStatus = Database['public']['Enums']['document_status'];

interface BulkActionBarProps {
  selectedCount: number;
  totalCount: number;
  isAllSelected: boolean;
  onToggleAll: () => void;
  onClear: () => void;
  approveStatus: DocumentStatus;
  approveLabel?: string;
  showReject?: boolean;
  onBulkAction: (status: DocumentStatus, rejectionReason?: string) => Promise<void> | void;
  isPending?: boolean;
  /** Selected document ids; approving them queues background signing. */
  selectedIds?: string[];
  /** Short description of what is being queued, e.g. the department. */
  queueLabel?: string;
  /** Called once the selection has been queued. */
  onQueued?: () => void;
}

export function BulkActionBar({
  selectedCount,
  totalCount,
  isAllSelected,
  onToggleAll,
  onClear,
  approveStatus,
  approveLabel = 'Approve',
  showReject = true,
  onBulkAction,
  isPending,
  selectedIds,
  queueLabel,
  onQueued,
}: BulkActionBarProps) {
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { data: bulkSettings } = useBulkApprovalSettings();
  const queue = useQueueBulkApproval();

  const target = (approveStatus in BULK_ROLE_FOR ? approveStatus : null) as BulkTarget | null;
  // Approving in bulk is the system admin's per-role switch; it runs on the server.
  const bulkAllowed = target ? (bulkSettings?.[BULK_ROLE_FOR[target]] ?? false) : true;
  const queued = !!target && !!selectedIds;

  const startQueue = async () => {
    if (!target || !selectedIds?.length) return;
    try {
      const res = await queue.mutateAsync({ status: target, docIds: selectedIds, label: queueLabel });
      toast.success(`Signing ${res.total} document${res.total === 1 ? '' : 's'} in the background`, {
        description: res.skipped ? `${res.skipped} were no longer waiting for this step and were left out.` : 'You can keep working or leave this page.',
      });
      setConfirmOpen(false);
      onQueued?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not queue the documents');
    }
  };

  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 px-4 py-2 bg-background/95 backdrop-blur border-b border-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={onToggleAll}
            disabled={totalCount === 0}
            className="font-medium text-primary hover:underline disabled:opacity-40 disabled:no-underline"
          >
            {isAllSelected && totalCount > 0 ? 'Clear all' : `Select all (${totalCount})`}
          </button>
          {selectedCount > 0 && (
            <>
              <span className="text-muted-foreground">•</span>
              <span className="text-foreground font-semibold">{selectedCount} selected</span>
              <button onClick={onClear} className="text-muted-foreground hover:text-foreground underline">
                Clear
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {showReject && (
            <Button
              size="sm"
              variant="destructive"
              disabled={selectedCount === 0 || isPending}
              onClick={() => setRejectOpen(true)}
              className="gap-1 h-8"
            >
              <XCircle className="w-3.5 h-3.5" /> Reject
            </Button>
          )}
          {bulkAllowed ? (
            <Button
              size="sm"
              disabled={selectedCount === 0 || isPending || queue.isPending}
              onClick={() => (queued ? setConfirmOpen(true) : onBulkAction(approveStatus))}
              className="gap-1 h-8"
            >
              {isPending || queue.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              {queued && target ? `Sign & ${VERB[target]} (${selectedCount})` : approveLabel}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground" title="The system admin has turned off bulk approval for your role">
              Approve one at a time
            </span>
          )}
        </div>
      </div>

      {queued && target && (
        <Dialog open={confirmOpen} onOpenChange={(o) => !queue.isPending && setConfirmOpen(o)}>
          <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Sign and {VERB[target]} {selectedCount} document{selectedCount === 1 ? '' : 's'}?</DialogTitle>
              <DialogDescription>
                Your signature and stamp go on each document's approval sheet, one document after another, on the
                server. You can keep working or close this page; progress shows above your queue and you get a
                notification when it's done. Any document that changes in the meantime is skipped, not signed.
              </DialogDescription>
            </DialogHeader>
            <ApprovalSheetBody highlightStage={SHEET_STAGE[target]} docLabel={queueLabel} />
            <DialogFooter>
              <Button variant="outline" disabled={queue.isPending} onClick={() => setConfirmOpen(false)}>Cancel</Button>
              <Button disabled={queue.isPending} onClick={startQueue}>
                {queue.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Start signing
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject {selectedCount} document{selectedCount === 1 ? '' : 's'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason (shared across selected)</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain what needs revision…"
              rows={4}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={!reason.trim() || isPending}
              onClick={async () => {
                await onBulkAction('REJECTED', reason.trim());
                setRejectOpen(false);
                setReason('');
              }}
            >
              {isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Reject all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
