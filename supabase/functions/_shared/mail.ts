// Sends email through the institution's mailbox (SMTP settings in
// .env.functions: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_ADMIN_EMAIL
// as the From address, SMTP_SENDER_NAME). Demo accounts (@demo.edms.test)
// and other .test addresses are never mailed.

import nodemailer from "npm:nodemailer@6.9.16";
import { SYSTEM_SHORT } from "./systemName.ts";

export type Mail = { to: string; subject: string; html: string; text: string };
export type MailResult = { ok: boolean; skipped?: string; error?: string };

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export function mailConfigured(): boolean {
  return !!(Deno.env.get("SMTP_HOST") && Deno.env.get("SMTP_USER") && Deno.env.get("SMTP_PASS"));
}

/** Public address of the portal, for links in emails. */
export function portalUrl(): string {
  return (Deno.env.get("PUBLIC_SITE_URL") || Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
}

export async function sendMail(m: Mail): Promise<MailResult> {
  const to = (m.to || "").trim();
  if (!to) return { ok: false, skipped: "no address" };
  if (/\.test$/i.test(to)) return { ok: false, skipped: "demo address" };
  if (!mailConfigured()) return { ok: false, skipped: "email is not set up" };
  if (!transport) {
    const port = Number(Deno.env.get("SMTP_PORT") || 587);
    transport = nodemailer.createTransport({
      host: Deno.env.get("SMTP_HOST"),
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: { user: Deno.env.get("SMTP_USER"), pass: Deno.env.get("SMTP_PASS") },
    });
  }
  const fromAddr = Deno.env.get("SMTP_ADMIN_EMAIL") || Deno.env.get("SMTP_USER")!;
  const fromName = Deno.env.get("SMTP_SENDER_NAME") || SYSTEM_SHORT;
  try {
    await transport.sendMail({ from: `"${fromName}" <${fromAddr}>`, to, subject: m.subject, html: m.html, text: m.text });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
export { esc };

/** Plain, readable layout shared by every email. `body` is HTML. */
export function layout(title: string, body: string): string {
  const name = esc(Deno.env.get("SMTP_SENDER_NAME") || SYSTEM_SHORT);
  return `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<div style="max-width:600px;margin:0 auto;padding:20px">
<div style="background:#fff;border-radius:8px;padding:20px 24px;border:1px solid #e3e8ee">
<p style="margin:0 0 4px;font-size:12px;color:#64748b">${name}</p>
<h1 style="margin:0 0 16px;font-size:18px;color:#0f4c81">${esc(title)}</h1>
${body}
</div>
<p style="font-size:11px;color:#94a3b8;margin:12px 4px">This is an automatic message from the document management system. Please do not reply to it.</p>
</div></body></html>`;
}
