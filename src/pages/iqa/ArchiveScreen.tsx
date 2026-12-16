import { useState, useMemo, useEffect } from 'react';
import { useDocumentsByStatus, useBulkUpdateDocumentStatus, useUpdateDocumentStatus, useAllDocuments, type ApprovalPlacement } from '@/hooks/useDocuments';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/common/PageHeader';
import { DocumentCard } from '@/components/common/DocumentCard';
import { BulkActionBar } from '@/components/common/BulkActionBar';
import { PlacementModal } from '@/components/common/PlacementModal';
import { ReturnStageDialog } from '@/components/common/ReturnStageDialog';

import { TermFilter, type TermFilterValue, filterByTerm, termCounts, pickDefaultTerm } from '@/components/common/TermFilter';
import { GroupByControl, groupDocs, GroupSection, type GroupByKey } from '@/components/common/GroupByControl';
import { HierarchyView, hierarchyFor } from '@/components/common/HierarchyGroups';

import { BulkSignButton } from '@/components/common/BulkSignButton';
import { Button } from '@/components/ui/button';
import { ActionGuardButton } from '@/components/common/ActionGuardButton';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { getCachedSignedUrl, resolveSignatureUrl } from '@/hooks/useSignedDocUrl';
import { Archive, Loader2, Download, ShieldAlert, RotateCw, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatusBadge } from '@/components/common/StatusBadge';

