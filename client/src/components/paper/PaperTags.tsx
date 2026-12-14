import { useId, useState } from "react";
import { Plus, Tag, X } from "lucide-react";
import { MAX_TAG_CHARS, MAX_TAGS_PER_PAPER, setPaperTags, tagVocabulary, useTags } from "../../lib/tags-store";

/** The paper's collections: chips to remove, and a field that suggests tags already in use. */
export function PaperTags({ paperId }: { paperId: string }) {
  const { tags: all, ready } = useTags();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const listId = useId();
  const tags = all[paperId] ?? [];
  const suggestions = tagVocabulary(all)
    .map((entry) => entry.tag)
    .filter((tag) => !tags.some((own) => own.toLowerCase() === tag.toLowerCase()));

  const save = async (next: string[]) => {
    setError("");
    try {
      await setPaperTags(paperId, next);
    } catch {
      setError("Saved in this browser. It will reach your account next time you sign in.");
    }
  };

  const add = () => {
    const value = draft.trim();
    if (!value) return;
    setDraft("");
    void save([...tags, ...value.split(",")]);
  };

  if (!ready) return null;
  const full = tags.length >= MAX_TAGS_PER_PAPER;

  return (
    <div className="paper-tags">
      <span className="paper-tags-label">
        <Tag className="h-3.5 w-3.5" aria-hidden />
        Collections
      </span>
      <ul className="paper-tags-list" aria-label="Collections this paper is in">
        {tags.map((tag) => (
          <li key={tag} className="tag-chip">
            <span>{tag}</span>
            <button
              type="button"
              className="tag-chip-remove"
              aria-label={`Remove from ${tag}`}
              onClick={() => void save(tags.filter((t) => t !== tag))}
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {!full && (
        <form
          className="paper-tags-form"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <input
            className="paper-tags-input"
            value={draft}
            maxLength={MAX_TAG_CHARS * 3}
            list={listId}
            placeholder={tags.length ? "Add another" : "Add to a collection, e.g. thesis"}
            aria-label="Add this paper to a collection"
            onChange={(event) => {
              const value = event.target.value;
              // A comma finishes a tag, as in most tag fields.
              if (value.endsWith(",")) {
                setDraft("");
                void save([...tags, ...value.split(",")]);
              } else setDraft(value);
            }}
          />
          <datalist id={listId}>
            {suggestions.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
          <button type="submit" className="paper-tags-add" aria-label="Add collection" disabled={!draft.trim()}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
          </button>
        </form>
      )}
      {error && <p className="paper-tags-note" role="status">{error}</p>}
    </div>
  );
}
