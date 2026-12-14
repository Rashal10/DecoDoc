import { useEffect, useState } from "react";
import { get, set } from "idb-keyval";
import { api } from "./api";

/**
 * Collections: free-form tags per paper ("thesis", "reading group", "to cite"). They live in
 * IndexedDB so they work signed out; while signed in every change is also saved to the account.
 */
const TAGS = "decodoc:tags";
export const TAGS_UPDATED_EVENT = "decodoc:tags-updated";
export const MAX_TAGS_PER_PAPER = 12;
export const MAX_TAG_CHARS = 32;

export type TagMap = Record<string, string[]>;

let accountSync = false;

export function setTagsAccountSync(enabled: boolean) {
  accountSync = enabled;
}

/** Trims, collapses spaces, drops case-insensitive duplicates and caps the count and length (as the API does). */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_CHARS).trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out.slice(0, MAX_TAGS_PER_PAPER);
}

export async function getAllTags(): Promise<TagMap> {
  return (await get<TagMap>(TAGS)) ?? {};
}

async function writeLocal(tags: TagMap) {
  await set(TAGS, tags);
  window.dispatchEvent(new Event(TAGS_UPDATED_EVENT));
}

/** Replaces a paper's tags locally (an empty list removes the entry) and, when signed in, on the account. */
export async function setPaperTags(paperId: string, tags: string[]): Promise<string[]> {
  const clean = normalizeTags(tags);
  const all = await getAllTags();
  if (clean.length) all[paperId] = clean;
  else delete all[paperId];
  await writeLocal(all);
  if (accountSync) await api.putTags(paperId, clean);
  return clean;
}

/** Every tag in use, most used first, then alphabetical. Case-insensitive; keeps the first spelling seen. */
export function tagVocabulary(all: TagMap): Array<{ tag: string; count: number }> {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const tags of Object.values(all)) {
    for (const tag of tags) {
      const key = tag.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/**
 * On sign-in: the account's tags win for papers it has tags for; papers tagged only in this browser
 * are uploaded. Papers the account cannot open keep their tags locally.
 */
export async function mergeTagsOnLogin(): Promise<TagMap> {
  const [{ tags: remote }, local] = await Promise.all([api.getTags(), getAllTags()]);
  const localOnly = Object.entries(local).filter(([paperId, tags]) => tags.length && !(paperId in remote));
  await Promise.all(localOnly.map(([paperId, tags]) => api.putTags(paperId, tags).catch(() => undefined)));
  const merged = { ...local, ...remote };
  await writeLocal(merged);
  accountSync = true;
  return merged;
}

/** All tags, kept current across components and tabs of this page. */
export function useTags(): { tags: TagMap; ready: boolean } {
  const [state, setState] = useState<{ tags: TagMap; ready: boolean }>({ tags: {}, ready: false });
  useEffect(() => {
    let live = true;
    const load = () =>
      void getAllTags()
        .then((tags) => live && setState({ tags, ready: true }))
        .catch(() => live && setState((prev) => ({ ...prev, ready: true })));
    load();
    window.addEventListener(TAGS_UPDATED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(TAGS_UPDATED_EVENT, load);
    };
  }, []);
  return state;
}
