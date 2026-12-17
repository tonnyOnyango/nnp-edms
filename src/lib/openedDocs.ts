// Remembers which documents the signed-in person has opened in this browser
// session, so a quick approval can require at least a look at the PDF.
import { useSyncExternalStore } from 'react';

const KEY = 'edms-opened-docs';
const listeners = new Set<() => void>();

function read(): Set<string> {
  try { return new Set(JSON.parse(sessionStorage.getItem(KEY) || '[]') as string[]); } catch { return new Set(); }
}
let opened = read();

export function markDocOpened(id: string | null | undefined) {
  if (!id || opened.has(id)) return;
  opened = new Set(opened).add(id);
  try { sessionStorage.setItem(KEY, JSON.stringify(Array.from(opened).slice(-2000))); } catch { /* storage full: keep in memory */ }
  listeners.forEach((l) => l());
}

export function useDocOpened(id: string | null | undefined): boolean {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => !!id && opened.has(id),
  );
}
