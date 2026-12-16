import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Loader2, ChevronLeft, ChevronRight, RotateCw } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ApprovalPlacement } from '@/hooks/useDocuments';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

interface PlacementModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pdfUrl: string;
  signatureUrl: string;
  stampUrl: string;
  stage: 'HOD' | 'IQA_REVIEW' | 'DP' | 'IQA';
  /** True when policy says a stamp must be embedded for this document type. */
  stampMandatory?: boolean;
  /** True when signature-only is explicitly allowed by policy. */
  signatureOnlyAllowed?: boolean;
  /** Optional policy notes shown inline. */
  policyNote?: string | null;
  /** True while the sign request is running — keeps the dialog mounted with a spinner. */
  busy?: boolean;
  onConfirm: (placement: ApprovalPlacement | null) => void;
}

type Box = { x: number; y: number; w: number; h: number; rot: number; opacity: number };

const DEFAULT_SIG: Box = { x: 0.06, y: 0.85, w: 0.22, h: 0.05, rot: 0, opacity: 1 };
const DEFAULT_STAMP: Box = { x: 0.34, y: 0.83, w: 0.12, h: 0.085, rot: 0, opacity: 1 };

const MIN_W = 0.04;
const MIN_H = 0.02;

const storageKey = (stage: string) => `placement:${stage}`;

type Stored = { sig: Box; stamp: Box; page?: number; autofill?: boolean };

function loadStored(stage: string): Stored | null {
  try {
    const raw = localStorage.getItem(storageKey(stage));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.sig || !parsed?.stamp) return null;
    // Backfill missing fields for older saves
    parsed.sig = { rot: 0, opacity: 1, ...parsed.sig };
    parsed.stamp = { rot: 0, opacity: 1, ...parsed.stamp };
    return parsed as Stored;
  } catch { return null; }
}

function saveStored(stage: string, data: Stored) {
  try { localStorage.setItem(storageKey(stage), JSON.stringify(data)); } catch { /* ignore */ }
}

type DragState =
  | { kind: 'move'; which: 'sig' | 'stamp'; offX: number; offY: number }
  | { kind: 'resize'; which: 'sig' | 'stamp'; anchorFx: number; anchorFy: number };

