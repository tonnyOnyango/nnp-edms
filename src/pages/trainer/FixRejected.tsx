// One screen for a rejected document: the PDF as it was rejected, who rejected
// it, at which stage and why (with earlier rounds), and the corrected upload.

import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileText, Loader2, Maximize2, Paperclip, Upload, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PdfPages, PdfViewerDialog } from '@/components/common/PdfViewer';
import { useSignedDocUrl } from '@/hooks/useSignedDocUrl';
import { useRejectionHistory } from '@/components/common/RejectionHistoryBanner';
import { useSubmitDocument } from '@/hooks/useDocuments';
import { useSystemLock } from '@/hooks/useSystemLock';
import { checkSubmissionWindow } from '@/hooks/useAcademicSession';
import { compressForUpload, formatBytes } from '@/lib/compressUpload';
import { STAGE_LABEL } from '@/lib/notify';
import { SESSION_RECORD_DOC_TYPES, WEEKLY_DOC_TYPES, type SessionTerm } from '@/lib/sessions';
import { errorMessage } from '@/lib/errorMessage';
import { toast } from '@/hooks/use-toast';
import type { Database } from '@/integrations/supabase/types';

type Doc = Database['public']['Tables']['documents']['Row'];
type DocumentType = Database['public']['Enums']['document_type'];

const MAX_BYTES = 20 * 1024 * 1024;

