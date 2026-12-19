// Printing from the browser: the client's own printer, nothing saved on the
// server. A PDF opens in the browser's print window; a paper's copies are put
// into one PDF so a single Print gives them all.

import { PDFDocument } from 'pdf-lib';

/** Opens the browser's print window for a PDF. Falls back to a new tab. */
export function printPdf(bytes: Blob | Uint8Array | ArrayBuffer): Promise<void> {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;';
    const done = () => { setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000); resolve(); };
    frame.onload = () => {
      // The browser's PDF viewer needs a moment before it can print.
      setTimeout(() => {
        try { frame.contentWindow?.focus(); frame.contentWindow?.print(); }
        catch { window.open(url, '_blank', 'noopener'); }
        done();
      }, 400);
    };
    frame.src = url;
    document.body.appendChild(frame);
  });
}

/**
 * One PDF holding `copies` copies of a paper, each starting on a new sheet:
 * for two-sided printing a copy with an odd number of pages gets a blank page
 * at its end, so the next copy does not print on its back.
 */
export async function withCopies(source: ArrayBuffer, copies: number, twoSided: boolean): Promise<Uint8Array> {
  const src = await PDFDocument.load(source, { ignoreEncryption: true });
  const n = src.getPageCount();
  if (copies <= 1 && !(twoSided && n % 2)) return new Uint8Array(source);
  const out = await PDFDocument.create();
  const last = src.getPage(n - 1).getSize();
  for (let c = 0; c < Math.max(1, copies); c++) {
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    if (twoSided && n % 2) out.addPage([last.width, last.height]);
  }
  return out.save();
}

const TWO_SIDED = 'adams.print.two-sided';
export const getTwoSided = () => localStorage.getItem(TWO_SIDED) === '1';
export const setTwoSided = (on: boolean) => localStorage.setItem(TWO_SIDED, on ? '1' : '0');

export type LabelsPerPage = 1 | 2 | 4;
const PER_PAGE = 'adams.print.labels-per-page';
export const getLabelsPerPage = (): LabelsPerPage => {
  const n = Number(localStorage.getItem(PER_PAGE));
  return n === 2 || n === 4 ? n : 1;
};
export const setLabelsPerPage = (n: LabelsPerPage) => localStorage.setItem(PER_PAGE, String(n));
