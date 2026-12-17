/**
 * Readable text for any thrown value. Database errors from the client are
 * plain objects with a `message`, not Error instances, so `instanceof Error`
 * alone hides reasons such as "Not available in the demo: …".
 */
export function errorMessage(e: unknown, fallback = 'Unknown error'): string {
  if (e instanceof Error && e.message) return e.message;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message || fallback;
  }
  return typeof e === 'string' && e ? e : fallback;
}

/**
 * Reason for a failed server-function call. On a non-2xx reply the client
 * reports only "Edge Function returned a non-2xx status code"; the function's
 * own `{ error }` text is in the response it carries.
 */
export async function functionErrorMessage(error: unknown, data?: unknown): Promise<string> {
  const fromData = (data as { error?: unknown } | null | undefined)?.error;
  if (typeof fromData === 'string' && fromData) return fromData;
  const ctx = (error as { context?: unknown } | null)?.context;
  if (ctx instanceof Response) {
    try {
      const body = await ctx.clone().json();
      if (typeof body?.error === 'string' && body.error) return body.error;
    } catch { /* not JSON */ }
  }
  return errorMessage(error, 'Request failed');
}