export default function ArchiveScreen() {
  const { currentUser } = useAuth();
  const { data: pendingDocs, isLoading: loadingPending } = useDocumentsByStatus('DP_APPROVED');
  const { data: archivedDocs, isLoading: loadingArchived } = useDocumentsByStatus('ARCHIVED');
  const { data: allDocs } = useAllDocuments();
  const updateStatus = useUpdateDocumentStatus();
  const bulkUpdate = useBulkUpdateDocumentStatus();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [placementDoc, setPlacementDoc] = useState<{ id: string; pdfUrl: string; sigUrl: string; stampUrl: string } | null>(null);
  const [earlyDoc, setEarlyDoc] = useState<{ id: string; fileUrl: string; fileName: string; status: string; documentType: string } | null>(null);
  const [earlyReason, setEarlyReason] = useState('');
  const [earlyBusy, setEarlyBusy] = useState(false);
  const [dpaAck, setDpaAck] = useState(false);
  const [termFilter, setTermFilter] = useState<TermFilterValue>('ALL');
  const [termInitialized, setTermInitialized] = useState(false);
  const [deptFilter, setDeptFilter] = useState<string>('');
  const [bulkRetrying, setBulkRetrying] = useState(false);
  const [returnDocId, setReturnDocId] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<GroupByKey>('HIERARCHY');
  const [downloadingZip, setDownloadingZip] = useState(false);


  const allPending = useMemo(() => pendingDocs || [], [pendingDocs]);
  const allArchived = useMemo(() => archivedDocs || [], [archivedDocs]);

  useEffect(() => {
    if (!termInitialized && allPending.length > 0) {
      setTermFilter(pickDefaultTerm(allPending));
      setTermInitialized(true);
    }
  }, [allPending, termInitialized]);

  const counts = useMemo(
    () => termCounts([...allPending, ...allArchived]),
    [allPending, allArchived],
  );
  const pending = useMemo(() => filterByTerm(allPending, termFilter), [allPending, termFilter]);
  const archived = useMemo(() => filterByTerm(allArchived, termFilter), [allArchived, termFilter]);

  // Early-access pool: once-per-term docs (ONE_TIME) that have a file, regardless of status.
  // Excludes already-archived docs (those use the normal Archived tab).
  const earlyPool = useMemo(() => {
    const docs = filterByTerm(allDocs || [], termFilter);
    return docs.filter(d =>
      d.submission_type === 'ONE_TIME' &&
      (d.file_url || d.signed_file_url) &&
      d.status !== 'ARCHIVED'
    );
  }, [allDocs, termFilter]);

  const confirmEarlyDownload = async () => {
    if (!earlyDoc || !currentUser) return;
    if (earlyReason.trim().length < 10) {
      toast({ title: 'Reason required', description: 'Please provide at least 10 characters explaining why this early download is needed.', variant: 'destructive' });
      return;
    }
    if (!dpaAck) {
      toast({ title: 'DPA acknowledgement required', description: 'You must acknowledge your obligations under the Kenya DPA 2019.', variant: 'destructive' });
      return;
    }
    setEarlyBusy(true);
    try {
      // 1) Log to audit_logs (DPA 2019 compliance trail)
      const { error: logErr } = await supabase.from('audit_logs').insert({
        document_id: earlyDoc.id,
        action: 'IQA_EARLY_DOWNLOAD',
        performed_by: currentUser.id,
        details: {
          reason: earlyReason.trim(),
          document_status: earlyDoc.status,
          document_type: earlyDoc.documentType,
          dpa_basis: 'Kenya Data Protection Act 2019, s.30(1)(b) & (e) — performance of public duty / legitimate interest of IQAO oversight',
          dpa_acknowledged: true,
          downloaded_at: new Date().toISOString(),
        },
      });
      if (logErr) throw logErr;

      // 2) Fetch signed URL and trigger download
      const url = await getCachedSignedUrl(earlyDoc.fileUrl);
      const a = document.createElement('a');
      a.href = url;
      a.download = earlyDoc.fileName || 'document.pdf';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();

      toast({ title: 'Download started', description: 'Action logged in audit trail per Kenya DPA 2019.' });
      setEarlyDoc(null);
      setEarlyReason('');
    } catch (e) {
      toast({ title: 'Download failed', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setEarlyBusy(false);
    }
  };

  const handleArchive = async (docId: string) => {
    const doc = allPending.find(d => d.id === docId);
    if (!doc) return;
    const { data: profile } = await supabase
      .from('profiles').select('signature_url, stamp_url, stamp_required').eq('user_id', currentUser!.id).single();
    const profAny = profile as unknown as { signature_url?: string; stamp_url?: string; stamp_required?: boolean } | null;
    if (!profAny?.signature_url) {
      toast({ title: 'Setup required', description: 'Add a signature (upload, draw or type one) in Profile Settings first.', variant: 'destructive' });
      return;
    }
    if (profAny.stamp_required !== false && !profAny.stamp_url) {
      toast({ title: 'Stamp required', description: 'Upload a stamp in Profile Settings, or turn off "Stamp required" to archive with just your signature.', variant: 'destructive' });
      return;
    }
    try {
      const [pdfUrl, sigUrl, stampUrl] = await Promise.all([
        getCachedSignedUrl(doc.signed_file_url || doc.file_url || ''),
        resolveSignatureUrl(profAny.signature_url),
        resolveSignatureUrl(profAny.stamp_url),
      ]);
      setPlacementDoc({ id: docId, pdfUrl, sigUrl, stampUrl });
    } catch (e) {
      toast({ title: 'Cannot open document', description: e instanceof Error ? e.message : 'Could not load PDF', variant: 'destructive' });
    }
  };

  const performArchiveWithPlacement = (placement: ApprovalPlacement | null) => {
    if (!placementDoc) return;
    updateStatus.mutate({ docId: placementDoc.id, status: 'ARCHIVED', placement }, {
      onSuccess: () => {
        setPlacementDoc(null);
        toast({ title: 'Archived by IQAO', description: 'Final approved copy stored and mirrored to Google Drive.' });
      },
      onError: (e) => toast({ title: 'Error', description: e.message, variant: 'destructive' }),
    });
  };

  const isLoading = loadingPending || loadingArchived;

  const toggleOne = (id: string, checked: boolean) => {
    setSelected(prev => {
      const next = new Set(prev);
      checked ? next.add(id) : next.delete(id);
      return next;
    });
  };
  const allSelected = pending.length > 0 && selected.size === pending.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(pending.map(d => d.id)));

  const handleBulk = async (status: 'ARCHIVED' | 'REJECTED', reason?: string) => {
    const ids = Array.from(selected);
    const res = await bulkUpdate.mutateAsync({ docIds: ids, status, rejectionReason: reason });
    setSelected(new Set());
    toast({
      title: 'Bulk archive complete',
      description: `${res.succeeded} succeeded, ${res.failed} failed${res.firstErrorMessage ? ` — ${res.firstErrorMessage}` : ''}`,
      variant: res.failed > 0 ? 'destructive' : 'default',
    });
    // Resilient archival: even on partial failure, still hand over the nested
    // Department/Trainer ZIP for whatever did archive successfully.
    if (status === 'ARCHIVED' && res.succeeded > 0) {
      await handleDownloadArchivedZip();
    }
  };


  // Bulk-retry failed Google Drive mirrors for the currently filtered department.
  // Concurrency is capped at 3 to avoid hammering the connector gateway.
  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDocs || []) if (d.department) set.add(d.department);
    return Array.from(set).sort();
  }, [allDocs]);

  const handleBulkDriveRetry = async () => {
    if (!deptFilter) {
      toast({ title: 'Pick a department first', description: 'Choose the department whose failed syncs to retry.', variant: 'destructive' });
      return;
    }
    setBulkRetrying(true);
    try {
      const { data: failed, error } = await supabase
        .from('documents')
        .select('id')
        .eq('department', deptFilter)
        .eq('gdrive_sync_status' as never, 'failed' as never);
      if (error) throw error;
      const ids = (failed || []).map((r: { id: string }) => r.id);
      if (ids.length === 0) {
        toast({ title: 'Nothing to retry', description: `No failed Drive syncs in ${deptFilter}.` });
        setBulkRetrying(false);
        return;
      }
      let ok = 0, bad = 0;
      const pool = 3;
      const queue = [...ids];
      const workers = Array.from({ length: pool }, async () => {
        while (queue.length) {
          const id = queue.shift()!;
          try {
            const { data, error: e } = await supabase.functions.invoke('gdrive-upload', { body: { documentId: id } });
            const errMsg = e?.message || (data as { error?: string })?.error;
            if (errMsg) bad++; else ok++;
          } catch { bad++; }
        }
      });
      await Promise.all(workers);
      toast({
        title: 'Drive retry complete',
        description: `${ok} succeeded, ${bad} failed (department: ${deptFilter}).`,
        variant: bad > 0 ? 'destructive' : 'default',
      });
    } catch (e) {
      toast({ title: 'Bulk retry failed', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setBulkRetrying(false);
    }
  };

  // Download an archived-set ZIP nested per Department/Trainer, matching verification pack layout.
  const handleDownloadArchivedZip = async () => {
    setDownloadingZip(true);
    try {
      // Derive year+session from currently visible archived docs (fall back to newest)
      const source = archived.length ? archived : allArchived;
      if (!source.length) {
        toast({ title: 'Nothing to download', description: 'No archived documents match the current filter.', variant: 'destructive' });
        return;
      }
      const sample = source[0];
      const year = sample.session_year || new Date().getFullYear();
      const session = (sample.session_term as string) || 'JAN_APR';
      const { data, error } = await supabase.functions.invoke('export-session-zip', {
        body: {
          year,
          session,
          nested: true,
          department: deptFilter || undefined,
        },
      });
      if (error) throw error;
      const zipUrl = (data as { zipUrl?: string })?.zipUrl;
      if (!zipUrl) throw new Error('Export did not return a download URL');
      const a = document.createElement('a');
      a.href = zipUrl; a.download = `archived_${year}_${session}${deptFilter ? '_' + deptFilter : ''}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      toast({ title: 'Download started', description: 'ZIP is organised per Department / Trainer.' });
    } catch (e) {
      toast({ title: 'Download failed', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setDownloadingZip(false);
    }
  };

  const renderPendingDoc = (doc: (typeof pending)[number]) => (
    <DocumentCard
      key={doc.id}
      doc={doc}
      showTrainer
      selectable
      selected={selected.has(doc.id)}
      onSelectChange={(c) => toggleOne(doc.id, c)}
      showAiReview
      onReturnRequest={() => setReturnDocId(doc.id)}
      actions={
        <ActionGuardButton action="approve" doc={doc} size="sm" onClick={() => handleArchive(doc.id)} disabled={updateStatus.isPending} className="w-full touch-target gap-1">
          <Archive className="w-4 h-4" /> Archive
        </ActionGuardButton>
      }
    />
  );

  if (isLoading) {

    return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }

  return (
    <div>
      <PageHeader title="IQAO Archive" subtitle={`Final document repository${termFilter !== 'ALL' ? ` • ${termFilter.startsWith('M') ? 'Module ' + termFilter.slice(1) : 'Term ' + termFilter.slice(1)}` : ''}`} />
      <div className="mb-2 flex flex-wrap items-center gap-2 sm:justify-end">
        <Link to="/iqa/verifier-packs" className="basis-full sm:basis-auto text-xs underline text-primary flex items-center gap-1">
          <ExternalLink className="w-3 h-3" /> Verifier packs
        </Link>
        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="h-8 flex-1 min-w-0 sm:flex-none rounded border bg-background px-2 text-xs"
          aria-label="Department for bulk Drive retry"
        >
          <option value="">Dept for Drive retry…</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <ActionGuardButton
          action="approve"
          size="sm"
          variant="outline"
          onClick={handleBulkDriveRetry}
          disabled={bulkRetrying || !deptFilter}
          className="gap-1 h-8"
        >
          {bulkRetrying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
          Retry failed Drive syncs
        </ActionGuardButton>
        <ActionGuardButton
          action="export"
          size="sm"
          variant="outline"
          onClick={handleDownloadArchivedZip}
          disabled={downloadingZip}
          className="gap-1 h-8"
          title="Download archived ZIP, nested per Department / Trainer"
        >
          {downloadingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          Download archived ZIP
        </ActionGuardButton>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:justify-end">
        <GroupByControl value={groupBy} onChange={setGroupBy} />
        <TermFilter value={termFilter} onChange={(v) => { setTermFilter(v); setTermInitialized(true); }} counts={counts} />
      </div>
      <Tabs defaultValue="pending">
        <TabsList className="w-full mb-4">
          <TabsTrigger value="pending" className="flex-1">To Archive ({pending.length})</TabsTrigger>
          <TabsTrigger value="archived" className="flex-1">Archived ({archived.length})</TabsTrigger>
          <TabsTrigger value="early" className="flex-1 gap-1"><ShieldAlert className="w-3 h-3" /> Early Access ({earlyPool.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="space-y-3">
          <BulkActionBar
            selectedCount={selected.size}
            totalCount={pending.length}
            isAllSelected={allSelected}
            onToggleAll={toggleAll}
            onClear={() => setSelected(new Set())}
            approveStatus="ARCHIVED"
            approveLabel="Archive all"
            showReject={false}
            onBulkAction={(s, r) => handleBulk(s as 'ARCHIVED' | 'REJECTED', r)}
            isPending={bulkUpdate.isPending}
          />
          {selected.size > 0 && (
            <div className="flex justify-end">
              <BulkSignButton
                docs={pending.filter((d) => selected.has(d.id))}
                status="ARCHIVED"
                stage="IQA"
                label="Sign & archive selected"
                onDone={async () => { setSelected(new Set()); await handleDownloadArchivedZip(); }}
              />
            </div>
          )}
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No documents pending archive</p>
          ) : groupBy === 'HIERARCHY' ? (
            <HierarchyView docs={pending} levels={hierarchyFor('IQA')} renderDoc={renderPendingDoc} />
          ) : (
            groupDocs(pending, groupBy).map((group) => (
              <GroupSection key={group.key} label={group.label} count={group.docs.length}>
                {group.docs.map((doc) => renderPendingDoc(doc))}
              </GroupSection>
            ))
          )}
        </TabsContent>
        <TabsContent value="archived" className="space-y-3">
          {archived.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No archived documents</p>
          ) : groupBy === 'HIERARCHY' ? (
            <HierarchyView
              docs={archived}
              levels={hierarchyFor('IQA')}
              renderDoc={(doc) => <DocumentCard key={doc.id} doc={doc} showTrainer />}
            />
          ) : (
            groupDocs(archived, groupBy).map((group) => (
              <GroupSection key={group.key} label={group.label} count={group.docs.length}>
                {group.docs.map((doc) => <DocumentCard key={doc.id} doc={doc} showTrainer />)}
              </GroupSection>
            ))
          )}

        </TabsContent>
        <TabsContent value="early" className="space-y-3">
          <div className="rounded-md border border-amber-300/50 bg-amber-50 dark:bg-amber-950/20 p-3 text-xs text-amber-900 dark:text-amber-200">
            <p className="font-semibold mb-1 flex items-center gap-1"><ShieldAlert className="w-3.5 h-3.5" /> Early access — IQAO oversight</p>
            <p>Download once-per-term submissions (Schemes of Work, Course Outlines, etc.) before HOD verification or DP approval. Every download requires a written reason and is recorded in the immutable audit trail per Kenya DPA 2019 (s.30(1)(b)&(e)).</p>
          </div>
          {earlyPool.length > 0 ? (
            earlyPool.map(doc => (
              <DocumentCard
                key={doc.id}
                doc={doc}
                showTrainer
                actions={
                  <div className="flex items-center gap-2 w-full">
                    <StatusBadge status={doc.status} />
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-auto touch-target gap-1"
                      onClick={() => {
                        setEarlyReason('');
                        setEarlyDoc({
                          id: doc.id,
                          fileUrl: doc.signed_file_url || doc.file_url || '',
                          fileName: doc.file_name || 'document.pdf',
                          status: doc.status,
                          documentType: doc.document_type,
                        });
                      }}
                    >
                      <Download className="w-4 h-4" /> Download with reason
                    </Button>
                  </div>
                }
              />
            ))
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">No once-per-term documents available for early access</p>
          )}
        </TabsContent>
      </Tabs>
      <Dialog open={!!earlyDoc} onOpenChange={(o) => { if (!o) { setEarlyDoc(null); setEarlyReason(''); setDpaAck(false); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldAlert className="w-4 h-4 text-amber-600" /> Early download — provide reason</DialogTitle>
            <DialogDescription>
              This document is at status <strong>{earlyDoc?.status}</strong>. Your reason will be logged with your identity, the timestamp, and a Kenya DPA 2019 lawful-basis reference in the immutable audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-md border border-amber-300/50 bg-amber-50 dark:bg-amber-950/20 p-3 text-xs space-y-1">
              <p className="font-semibold">Kenya Data Protection Act 2019 — Acknowledgement</p>
              <p>By proceeding I confirm I am downloading this record under s.30(1)(b)&(e) for IQAO oversight, will use it only for that purpose (s.25 — purpose limitation), keep it confidential (s.41), and not retain it beyond what is necessary (s.39).</p>
            </div>
            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <Checkbox checked={dpaAck} onCheckedChange={(c) => setDpaAck(!!c)} />
              <span>I acknowledge my obligations under the Kenya Data Protection Act 2019.</span>
            </label>
            <Label htmlFor="early-reason">Reason for early access *</Label>
            <Textarea
              id="early-reason"
              value={earlyReason}
              onChange={(e) => setEarlyReason(e.target.value)}
              placeholder="e.g. Pre-audit spot-check of scheme of work for Term 2 quality review."
              rows={4}
              minLength={10}
            />
            <p className="text-xs text-muted-foreground">{earlyReason.trim().length}/10 minimum characters</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setEarlyDoc(null); setEarlyReason(''); setDpaAck(false); }} disabled={earlyBusy}>Cancel</Button>
            <Button onClick={confirmEarlyDownload} disabled={earlyBusy || earlyReason.trim().length < 10 || !dpaAck} className="gap-1">
              {earlyBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Confirm & Download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {placementDoc && (
        <PlacementModal
          open={!!placementDoc}
          onOpenChange={(o) => { if (!o) setPlacementDoc(null); }}
          pdfUrl={placementDoc.pdfUrl}
          signatureUrl={placementDoc.sigUrl}
          stampUrl={placementDoc.stampUrl}
          stage="IQA"
          busy={updateStatus.isPending}
          onConfirm={performArchiveWithPlacement}
        />
      )}
      {returnDocId && (
        <ReturnStageDialog open={!!returnDocId} onOpenChange={(o) => { if (!o) setReturnDocId(null); }} docId={returnDocId} fromStage="IQA" />
      )}

    </div>
  );
}
