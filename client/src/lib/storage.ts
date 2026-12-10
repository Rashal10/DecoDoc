import { get, set } from "idb-keyval";
import type { AnalyzeResponse, Paper } from "@decodoc/shared";
import { toAnalysisExport } from "@decodoc/shared";
import { api } from "./api";

const RECENTS = "decodoc:recents";
const SAVED = "decodoc:saved";
const NOTES = "decodoc:notes";
const MAX_RECENTS = 50;

export async function saveRecent(response: AnalyzeResponse) {
  const recents = await get<AnalyzeResponse[]>(RECENTS).then((v) => v ?? []);
  const exportable = toAnalysisExport(response);
  await set(RECENTS, [exportable, ...recents.filter((item) => item.paper.id !== response.paper.id)].slice(0, MAX_RECENTS));
}

export async function getRecents() {
  const recents = (await get<AnalyzeResponse[]>(RECENTS)) ?? [];
  return recents.map((item) => toAnalysisExport(item));
}

export async function toggleSaved(paper: Paper, options?: { syncServer?: boolean }) {
  if (options?.syncServer) {
    const { bookmarks } = await api.toggleBookmark(paper.id);
    await set(SAVED, bookmarks);
    localStorage.setItem("decodoc:lastSaved", new Date().toISOString());
    return bookmarks;
  }

  const saved = await get<Paper[]>(SAVED).then((v) => v ?? []);
  const exists = saved.some((item) => item.id === paper.id);
  const next = exists ? saved.filter((item) => item.id !== paper.id) : [paper, ...saved];
  await set(SAVED, next);
  localStorage.setItem("decodoc:lastSaved", new Date().toISOString());
  return next;
}

export async function getSaved() {
  return (await get<Paper[]>(SAVED)) ?? [];
}

export async function setSaved(papers: Paper[]) {
  await set(SAVED, papers);
}

export async function mergeBookmarksOnLogin(): Promise<Paper[]> {
  const local = await getSaved();
  const { bookmarks } = await api.syncBookmarks(local.map((p) => p.id));
  await set(SAVED, bookmarks);
  return bookmarks;
}

export async function loadServerBookmarks(): Promise<Paper[]> {
  const { bookmarks } = await api.getBookmarks();
  await set(SAVED, bookmarks);
  return bookmarks;
}

// Notes live in IndexedDB; while signed in they are also saved to the account.
let notesAccountSync = false;
export const NOTES_UPDATED_EVENT = "decodoc:notes-updated";

export function setNotesAccountSync(enabled: boolean) {
  notesAccountSync = enabled;
}

async function writeLocalNotes(notes: Record<string, string>) {
  await set(NOTES, notes);
  window.dispatchEvent(new Event(NOTES_UPDATED_EVENT));
}

/** Saves a note locally (an empty note removes it) and, when signed in, to the account. */
export async function saveNote(paperId: string, note: string) {
  const notes = await getNotes();
  if (note.trim()) notes[paperId] = note;
  else delete notes[paperId];
  await set(NOTES, notes);
  if (notesAccountSync) await api.saveNote(paperId, note);
}

export async function getNotes() {
  return (await get<Record<string, string>>(NOTES)) ?? {};
}

export async function getNote(paperId: string): Promise<string> {
  return (await getNotes())[paperId] ?? "";
}

/**
 * On sign-in: the account's notes win for papers that have one there; notes that exist only in
 * this browser are uploaded. Papers the account cannot open are kept locally.
 */
export async function mergeNotesOnLogin(): Promise<Record<string, string>> {
  const [{ notes: remote }, local] = await Promise.all([api.notes(), getNotes()]);
  const localOnly = Object.entries(local).filter(([paperId, note]) => note.trim() && !(paperId in remote));
  await Promise.all(localOnly.map(([paperId, note]) => api.saveNote(paperId, note).catch(() => undefined)));
  const merged = { ...local, ...remote };
  await writeLocalNotes(merged);
  notesAccountSync = true;
  return merged;
}
