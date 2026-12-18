import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertCircle, Download, ExternalLink, Loader2, Maximize2, Minimize2, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useSignedDocUrl } from '@/hooks/useSignedDocUrl';
import { cn } from '@/lib/utils';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

const MAX_PAGES = 60;

/**
 * Renders every page of a PDF into the available width, one under another.
 * Used inline (rejected-document review, session documents) and inside the
 * full viewer dialog.
 */
export function PdfPages({ url, zoom = 1, className }: { url: string; zoom?: number; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let live = true;
    setDoc(null);
    setError(null);
    const task = pdfjsLib.getDocument(url);
    task.promise.then((d) => { if (live) setDoc(d); }).catch((e) => { if (live) setError(e?.message || 'Could not open the PDF'); });
    return () => { live = false; task.destroy().catch(() => {}); };
  }, [url]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={boxRef} className={cn('w-full', className)}>
      {error && <p className="flex items-center gap-2 p-4 text-sm text-destructive"><AlertCircle className="h-4 w-4" /> {error}</p>}
      {!error && !doc && <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>}
      {doc && width > 0 && Array.from({ length: Math.min(doc.numPages, MAX_PAGES) }, (_, i) => (
        <PdfPage key={i} doc={doc} pageNumber={i + 1} width={Math.max(240, (width - 16) * zoom)} />
      ))}
      {doc && doc.numPages > MAX_PAGES && (
        <p className="p-3 text-center text-xs text-muted-foreground">Showing the first {MAX_PAGES} of {doc.numPages} pages. Download the PDF to see the rest.</p>
      )}
    </div>
  );
}

function PdfPage({ doc, pageNumber, width }: { doc: pdfjsLib.PDFDocumentProxy; pageNumber: number; width: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    doc.getPage(pageNumber).then((page) => {
      if (!live || !canvasRef.current) return;
      const base = page.getViewport({ scale: 1 });
      const ratio = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: (width / base.width) * ratio });
      const canvas = canvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${viewport.width / ratio}px`;
      canvas.style.height = `${viewport.height / ratio}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport }) as unknown as { cancel: () => void; promise: Promise<void> };
      task.promise.catch(() => {});
    });
    return () => { live = false; task?.cancel(); };
  }, [doc, pageNumber, width]);
  return (
    <div className="mx-auto w-fit px-2 py-2">
      <canvas ref={canvasRef} className="bg-white shadow-sm border" aria-label={`Page ${pageNumber}`} />
    </div>
  );
}

interface PdfViewerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileRef: string | null | undefined;
  version?: string | null;
  title?: string;
  fileName?: string | null;
  /** A PDF already at hand (for example a report made on request) instead of a stored file. */
  direct?: { url: string | null; loading?: boolean; error?: string | null; reload?: () => void };
}

/** The document opens inside the app, with zoom, full screen and download. */
export function PdfViewerDialog({ open, onOpenChange, fileRef, version, title = 'Document', fileName, direct }: PdfViewerDialogProps) {
  const signed = useSignedDocUrl(direct ? null : fileRef, { version, enabled: open && !direct });
  const { url, loading, error, reload } = direct
    ? { url: direct.url, loading: !!direct.loading, error: direct.error ?? null, reload: direct.reload ?? (() => {}) }
    : signed;
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onChange = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => { if (!open) { setZoom(1); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } }, [open]);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else panelRef.current?.requestFullscreen?.().catch(() => {});
  }, []);

  const download = () => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || `${title}.pdf`;
    a.click();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[96vw] h-[92vh] p-0 gap-0 flex flex-col [&>button:last-child]:hidden">
        <div ref={panelRef} className="flex flex-col h-full min-h-0 bg-background">
          <div className="flex items-center gap-1 border-b px-2 py-1.5 sm:px-3">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-sm font-semibold">{title}</DialogTitle>
              <DialogDescription className="sr-only">PDF viewer</DialogDescription>
            </div>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} aria-label="Zoom out"><ZoomOut className="h-4 w-4" /></Button>
            <span className="hidden w-12 text-center text-xs text-muted-foreground sm:inline">{Math.round(zoom * 100)}%</span>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} aria-label="Zoom in"><ZoomIn className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={toggleFull} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'}>
              {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={download} disabled={!url} aria-label="Download" title="Download"><Download className="h-4 w-4" /></Button>
            {url && (
              <Button asChild size="icon" variant="ghost" className="hidden h-9 w-9 sm:inline-flex" title="Open in a new tab">
                <a href={url} target="_blank" rel="noreferrer" aria-label="Open in a new tab"><ExternalLink className="h-4 w-4" /></a>
              </Button>
            )}
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => onOpenChange(false)} aria-label="Close"><X className="h-4 w-4" /></Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-muted/40">
            {loading && <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>}
            {error && (
              <div className="flex flex-col items-center gap-3 p-10 text-sm">
                <p className="flex items-center gap-2 text-destructive"><AlertCircle className="h-4 w-4" /> {error}</p>
                <Button size="sm" variant="outline" onClick={reload}><RefreshCw className="mr-1 h-4 w-4" /> Try again</Button>
              </div>
            )}
            {url && !error && <PdfPages url={url} zoom={zoom} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
