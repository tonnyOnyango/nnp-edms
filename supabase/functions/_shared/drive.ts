// Google Drive access for Edge Functions, in one of two modes.
//
// 1. Lovable Cloud (default): requests go through the Lovable connector
//    gateway with LOVABLE_API_KEY + GOOGLE_DRIVE_API_KEY. Nothing changes for
//    the Lovable-hosted deployment.
// 2. Self-hosted: set GOOGLE_SERVICE_ACCOUNT_JSON (the whole JSON key of a
//    Google Cloud service account). Requests then go straight to
//    https://www.googleapis.com with an OAuth access token for that account.
//    Add the service account's email as "Content manager" on the EDMS Shared
//    Drive. Optional: GOOGLE_DRIVE_IMPERSONATE (a Workspace user email) when
//    using domain-wide delegation instead of a Shared Drive membership.
//
// The callers keep their existing variable names: `lovableKey` holds the
// Bearer token and `gdriveKey` the connector key. In service-account mode
// `lovableKey` is the Google access token and `gdriveKey` is a fixed marker
// (Google ignores the extra X-Connection-Api-Key header).

const LOVABLE_GATEWAY = "https://connector-gateway.lovable.dev/google_drive";
const GOOGLE_API = "https://www.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/drive";

const serviceAccountRaw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") ?? "";

export const DRIVE_MODE: "service_account" | "lovable" = serviceAccountRaw.trim()
  ? "service_account"
  : "lovable";

export const DRIVE_BASE = DRIVE_MODE === "service_account" ? GOOGLE_API : LOVABLE_GATEWAY;

/** The institution's EDMS root folder (a Shared Drive ID or a folder ID). */
export const DRIVE_ROOT_FOLDER_ID = Deno.env.get("DRIVE_ROOT_FOLDER_ID") || "0AOij6d_FfJPzUk9PVA";

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

/** Last service-account sign-in error, for health checks. */
export let driveCredentialError: string | null = null;

let cachedToken: { token: string; expiresAt: number } | null = null;

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function serviceAccountToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.expiresAt - 60 > now) return cachedToken.token;

  const sa = JSON.parse(serviceAccountRaw) as ServiceAccount;
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const claims: Record<string, unknown> = {
    iss: sa.client_email,
    scope: SCOPE,
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  };
  const subject = Deno.env.get("GOOGLE_DRIVE_IMPERSONATE");
  if (subject) claims.sub = subject;

  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  const key = await importPrivateKey(sa.private_key);
  const sig = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)),
  );
  const assertion = `${unsigned}.${b64url(sig)}`;

  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google service account token request failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  const body = await res.json() as { access_token: string; expires_in: number };
  cachedToken = { token: body.access_token, expiresAt: now + (body.expires_in || 3600) };
  return body.access_token;
}

/**
 * Returns the two values the Drive functions put in their request headers:
 * `Authorization: Bearer ${lovableKey}` and `X-Connection-Api-Key: ${gdriveKey}`.
 * Empty strings mean Drive is not configured.
 */
export async function driveCredentials(): Promise<{ lovableKey: string; gdriveKey: string }> {
  if (DRIVE_MODE === "service_account") {
    try {
      driveCredentialError = null;
      return { lovableKey: await serviceAccountToken(), gdriveKey: "service-account" };
    } catch (e) {
      driveCredentialError = e instanceof Error ? e.message : String(e);
      console.error("[drive] service account sign-in failed:", driveCredentialError);
      return { lovableKey: "", gdriveKey: "" };
    }
  }
  return {
    lovableKey: Deno.env.get("LOVABLE_API_KEY") ?? "",
    gdriveKey: Deno.env.get("GOOGLE_DRIVE_API_KEY") ?? "",
  };
}
