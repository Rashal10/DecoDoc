import { useEffect, useState } from "react";
import { get, set } from "idb-keyval";
import type { ImportedReference } from "./reference-import";

/**
 * Papers imported from a reference manager and not analyzed yet. Kept in this browser only: it is a
 * to-do list, and it can hold hundreds of entries the account never needs to know about.
 */
const KEY = "decodoc:reading-list";
const EVENT = "decodoc:reading-list-updated";
export const MAX_READING_LIST = 2000;

export async function getReadingList(): Promise<ImportedReference[]> {
  return (await get<ImportedReference[]>(KEY)) ?? [];
}

async function write(list: ImportedReference[]) {
  await set(KEY, list);
  window.dispatchEvent(new Event(EVENT));
}

/** Adds references not already listed (or already in the library); returns how many were new. */
export async function addToReadingList(refs: ImportedReference[], alreadyAnalyzed: Set<string>): Promise<number> {
  const list = await getReadingList();
  const known = new Set(list.map((ref) => ref.id));
  const fresh = refs.filter((ref) => !known.has(ref.id) && !alreadyAnalyzed.has(ref.id));
  await write([...fresh, ...list].slice(0, MAX_READING_LIST));
  return fresh.length;
}

export async function removeFromReadingList(ids: string[]) {
  const drop = new Set(ids);
  await write((await getReadingList()).filter((ref) => !drop.has(ref.id)));
}

export function useReadingList(): ImportedReference[] {
  const [list, setList] = useState<ImportedReference[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => void getReadingList().then((next) => live && setList(next)).catch(() => undefined);
    load();
    window.addEventListener(EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(EVENT, load);
    };
  }, []);
  return list;
}
