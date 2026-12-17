// "Your approved copies from earlier sessions" for the unit being uploaded,
// so trainers can use their last approved version as a benchmark.
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { DocPreviewLink } from '@/components/common/DocPreviewLink';
import { sessionLabel, type SessionTerm } from '@/lib/sessions';

const APPROVED = ['DP_APPROVED', 'ARCHIVED', 'EXPORTED'];

interface Props { unitCode: string; sessionYear: number; sessionTerm: SessionTerm }

export function PastApprovedCopies({ unitCode, sessionYear, sessionTerm }: Props) {
  const { user } = useAuth();
  const { data } = useQuery({
    enabled: !!user && !!unitCode,
    queryKey: ['past-approved', user?.id, unitCode, sessionYear, sessionTerm],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase
        .from('documents')
        .select('id, document_type, session_year, session_term, week_number, signed_file_url, file_url, updated_at')
        .eq('trainer_id', user!.id)
        .ilike('unit_code', unitCode)
        .in('status', APPROVED as never)
        .order('session_year', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(60);
      // Earlier sessions only; the latest approved copy of each document type.
      const seen = new Set<string>();
      return (data || [])
        .filter((d) => !(d.session_year === sessionYear && d.session_term === sessionTerm))
        .filter((d) => {
          if (seen.has(d.document_type)) return false;
          seen.add(d.document_type);
          return true;
        });
    },
  });

  if (!data?.length) return null;
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2 space-y-1.5">
      <p className="text-sm font-medium flex items-center gap-1.5">
        <History className="w-4 h-4 text-primary" /> Your approved copies from earlier sessions
      </p>
      <ul className="space-y-1">
        {data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0">
              {d.document_type}
              <span className="text-muted-foreground">
                {d.session_year && d.session_term ? ` · ${sessionLabel(d.session_year, d.session_term as SessionTerm)}` : ''}
                {d.week_number ? ` · Week ${d.week_number}` : ''}
              </span>
            </span>
            <DocPreviewLink fileRef={d.signed_file_url || d.file_url} label="View" version={d.updated_at} />
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        Use them as a guide for this session. All your approved documents are under <Link to="/approved" className="underline">Approved</Link>.
      </p>
    </div>
  );
}
