import { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PdfViewerDialog } from '@/components/common/PdfViewer';
import { toast } from '@/hooks/use-toast';
import { isWordFile, vaultDownloadUrl, vaultRef } from '@/hooks/useAssessmentTools';
import { PAPERS, type PaperKind } from '@/lib/assessment';

export interface PaperFile { kind?: PaperKind | string; storage_path: string; file_name: string; pages?: number | null; label?: string }

/** Buttons that open a paper's files: PDFs in the app, Word files by download. */
export function PaperFiles({ files, title, onOpen }: { files: PaperFile[]; title: string; onOpen?: (f: PaperFile) => void }) {
  const [viewing, setViewing] = useState<PaperFile | null>(null);
  const open = async (f: PaperFile) => {
    onOpen?.(f);
    if (!isWordFile(f.file_name)) { setViewing(f); return; }
    try { window.location.assign(await vaultDownloadUrl(f.storage_path, f.file_name)); }
    catch (e) { toast({ title: 'Could not open the file', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
  };
  const name = (f: PaperFile) => f.label || PAPERS[f.kind as PaperKind]?.label || f.file_name;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {files.map((f) => (
          <Button key={f.storage_path} type="button" variant="outline" size="sm" onClick={() => void open(f)} title={f.file_name}>
            {isWordFile(f.file_name) ? <Download className="mr-1 h-4 w-4" /> : <Eye className="mr-1 h-4 w-4" />}
            {name(f)}{f.pages ? ` · ${f.pages} p` : ''}{isWordFile(f.file_name) ? ' (Word)' : ''}
          </Button>
        ))}
      </div>
      <PdfViewerDialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}
        fileRef={viewing ? vaultRef(viewing.storage_path) : null}
        title={viewing ? `${title} · ${name(viewing)}` : undefined} fileName={viewing?.file_name} />
    </>
  );
}