export default function FixRejected() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [fullOpen, setFullOpen] = useState(false);
  const submitDoc = useSubmitDocument();
  const { writesBlocked, lock_reason } = useSystemLock();

  const { data: doc, isLoading, error } = useQuery({
    queryKey: ['fix-rejected', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('documents').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as Doc | null;
    },
  });
  const { data: history = [] } = useRejectionHistory(id, !!doc);
  const fileRef = doc ? (doc.signed_file_url || doc.file_url) : null;
  const { url, loading: pdfLoading, error: pdfError } = useSignedDocUrl(fileRef, { version: doc?.updated_at ?? null, enabled: !!doc });

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  if (error || !doc) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        {error ? errorMessage(error, 'Could not open this document.') : 'Document not found.'}{' '}
        <Link to="/submissions" className="underline">Back to My Submissions</Link>
      </div>
    );
  }

  const latest = history[0];
  const stage = latest?.stage || (doc as { last_rejected_stage?: string | null }).last_rejected_stage || null;
  const reason = doc.rejection_reason || latest?.reason || null;
  const when = latest?.created_at || doc.updated_at;
  const earlier = history.slice(1);
  const isRejected = doc.status === 'REJECTED';
  const title = [doc.document_type, doc.unit_code, doc.week_number ? `Week ${doc.week_number}` : null].filter(Boolean).join(' · ');

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      toast({ title: 'PDF only', description: 'Choose the corrected document as a PDF file.', variant: 'destructive' });
      return;
    }
    if (f.size > MAX_BYTES * 3) {
      toast({ title: 'File too large', description: `${formatBytes(f.size)} is far above the ${formatBytes(MAX_BYTES)} limit.`, variant: 'destructive' });
      return;
    }
    setFile(f);
  };

  const submit = async () => {
    if (!file) return;
    try {
      setBusy('Checking the submission window…');
      const window = await checkSubmissionWindow(doc.session_year as number, doc.session_term as SessionTerm);
      if (!window.allowed) throw new Error(window.reason || 'Submissions are closed for this session.');
      setBusy('Compressing…');
      const { file: optimised, finalSize } = await compressForUpload(file);
      if (finalSize > MAX_BYTES) throw new Error(`After compression the PDF is ${formatBytes(finalSize)}, above the ${formatBytes(MAX_BYTES)} limit. Reduce its size and try again.`);
      setBusy('Uploading to Google Drive…');
      const weekly = (WEEKLY_DOC_TYPES as readonly string[]).includes(doc.document_type)
        || (SESSION_RECORD_DOC_TYPES as readonly string[]).includes(doc.document_type);
      await submitDoc.mutateAsync({
        file: optimised,
        assignmentId: doc.assignment_id,
        documentType: doc.document_type as DocumentType,
        submissionType: weekly ? 'WEEKLY' : 'ONE_TIME',
        weekNumber: doc.week_number ?? undefined,
        sessionIndex: doc.session_index ?? undefined,
        sessionsPerWeek: doc.sessions_per_week ?? undefined,
        department: doc.department,
        unitCode: doc.unit_code ?? undefined,
        unitName: doc.unit_name ?? undefined,
        classCode: doc.class_code ?? undefined,
        sessionYear: doc.session_year as number,
        sessionTerm: doc.session_term as SessionTerm,
        termNumber: doc.term_number,
        courseType: (doc.course_type as 'MODULAR' | 'CYCLE') ?? 'MODULAR',
        moduleNumber: doc.module_number,
        courseId: doc.course_id,
        resubmitOf: doc.id,
        resubmissionNote: note,
      });
      toast({ title: 'Resubmitted', description: `${doc.document_type} is back with the Head of Department for verification.` });
      navigate('/submissions');
    } catch (e) {
      toast({ title: 'Could not resubmit', description: errorMessage(e, 'Upload failed'), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pb-8">
      <PageHeader
        title="Review & fix"
        subtitle={title}
        action={
          <Button variant="ghost" size="sm" asChild>
            <Link to="/submissions"><ArrowLeft className="w-4 h-4 mr-1" /> My Submissions</Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
        {/* Side panel first on phones: reason, then the upload, then the PDF. */}
        <div className="space-y-4 lg:order-last lg:sticky lg:top-20">
          <Card className={isRejected ? 'border-destructive/40' : ''}>
            <CardContent className="p-4 space-y-2 text-sm">
              {isRejected ? (
                <>
                  <p className="flex items-center gap-1.5 font-semibold text-destructive">
                    <AlertTriangle className="w-4 h-4" /> Rejected{stage ? ` by the ${STAGE_LABEL[stage] || stage}` : ''}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {latest?.rejected_by_name ? `${latest.rejected_by_name} · ` : ''}{new Date(when).toLocaleString()} · version {doc.version ?? 1}
                  </p>
                  <div className="rounded-md bg-destructive/5 border border-destructive/20 p-2.5">
                    <p className="text-xs font-medium mb-0.5">Reason</p>
                    <p className="whitespace-pre-wrap">{reason || 'No comment was given.'}</p>
                  </div>
                  {doc.return_note && <p className="text-xs"><span className="font-medium">Note: </span>{doc.return_note}</p>}
                </>
              ) : (
                <p className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" /> Already resubmitted, now waiting for approval.
                </p>
              )}
              {earlier.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer font-medium">Earlier rejections ({earlier.length})</summary>
                  <ul className="mt-1.5 space-y-1">
                    {earlier.map((h) => (
                      <li key={h.id} className="rounded bg-muted/50 px-2 py-1">
                        <span className="font-medium">v{h.document_version} · {STAGE_LABEL[h.stage] || h.stage}</span>
                        {h.rejected_by_name ? ` · ${h.rejected_by_name}` : ''} · {new Date(h.created_at).toLocaleDateString()}
                        {h.reason && <div className="text-muted-foreground">{h.reason}</div>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>

          {isRejected && (
            <Card>
              <CardContent className="p-4 space-y-3">
                <p className="text-sm font-semibold">Upload the corrected PDF</p>
                <input ref={fileInput} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
                {file ? (
                  <div className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs">
                    <FileText className="w-4 h-4 text-primary shrink-0" />
                    <span className="truncate flex-1">{file.name}</span>
                    <span className="text-muted-foreground shrink-0">{formatBytes(file.size)}</span>
                    <button type="button" onClick={() => setFile(null)} aria-label="Remove file" disabled={!!busy}><X className="w-3.5 h-3.5" /></button>
                  </div>
                ) : (
                  <Button variant="outline" className="w-full gap-1.5" onClick={() => fileInput.current?.click()}>
                    <Paperclip className="w-4 h-4" /> Choose PDF
                  </Button>
                )}
                <div className="space-y-1">
                  <Label className="text-xs">What did you correct? (shown to the approver)</Label>
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value.slice(0, 500))}
                    placeholder="e.g. Added the missing objectives and corrected the week."
                    className="text-sm min-h-[72px]"
                  />
                </div>
                {writesBlocked && (
                  <p className="text-xs text-destructive">The system is locked{lock_reason ? `: ${lock_reason}` : ''}.</p>
                )}
                <Button className="w-full gap-1.5" onClick={submit} disabled={!file || !!busy || writesBlocked}>
                  {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> {busy}</> : <><Upload className="w-4 h-4" /> Resubmit</>}
                </Button>
                <p className="text-xs text-muted-foreground">
                  The corrected file replaces the rejected one. Need to change the unit, week or type?{' '}
                  <Link to={`/upload?resubmit=${doc.id}`} className="underline">Use the full upload form</Link>.
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <span className="text-sm font-medium truncate flex-1">{isRejected ? 'Rejected copy' : 'Current copy'}</span>
            {fileRef && (
              <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={() => setFullOpen(true)}>
                <Maximize2 className="w-3.5 h-3.5" /> Full screen
              </Button>
            )}
          </div>
          <div className="h-[70vh] lg:h-[calc(100vh-12rem)] overflow-auto bg-muted/40">
            {!fileRef ? (
              <p className="p-6 text-sm text-muted-foreground">No file is attached to this document.</p>
            ) : pdfError ? (
              <p className="p-6 text-sm text-destructive">The PDF could not be loaded. {String(pdfError)}</p>
            ) : pdfLoading || !url ? (
              <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
            ) : (
              <PdfPages url={url} />
            )}
          </div>
        </Card>
      </div>

      <PdfViewerDialog open={fullOpen} onOpenChange={setFullOpen} fileRef={fileRef} version={doc.updated_at} title={title} fileName={doc.file_name || undefined} />
    </div>
  );
}
