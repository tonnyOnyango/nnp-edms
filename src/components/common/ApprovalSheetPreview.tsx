// Visual preview of the "Document Approval & Verification Sheet" that the
// system appends to every PDF during approval. Rendered from the ACTIVE stamp
// layout so the preview always matches what stamp-document produces.

import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FileSignature } from 'lucide-react';
import { useActiveStampLayout } from '@/hooks/useStampLayouts';
import polytechnicLogo from '@/assets/polytechnic-logo.jpg';
import { SYSTEM_NAME } from '@/lib/systemName';

const INSTITUTION = 'The Nyamira National Polytechnic';

const ROLE_LABEL: Record<string, string> = {
  HOD: 'Head of Department',
  IQA_REVIEW: 'Internal Quality Assurance',
  DP: 'Deputy Principal — Academics',
};

interface Props {
  /** Label of the document the sheet will be appended to. */
  docLabel?: string;
  trainerName?: string;
  triggerLabel?: string;
  className?: string;
  /** Render only the sheet body (used inside the bulk preview stepper). */
  inline?: boolean;
  /** Highlight the slot the current approver is about to fill. */
  highlightStage?: 'HOD' | 'IQA_REVIEW' | 'DP' | 'IQA';
  /** The sheet follows the document: landscape documents get a landscape sheet. */
  orientation?: 'portrait' | 'landscape';
}

export function ApprovalSheetBody({ docLabel, trainerName, highlightStage, orientation = 'portrait' }: Omit<Props, 'inline' | 'triggerLabel' | 'className'>) {
  const { stages, headerTitle, label } = useActiveStampLayout();
  const total = stages.length;
  const landscape = orientation === 'landscape';

  return (
    <div
      className={`mx-auto w-full bg-white text-slate-900 border rounded shadow-sm p-5 flex flex-col ${landscape ? 'max-w-[680px] aspect-[1.414/1]' : 'max-w-[520px] aspect-[1/1.414]'}`}
    >
      <div className="flex items-center gap-3">
        <img src={polytechnicLogo} alt="" className="w-10 h-10 object-contain shrink-0" />
        <div className="min-w-0">
          <p className="text-[12px] font-bold text-sky-800 leading-tight">{INSTITUTION}</p>
          <p className="text-[8px] text-slate-500">{SYSTEM_NAME}</p>
          <p className="text-[11px] font-bold text-sky-800 mt-0.5">{headerTitle}</p>
        </div>
      </div>
      <div className="h-[2px] bg-sky-500 mt-2" />
      <div className="h-[2px] w-1/6 bg-green-600" />
      <p className="text-[8px] text-slate-500 mt-1 mb-2">
        System-generated. Each stage below is signed in order by the responsible officer.
      </p>
      {(docLabel || trainerName) && (
        <p className="text-[8px] text-muted-foreground mb-2">
          {docLabel}{docLabel && trainerName ? ' · ' : ''}{trainerName}
        </p>
      )}

      <div className={`flex-1 flex gap-2 ${landscape ? 'flex-row' : 'flex-col'}`}>
        {stages.map((s) => {
          const active = highlightStage === s.stage;
          return (
            <div
              key={s.stage}
              className={`flex-1 min-w-0 border px-3 py-2 relative ${active ? 'border-sky-500 border-t-4 bg-sky-50' : 'border-sky-200'}`}
            >
              <p className={`text-[9px] font-bold text-sky-800 ${active ? 'pr-14' : ''}`}>{s.title}</p>
              <div className="mt-3 h-5 border-b border-foreground/40 w-2/5" />
              <p className="text-[8px] mt-1">Name: ____________________</p>
              <p className="text-[8px]">Role: {ROLE_LABEL[s.stage] || s.stage}</p>
              <p className="text-[7px] text-muted-foreground">Date &amp; time: recorded on approval</p>
              <div
                className={`${landscape ? 'mt-3' : 'absolute right-3 top-1/2 -translate-y-1/2'} rounded-full border border-dashed border-slate-400 flex items-center justify-center`}
                style={{ width: Math.round(s.stamp_size * 0.45), height: Math.round(s.stamp_size * 0.45) }}
              >
                <span className="text-[7px] text-slate-500">STAMP</span>
              </div>
              {active && <Badge className="absolute right-2 top-2 text-[8px]">Your slot</Badge>}
            </div>
          );
        })}
      </div>

      <div className="border-t mt-2 pt-1">
        <p className="text-[7px] text-muted-foreground">
          Archived by Internal Quality Assurance — recorded on archival · layout {label}
        </p>
      </div>
      <p className="sr-only">{total} signing stages</p>
    </div>
  );
}

export function ApprovalSheetPreview({ docLabel, trainerName, triggerLabel, className, highlightStage }: Props) {
  const [open, setOpen] = useState(false);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const { label } = useActiveStampLayout();

  return (
    <>
      <Button type="button" variant="outline" size="sm" className={className} onClick={() => setOpen(true)}>
        <FileSignature className="w-3.5 h-3.5 mr-1" />
        {triggerLabel || 'Preview approval sheet'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Approval &amp; verification sheet preview</DialogTitle>
            <DialogDescription>
              This page is appended automatically to the end of the PDF using layout <strong>{label}</strong>.
              Each approver signs their own evenly spaced slot in order — nothing is written over the content.
            </DialogDescription>
          </DialogHeader>

          <SheetOrientationToggle value={orientation} onChange={setOrientation} />
          <ApprovalSheetBody docLabel={docLabel} trainerName={trainerName} highlightStage={highlightStage} orientation={orientation} />

          <p className="text-xs text-muted-foreground">
            Approvers may instead place their signature directly on a page of the document. In that case this
            sheet still records the stage details for audit purposes. IQAO archival is recorded in the footer.
            The sheet follows the document: a landscape document gets a landscape sheet.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Switch between the portrait and landscape versions of the sheet preview. */
export function SheetOrientationToggle({ value, onChange }: { value: 'portrait' | 'landscape'; onChange: (v: 'portrait' | 'landscape') => void }) {
  return (
    <div className="flex items-center gap-2 text-sm" role="group" aria-label="Sheet orientation">
      <span className="text-muted-foreground">For a document in</span>
      {(['portrait', 'landscape'] as const).map((o) => (
        <Button key={o} type="button" size="sm" variant={value === o ? 'default' : 'outline'} aria-pressed={value === o} onClick={() => onChange(o)}>
          {o === 'portrait' ? 'Portrait' : 'Landscape'}
        </Button>
      ))}
    </div>
  );
}
