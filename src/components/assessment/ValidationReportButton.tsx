import { useCallback, useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PdfViewerDialog } from '@/components/common/PdfViewer';
import { fetchValidationReport, validationReportFileName } from '@/hooks/useSittings';

/** Opens a paper's validation report inside the app, with download and open-in-a-new-tab. */
export function ValidationReportButton({ reviewId, name, label = 'Validation report', size = 'sm', variant = 'outline' }: {
  reviewId: string; name: string; label?: string;
  size?: 'sm' | 'default'; variant?: 'outline' | 'ghost' | 'default' | 'secondary';
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    let made: string | null = null;
    setLoading(true); setError(null); setUrl(null);
    fetchValidationReport(reviewId)
      .then((blob) => { if (!live) return; made = URL.createObjectURL(blob); setUrl(made); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [open, reviewId, nonce]);

  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}>
        <FileText className="mr-1 h-4 w-4" />{label}
      </Button>
      <PdfViewerDialog open={open} onOpenChange={setOpen} fileRef={null} title={`Validation report · ${name}`}
        fileName={validationReportFileName(name)} direct={{ url, loading, error, reload }} />
    </>
  );
}
