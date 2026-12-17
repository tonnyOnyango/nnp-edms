import { useState } from 'react';
import { Eye } from 'lucide-react';
import { PdfViewerDialog } from '@/components/common/PdfViewer';
import { markDocOpened } from '@/lib/openedDocs';

interface DocPreviewLinkProps {
  fileRef: string | null | undefined;
  /** Tailwind size variant — defaults to compact pill matching DocumentCard */
  variant?: 'pill' | 'button';
  label?: string;
  /** When given, opening the PDF is remembered (some approvals need it). */
  docId?: string;
  /** Document's last-changed time, so a newer version is never served from an old cached copy. */
  version?: string | null;
  /** Shown in the viewer's header. */
  title?: string;
  /** Name used when downloading from the viewer. */
  fileName?: string;
}

/**
 * "View PDF": opens the document inside the app (zoom, full screen,
 * download). The PDF is fetched only when opened, not when the card shows.
 */
export function DocPreviewLink({ fileRef, variant = 'pill', label = 'View PDF', docId, version, title, fileName }: DocPreviewLinkProps) {
  const [open, setOpen] = useState(false);
  if (!fileRef) return null;

  const baseClass =
    variant === 'pill'
      ? 'flex items-center gap-0.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded bg-muted hover:bg-muted/70 transition-colors text-[0.6875rem] font-medium'
      : 'inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium';

  return (
    <>
      <button
        type="button"
        className={baseClass}
        onClick={() => { markDocOpened(docId); setOpen(true); }}
      >
        <Eye className="w-3 h-3" aria-hidden /> {label}
      </button>
      <PdfViewerDialog open={open} onOpenChange={setOpen} fileRef={fileRef} version={version} title={title || label} fileName={fileName} />
    </>
  );
}
