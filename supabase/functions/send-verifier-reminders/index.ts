// Cron-invoked. Finds verifier assignments where the verifier opened the pack
// more than 24h ago but has not submitted any review, and has not been
// reminded. Sends one reminder email from the portal's own mailbox (SMTP).

import { corsHeaders } from "npm:@supabase/supabase-js@2.95.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { esc, layout, sendMail } from "../_shared/mail.ts";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  // Scheduled job: when CRON_SECRET is set, only callers that send it in the
  // x-cron-secret header may trigger a run (the function is public otherwise).
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (cronSecret && req.headers.get("x-cron-secret") !== cronSecret) {
    return json({ error: "Forbidden" }, 403);
  }
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const { data: candidates, error } = await admin
      .from("verification_pack_assignees")
      .select("id, pack_id, verifier_id, first_opened_at, verifiers(full_name, email), verification_packs(token, department, session_year, session_term, revoked_at, expires_at)")
      .not("first_opened_at", "is", null)
      .lt("first_opened_at", cutoff)
      .is("reminder_sent_at", null);
    if (error) return json({ error: error.message }, 500);

    const now = new Date();
    let sent = 0;
    const results: { id: string; status: string; detail?: string }[] = [];

    for (const c of candidates || []) {
      // deno-lint-ignore no-explicit-any
      const pack: any = (c as any).verification_packs;
      // deno-lint-ignore no-explicit-any
      const verifier: any = (c as any).verifiers;
      if (!pack || !verifier?.email) { results.push({ id: c.id, status: "skipped_no_meta" }); continue; }
      if (pack.revoked_at || new Date(pack.expires_at) < now) { results.push({ id: c.id, status: "skipped_inactive" }); continue; }

      const { count: reviewCount } = await admin
        .from("verifier_reviews")
        .select("id", { count: "exact", head: true })
        .eq("pack_id", c.pack_id).eq("verifier_id", c.verifier_id);
      if ((reviewCount ?? 0) > 0) {
        await admin.from("verification_pack_assignees")
          .update({ reminder_sent_at: now.toISOString() }).eq("id", c.id);
        results.push({ id: c.id, status: "already_reviewed" });
        continue;
      }

      const link = `${Deno.env.get("PUBLIC_SITE_URL") || ""}/verify/pack?token=${encodeURIComponent(pack.token)}&v=${c.verifier_id}`;

      const session = `${pack.session_year} · ${pack.session_term}`;
      const r = await sendMail({
        to: verifier.email,
        subject: `Reminder: documents waiting for your review (${pack.department})`,
        html: layout("Documents waiting for your review", `
<p style="margin:0 0 12px">Dear ${esc(verifier.full_name || "colleague")},</p>
<p style="margin:0 0 12px">You opened the verification pack for <b>${esc(pack.department)}</b> (${esc(session)}) but have not yet submitted your review.</p>
<p style="margin:16px 0"><a href="${esc(link)}" style="background:#0f4c81;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;display:inline-block">Open the pack</a></p>
<p style="margin:0;font-size:12px;color:#64748b">This is the only reminder you will get for this pack.</p>`),
        text: `Dear ${verifier.full_name || "colleague"},\n\nYou opened the verification pack for ${pack.department} (${session}) but have not yet submitted your review.\n\nOpen the pack: ${link}\n\nThis is the only reminder you will get for this pack.`,
      });
      const emailStatus = r.ok ? "sent" : r.skipped ? `skipped:${r.skipped}` : `email_error:${r.error}`;

      await admin.from("verification_pack_assignees")
        .update({ reminder_sent_at: now.toISOString() }).eq("id", c.id);
      await admin.from("audit_logs").insert({
        action: "VERIFIER_REMINDER_SENT",
        performed_by: null,
        details: { pack_id: c.pack_id, verifier_id: c.verifier_id, email_status: emailStatus },
      });

      sent += 1;
      results.push({ id: c.id, status: emailStatus });
    }

    return json({ ok: true, checked: candidates?.length || 0, reminded: sent, results });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
