import { SESSION_LEVEL_DOC_TYPES } from '@/lib/sessions';
import { useEffect, useState } from 'react';
import { resolveSignatureUrl } from '@/hooks/useSignedDocUrl';
import { Tables } from '@/integrations/supabase/types';
import { StatusBadge } from './StatusBadge';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { FileText, Calendar, ShieldCheck, CheckCircle2, ChevronDown, ChevronUp, RotateCcw, MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Link } from 'react-router-dom';
import { DocPreviewLink } from './DocPreviewLink';
import { DocStatusTimeline } from './DocStatusTimeline';
import { AuditTrailButton } from './AuditTrailButton';
import { AuditCsvButton } from './AuditCsvButton';
import { RetryDriveSyncButton } from './RetryDriveSyncButton';
import { ProgressTracker } from './ProgressTracker';
import { AiSummaryButton } from './AiSummaryButton';
import { RejectionHistoryBanner } from './RejectionHistoryBanner';



type DocumentRow = Tables<'documents'> & {
  hod_signature_url?: string | null;
  hod_stamp_url?: string | null;
  dp_signature_url?: string | null;
  dp_stamp_url?: string | null;
  iqa_signature_url?: string | null;
  iqa_stamp_url?: string | null;
  signed_file_url?: string | null;
  unit_code?: string | null;
  unit_name?: string | null;
  class_code?: string | null;
  session_index?: number | null;
  term_number?: number | null;
  course_type?: string | null;
  module_number?: number | null;
};

interface DocumentCardProps {
  doc: DocumentRow & { teaching_assignments?: Tables<'teaching_assignments'> | null };
  showTrainer?: boolean;
  actions?: React.ReactNode;
  selectable?: boolean;
  selected?: boolean;
  onSelectChange?: (checked: boolean) => void;
  /** Show an AI-review button for approvers/admin */
  showAiReview?: boolean;
  /** Callback to open a "Return to previous stage" dialog (DP/IQA) */
  onReturnRequest?: () => void;
  /** Hide the built-in progress tracker (e.g. compact contexts) */
  hideProgress?: boolean;
}


/** Signed link for a stored signature or stamp path; null while loading or when not allowed. */
function useSignatureImage(value: string | null | undefined, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || !value) return;
    let live = true;
    resolveSignatureUrl(value).then((u) => { if (live) { if (u) setUrl(u); else setFailed(true); } });
    return () => { live = false; };
  }, [value, enabled]);
  return { url, failed, setFailed };
}

function SignatureImage({ value, enabled, alt, className }: { value?: string | null; enabled: boolean; alt: string; className: string }) {
  const { url, failed, setFailed } = useSignatureImage(value, enabled);
  if (!value) return null;
  if (failed) return <p className="text-xs text-muted-foreground">Shown on the approval sheet in the PDF.</p>;
  if (!url) return <div className={cn(className, 'animate-pulse bg-muted')} />;
  return <img src={url} alt={alt} className={className} onError={() => setFailed(true)} />;
}

/**
 * One chip per approval stage. The chip itself shows a tick (signature files
 * are private, so they are never put straight into an image tag); the images
 * load through a signed link only when the chip is opened.
 */
