// Shown at the top of each trainer's documents in the approver queues.
// It loads the trainer's workload allocation and personal timetable for the
// session whatever their status (so an approver can check them even when they
// are not in this queue), and lists the units the trainer registered with how
// many documents each has, so the form can be compared with what was submitted.

import { ReactNode, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ClipboardList, Info } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { SESSION_LEVEL_DOC_TYPES } from '@/lib/sessions';
import { StatusBadge } from '@/components/common/StatusBadge';
import { DocPreviewLink } from '@/components/common/DocPreviewLink';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type Status = 'SUBMITTED' | 'HOD_APPROVED' | 'IQA_REVIEWED' | 'DP_APPROVED' | 'ARCHIVED' | 'REJECTED' | 'EXPORTED';

interface SessionDocRow {
  id: string;
  document_type: string;
  unit_code: string | null;
  status: Status;
  file_url: string | null;
  signed_file_url: string | null;
  file_name: string | null;
  updated_at: string;
}

interface Props<T extends { id: string }> {
  trainerId: string;
  sessionYear: number | null;
  sessionTerm: string | null;
  /** Session documents that are in this queue: shown as full cards with their actions. */
  inQueue: T[];
  renderDoc: (doc: T) => ReactNode;
}

const isSessionType = (t: string | null | undefined) =>
  (SESSION_LEVEL_DOC_TYPES as readonly string[]).includes(t || '');

export function TrainerSessionPanel<T extends { id: string }>({ trainerId, sessionYear, sessionTerm, inQueue, renderDoc }: Props<T>) {
  const enabled = !!trainerId && !!sessionYear && !!sessionTerm;

  const { data, isLoading } = useQuery({
    queryKey: ['trainer-session-panel', trainerId, sessionYear, sessionTerm],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const [docs, units] = await Promise.all([
        supabase
          .from('documents')
          .select('id, document_type, unit_code, status, file_url, signed_file_url, file_name, updated_at')
          .eq('trainer_id', trainerId)
          .eq('session_year', sessionYear!)
          .eq('session_term', sessionTerm!)
          .order('updated_at', { ascending: false })
          .limit(1000),
        supabase
          .from('unit_session_config')
          .select('unit_code, unit_name')
          .eq('trainer_id', trainerId)
          .eq('session_year', sessionYear!)
          .eq('session_term', sessionTerm!),
      ]);
      if (docs.error) throw docs.error;
      if (units.error) throw units.error;
      return { docs: (docs.data || []) as SessionDocRow[], units: units.data || [] };
    },
  });

  const queueIds = useMemo(() => new Set(inQueue.map((d) => d.id)), [inQueue]);

  const { sessionDocs, registered, unregistered } = useMemo(() => {
    const all = data?.docs || [];
    // Latest copy of each session document type; rejected copies stay visible
    // only when nothing newer replaced them.
    const byType = new Map<string, SessionDocRow>();
    for (const d of all) if (isSessionType(d.document_type) && !byType.has(d.document_type)) byType.set(d.document_type, d);
    const counts = new Map<string, number>();
    for (const d of all) {
      if (!d.unit_code || d.status === 'REJECTED') continue;
      counts.set(d.unit_code, (counts.get(d.unit_code) || 0) + 1);
    }
    const reg = (data?.units || [])
      .map((u) => ({ code: u.unit_code, name: u.unit_name, docs: counts.get(u.unit_code) || 0 }))
      .sort((a, b) => a.code.localeCompare(b.code));
    const regCodes = new Set(reg.map((u) => u.code));
    const unreg = Array.from(counts.keys()).filter((c) => !regCodes.has(c)).sort();
    return { sessionDocs: Array.from(byType.values()), registered: reg, unregistered: unreg };
  }, [data]);

  const missingTypes = (SESSION_LEVEL_DOC_TYPES as readonly string[]).filter(
    (t) => !sessionDocs.some((d) => d.document_type === t),
  );
  const outsideQueue = sessionDocs.filter((d) => !queueIds.has(d.id));

  return (
    <div className="rounded-md border border-primary/30 bg-primary/5 p-2 space-y-2">
      <div className="flex items-center gap-2">
        <ClipboardList className="w-3.5 h-3.5 text-primary shrink-0" />
        <span className="text-xs font-semibold">Workload allocation and timetable</span>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <Info className="w-3.5 h-3.5" /><span className="hidden sm:inline">How to cross-check</span>
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-80 text-xs space-y-1.5" align="end">
            <p>Open the workload allocation and compare its units with the list below.</p>
            <p>The list shows every unit this trainer registered for the session and how many documents each has (rejected ones not counted).</p>
            <p>A unit on the form but not in the list was never registered, so its documents are missing. A unit marked <em>not registered</em> has documents but is not in the trainer's registered units.</p>
          </PopoverContent>
        </Popover>
      </div>

      {inQueue.map((d) => <div key={d.id}>{renderDoc(d)}</div>)}

      {outsideQueue.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-2 rounded border bg-background px-2 py-1.5">
          <span className="text-xs font-medium">{d.document_type}</span>
          <StatusBadge status={d.status} className="px-2 py-0.5" />
          <span className="ml-auto">
            <DocPreviewLink fileRef={d.signed_file_url || d.file_url} version={d.updated_at} title={d.document_type} fileName={d.file_name || undefined} />
          </span>
        </div>
      ))}

      {enabled && !isLoading && missingTypes.map((t) => (
        <p key={t} className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> No {t.toLowerCase()} uploaded for this session.
        </p>
      ))}

      {enabled && !isLoading && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-muted-foreground mr-1">Registered units:</span>
          {registered.length === 0 && unregistered.length === 0 && (
            <span className="text-xs text-muted-foreground">none yet</span>
          )}
          {registered.map((u) => (
            <span
              key={u.code}
              title={u.name || u.code}
              className={`rounded-full border px-2 py-0.5 text-xs ${u.docs ? 'bg-background' : 'border-amber-500/50 text-amber-700 dark:text-amber-400'}`}
            >
              {u.code} · {u.docs ? `${u.docs} doc${u.docs === 1 ? '' : 's'}` : 'no documents'}
            </span>
          ))}
          {unregistered.map((c) => (
            <span key={c} className="rounded-full border border-destructive/40 px-2 py-0.5 text-xs text-destructive">
              {c} · not registered
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