export function PlacementModal({
  open, onOpenChange, pdfUrl, signatureUrl, stampUrl, stage,
  stampMandatory = false, signatureOnlyAllowed = false, policyNote, busy = false, onConfirm,
}: PlacementModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [rendering, setRendering] = useState(false);
  const [pageSize, setPageSize] = useState({ w: 0, h: 0 });

  const [sig, setSig] = useState<Box>(DEFAULT_SIG);
  const [stamp, setStamp] = useState<Box>(DEFAULT_STAMP);
  const [autofill, setAutofill] = useState(true);
  // Layout-first: the active approval-sheet layout is used unless the approver
  // explicitly opts into placing marks on the document page itself.
  const [useLayout, setUseLayout] = useState(true);
  const [drag, setDrag] = useState<DragState | null>(null);

  useEffect(() => {
    if (!open) return;
    const stored = loadStored(stage);
    if (stored) {
      setSig(stored.sig);
      setStamp(stored.stamp);
      setAutofill(stored.autofill ?? true);
      setUseLayout(true);
    } else {
      setSig(DEFAULT_SIG);
      setStamp(DEFAULT_STAMP);
      setAutofill(true);
      setUseLayout(true);
    }
  }, [open, stage]);

  useEffect(() => {
    if (!open || !pdfUrl) return;
    let cancelled = false;
    (async () => {
      setRendering(true);
      try {
        const doc = await pdfjsLib.getDocument(pdfUrl).promise;
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        const stored = loadStored(stage);
        setPageNum(stored?.page && stored.page <= doc.numPages ? stored.page : doc.numPages);
      } catch (e) { console.error('PDF load failed', e); }
      finally { if (!cancelled) setRendering(false); }
    })();
    return () => { cancelled = true; };
  }, [open, pdfUrl, stage]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !containerRef.current) return;
    let cancelled = false;
    (async () => {
      setRendering(true);
      const page = await pdfDoc.getPage(pageNum);
      if (cancelled) return;
      const containerW = containerRef.current!.clientWidth;
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, containerW / baseViewport.width);
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current!;
      const ctx = canvas.getContext('2d')!;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      await page.render({ canvasContext: ctx, viewport }).promise;
      if (!cancelled) {
        setPageSize({ w: viewport.width, h: viewport.height });
        setRendering(false);
      }
    })();
    return () => { cancelled = true; };
  }, [pdfDoc, pageNum]);

  const onMovePointerDown = (which: 'sig' | 'stamp') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = (e.currentTarget.parentElement as HTMLDivElement).getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    const box = which === 'sig' ? sig : stamp;
    setDrag({ kind: 'move', which, offX: fx - box.x, offY: fy - box.y });
  };

  const onResizePointerDown = (which: 'sig' | 'stamp') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = which === 'sig' ? sig : stamp;
    setDrag({ kind: 'resize', which, anchorFx: box.x, anchorFy: box.y });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    const setter = drag.which === 'sig' ? setSig : setStamp;

    if (drag.kind === 'move') {
      setter((b) => ({
        ...b,
        x: Math.min(1 - b.w, Math.max(0, fx - drag.offX)),
        y: Math.min(1 - b.h, Math.max(0, fy - drag.offY)),
      }));
    } else {
      const newW = Math.min(1 - drag.anchorFx, Math.max(MIN_W, fx - drag.anchorFx));
      const newH = Math.min(1 - drag.anchorFy, Math.max(MIN_H, fy - drag.anchorFy));
      setter((b) => ({ ...b, w: newW, h: newH }));
    }
  };

  const onPointerUp = () => setDrag(null);

  // Effective stamp visibility:
  //  - hidden when no stamp file exists,
  //  - hidden when policy forbids stamp AND signature-only is allowed (cleaner UI),
  //  - always shown when policy says stamp is mandatory.
  const hasStamp = !!stampUrl && (stampMandatory || !signatureOnlyAllowed || !!stampUrl);

  const handleConfirm = (useDefault: boolean) => {
    if (useDefault) {
      onConfirm({ autofill });
    } else {
      saveStored(stage, { sig, stamp, page: pageNum, autofill });
      onConfirm({
        page: pageNum,
        sigX: sig.x, sigY: sig.y, sigW: sig.w, sigH: sig.h, sigRot: sig.rot, sigOpacity: sig.opacity,
        ...(hasStamp ? {
          stampX: stamp.x, stampY: stamp.y, stampW: stamp.w, stampH: stamp.h, stampRot: stamp.rot, stampOpacity: stamp.opacity,
        } : {}),
        autofill,
      });
    }
  };

  const handleResetDefaults = () => {
    setSig(DEFAULT_SIG); setStamp(DEFAULT_STAMP);
  };

  const rotateOne = (which: 'sig' | 'stamp') => {
    const setter = which === 'sig' ? setSig : setStamp;
    setter((b) => ({ ...b, rot: (b.rot + 90) % 360 }));
  };

  const renderControls = (which: 'sig' | 'stamp', label: string) => {
    const box = which === 'sig' ? sig : stamp;
    const setter = which === 'sig' ? setSig : setStamp;
    return (
      <div className="space-y-1.5 border rounded p-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium">{label}</span>
          <Button size="sm" variant="ghost" onClick={() => rotateOne(which)} className="h-6 px-1.5 text-[0.6875rem] gap-1">
            <RotateCw className="w-3 h-3" /> {box.rot}°
          </Button>
        </div>
        <div>
          <div className="flex justify-between text-[0.6875rem] text-muted-foreground"><span>Size</span><span>{Math.round(box.w * 100)}%</span></div>
          <Slider min={4} max={60} step={1} value={[Math.round(box.w * 100)]}
            onValueChange={(v) => setter((b) => ({ ...b, w: v[0] / 100 }))} />
        </div>
        <div>
          <div className="flex justify-between text-[0.6875rem] text-muted-foreground"><span>Opacity</span><span>{Math.round(box.opacity * 100)}%</span></div>
          <Slider min={20} max={100} step={5} value={[Math.round(box.opacity * 100)]}
            onValueChange={(v) => setter((b) => ({ ...b, opacity: v[0] / 100 }))} />
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>Review document &amp; sign</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {useLayout
              ? 'Preview the document, then sign — your signature and stamp are placed automatically in this stage\u2019s slot on the approval sheet.'
              : 'Drag to move, drag the corner to resize. Use the controls to rotate, resize and adjust opacity.'}
          </p>
          {stampMandatory && !stampUrl && (
            <p className="text-xs text-destructive">Stamp is required for this document type — add one in Profile Settings before approving.</p>
          )}
          {signatureOnlyAllowed && !stampMandatory && (
            <p className="text-xs text-muted-foreground">Signature-only approval is allowed for this document type.</p>
          )}
          {policyNote && <p className="text-xs text-muted-foreground italic">{policyNote}</p>}
        </DialogHeader>

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1">
            <Button size="sm" variant="outline" disabled={pageNum <= 1} onClick={() => setPageNum(p => Math.max(1, p - 1))} className="h-7 px-2">
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
            <span className="px-2">Page {pageNum} / {numPages}</span>
            <Button size="sm" variant="outline" disabled={pageNum >= numPages} onClick={() => setPageNum(p => Math.min(numPages, p + 1))} className="h-7 px-2">
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <Switch id="uselayout" checked={useLayout} onCheckedChange={setUseLayout} />
              <Label htmlFor="uselayout" className="text-xs cursor-pointer">
                {useLayout ? 'Use approval sheet layout' : 'Place on this page instead'}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="autofill" checked={autofill} onCheckedChange={setAutofill} />
              <Label htmlFor="autofill" className="text-xs cursor-pointer">
                {autofill ? 'Auto-fill name & date' : 'Leave blanks to fill by hand'}
              </Label>
            </div>
            <Button size="sm" variant="ghost" onClick={handleResetDefaults} className="h-7 px-2 text-xs">Reset</Button>
          </div>
        </div>

        <div className="flex gap-3 flex-1 overflow-hidden">
          <div ref={containerRef} className="flex-1 overflow-auto bg-muted rounded p-3 flex justify-center">
            <div
              className="relative inline-block"
              style={{ width: pageSize.w, height: pageSize.h }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              <canvas ref={canvasRef} className="block bg-background shadow" />
              {rendering && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Loader2 className="w-6 h-6 animate-spin text-primary" />
                </div>
              )}
              {!useLayout && (
              <div
                onPointerDown={onMovePointerDown('sig')}
                className="absolute border-2 border-primary bg-primary/15 cursor-move flex items-center justify-center select-none"
                style={{
                  left: `${sig.x * 100}%`, top: `${sig.y * 100}%`,
                  width: `${sig.w * 100}%`, height: `${sig.h * 100}%`,
                  touchAction: 'none',
                }}
              >
                <img src={signatureUrl} alt="sig" className="max-w-full max-h-full object-contain pointer-events-none"
                  onError={() => console.warn('[PlacementModal] signature image failed to load:', signatureUrl)}
                  style={{ transform: `rotate(${sig.rot}deg)`, opacity: sig.opacity }} />
                <div onPointerDown={onResizePointerDown('sig')}
                  className="absolute -right-1 -bottom-1 w-3 h-3 bg-primary border border-background cursor-se-resize"
                  style={{ touchAction: 'none' }} />
              </div>
              )}
              {!useLayout && hasStamp && (
                <div
                  onPointerDown={onMovePointerDown('stamp')}
                  className="absolute border-2 border-accent-foreground bg-accent cursor-move flex items-center justify-center select-none"
                  style={{
                    left: `${stamp.x * 100}%`, top: `${stamp.y * 100}%`,
                    width: `${stamp.w * 100}%`, height: `${stamp.h * 100}%`,
                    touchAction: 'none',
                  }}
                >
                  <img src={stampUrl} alt="stamp" className="max-w-full max-h-full object-contain pointer-events-none"
                    onError={() => console.warn('[PlacementModal] stamp image failed to load:', stampUrl)}
                    style={{ transform: `rotate(${stamp.rot}deg)`, opacity: stamp.opacity }} />
                  <div onPointerDown={onResizePointerDown('stamp')}
                    className="absolute -right-1 -bottom-1 w-3 h-3 bg-accent-foreground border border-background cursor-se-resize"
                    style={{ touchAction: 'none' }} />
                </div>
              )}
            </div>
          </div>
          <div className="w-52 shrink-0 space-y-2 overflow-auto">
            {useLayout ? (
              <div className="border rounded p-2 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground text-xs">Approval sheet layout</p>
                <p>Your signature and stamp go into the ordered slot for this stage:</p>
                <ol className="list-decimal pl-4">
                  <li>Verified by Head of Department</li>
                  <li>Reviewed by IQAO</li>
                  <li>Approved by Deputy Principal — Academics</li>
                </ol>
                <p>Turn off the toggle above to place marks on this page instead.</p>
              </div>
            ) : (
              <>
                {renderControls('sig', 'Signature')}
                {hasStamp && renderControls('stamp', 'Stamp')}
              </>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          {useLayout ? (
            <Button disabled={busy} onClick={() => handleConfirm(true)}>
              {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
              Sign on approval sheet
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => handleConfirm(false)}>
              {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
              Sign at this position
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