function ApprovalThumb({ label, sig, stamp }: { label: string; sig?: string | null; stamp?: string | null }) {
  const [open, setOpen] = useState(false);
  if (!sig && !stamp) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="flex items-center gap-1 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium">
          <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-3 space-y-2">
        <p className="text-xs font-semibold">{label} approval</p>
        {sig && (
          <div>
            <p className="text-[0.6875rem] text-muted-foreground mb-1">Signature</p>
            <SignatureImage value={sig} enabled={open} alt={`${label} signature`} className="w-full h-12 object-contain bg-background rounded border" />
          </div>
        )}
        {stamp && (
          <div>
            <p className="text-[0.6875rem] text-muted-foreground mb-1">Stamp</p>
            <SignatureImage value={stamp} enabled={open} alt={`${label} stamp`} className="w-20 h-20 object-contain bg-background rounded border" />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function DocumentCard({ doc, showTrainer = false, actions, selectable, selected, onSelectChange, showAiReview, onReturnRequest, hideProgress }: DocumentCardProps) {
  const [showTimeline, setShowTimeline] = useState(false);
  /** Phones only: Verify, audit exports, Timeline and Drive fold behind one More button. */
  const [showMore, setShowMore] = useState(false);
  const unitCode = doc.unit_code || doc.teaching_assignments?.unit_code || '';
  const className = doc.class_code || doc.teaching_assignments?.class_code || '';
  const fileRef = doc.signed_file_url || doc.file_url;
  const isSessionDoc = (SESSION_LEVEL_DOC_TYPES as readonly string[]).includes(doc.document_type || '');


  return (
    <Card className="animate-slide-up">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            {selectable && (
              <Checkbox
                checked={!!selected}
                onCheckedChange={(c) => onSelectChange?.(!!c)}
                className="mt-1"
                aria-label="Select document"
              />
            )}
            <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <FileText className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-sm truncate">{doc.document_type}</p>
              <p className="text-xs text-muted-foreground line-clamp-2 sm:line-clamp-none sm:truncate">
                {unitCode}{className ? ` • ${className}` : ''}
                {doc.unit_name ? ` — ${doc.unit_name}` : ''}
                {isSessionDoc ? 'Whole session' : doc.course_type === 'MODULAR' && doc.module_number ? ` • Module ${doc.module_number}` : doc.term_number ? ` • Term ${doc.term_number}` : ''}
              </p>
              {(doc.week_number || doc.session_index) && (
                <div className="flex items-center gap-1 mt-1 text-xs text-muted-foreground">
                  <Calendar className="w-3 h-3" />
                  <span>
                    {doc.week_number ? `Week ${doc.week_number}` : ''}
                    {doc.session_index ? ` · Session ${doc.session_index}` : ''}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                <ApprovalThumb label="HOD" sig={doc.hod_signature_url} stamp={doc.hod_stamp_url} />
                <ApprovalThumb label="DP" sig={doc.dp_signature_url} stamp={doc.dp_stamp_url} />
                <ApprovalThumb label="IQA" sig={doc.iqa_signature_url} stamp={doc.iqa_stamp_url} />
                <DocPreviewLink
                  fileRef={fileRef}
                  docId={doc.id}
                  version={doc.updated_at}
                  title={[doc.document_type, unitCode, doc.week_number ? `Week ${doc.week_number}` : null].filter(Boolean).join(' · ')}
                  fileName={doc.file_name || undefined}
                />
                <button
                  type="button"
                  onClick={() => setShowMore((v) => !v)}
                  className="sm:hidden flex items-center gap-0.5 px-2 py-1 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium"
                  aria-expanded={showMore}
                  aria-label={showMore ? 'Fewer document actions' : 'More document actions'}
                >
                  <MoreHorizontal className="w-3 h-3" /> {showMore ? 'Less' : 'More'}
                </button>
                <div className={cn(showMore ? 'contents' : 'hidden', 'sm:contents')}>
                <Link
                  to={`/verify/${doc.id}`}
                  className="flex items-center gap-0.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium"
                >
                  <ShieldCheck className="w-2.5 h-2.5" /> Verify
                </Link>
                <AuditTrailButton documentId={doc.id} fileNameHint={unitCode || doc.file_name} />
                <AuditCsvButton documentId={doc.id} fileNameHint={unitCode || doc.file_name} />
                <button
                  type="button"
                  onClick={() => setShowTimeline((v) => !v)}
                  className="flex items-center gap-0.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium"
                  aria-expanded={showTimeline}
                >
                  Timeline {showTimeline ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                </button>
                {(doc as { gdrive_web_view_link?: string | null }).gdrive_web_view_link && (
                  <a
                    href={(doc as { gdrive_web_view_link?: string }).gdrive_web_view_link}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-0.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    Drive
                  </a>
                )}
                </div>
                <RetryDriveSyncButton
                  documentId={doc.id}
                  syncStatus={(doc as { gdrive_sync_status?: string | null }).gdrive_sync_status}
                  lastError={(doc as { gdrive_last_error?: string | null }).gdrive_last_error}
                />
              </div>
              {doc.status === 'REJECTED' && doc.rejection_reason && (
                <p className="mt-2 text-xs px-2 py-1 rounded bg-destructive/10 text-destructive border border-destructive/20">
                  <span className="font-semibold">Rejected: </span>{doc.rejection_reason}
                </p>
              )}
              <RejectionHistoryBanner doc={doc as never} />

            </div>
          </div>
          <StatusBadge status={doc.status} />
        </div>
        {!hideProgress && <ProgressTracker doc={doc} />}
        {showTimeline && (
          <div className="mt-3 pt-3 border-t border-border">
            <DocStatusTimeline doc={doc} compact />
          </div>
        )}
        {(actions || showAiReview || onReturnRequest) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {actions}
            {showAiReview && <AiSummaryButton documentId={doc.id} />}
            {onReturnRequest && (
              <Button size="sm" variant="outline" onClick={onReturnRequest} className="gap-1">
                <RotateCcw className="w-3.5 h-3.5" /> Return
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

