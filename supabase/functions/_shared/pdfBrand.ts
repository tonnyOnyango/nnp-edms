// The branded heading of server-made PDFs: the institution's logo, its name,
// the document's title and a line under it. Used by the print list, the
// department timetables and the audit trail (labels and the validation report
// draw their own, in the same style).

import { rgb, type PDFDocument, type PDFFont, type PDFImage, type PDFPage } from "npm:pdf-lib@1.17.1";
import { institutionLogoJpeg } from "./brandLogo.ts";

export const BRAND_INK = rgb(0.12, 0.16, 0.2);
export const BRAND_HEAD = rgb(0.06, 0.3, 0.5);
export const BRAND_MUTED = rgb(0.4, 0.45, 0.5);

export async function embedLogo(pdf: PDFDocument): Promise<PDFImage | null> {
  try { return await pdf.embedJpg(institutionLogoJpeg()); } catch { return null; }
}

/** The standard fonts only know Windows-1252: replace anything else. */
const clean = (s: unknown) => String(s ?? "")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/×/g, "x")
  .replace(/[\r\t\n]/g, " ").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

/**
 * Draws the heading across [x0, x1] from `top` down; returns the y below it.
 * Logo on the left, then the institution's name, the title and a subtitle.
 */
export function drawBrandHeader(page: PDFPage, o: {
  logo: PDFImage | null; reg: PDFFont; bold: PDFFont; x0: number; x1: number; top: number;
  institution: string; title: string; subtitle?: string; size?: number;
}): number {
  const k = o.size ?? 1;
  const lh = 46 * k;
  let x = o.x0;
  if (o.logo) {
    const lw = (o.logo.width / o.logo.height) * lh;
    page.drawImage(o.logo, { x: o.x0, y: o.top - lh, width: lw, height: lh });
    x = o.x0 + lw + 12 * k;
  }
  let y = o.top - 13 * k;
  page.drawText(clean(o.institution.toUpperCase()), { x, y, size: 13 * k, font: o.bold, color: BRAND_INK });
  y -= 16 * k;
  page.drawText(clean(o.title), { x, y, size: 11.5 * k, font: o.bold, color: BRAND_HEAD });
  if (o.subtitle) {
    y -= 13 * k;
    page.drawText(clean(o.subtitle), { x, y, size: 8.5 * k, font: o.reg, color: BRAND_MUTED });
  }
  const bottom = Math.min(y - 8 * k, o.top - lh - 6 * k);
  page.drawLine({ start: { x: o.x0, y: bottom }, end: { x: o.x1, y: bottom }, thickness: 1, color: BRAND_HEAD });
  return bottom - 10 * k;
}
