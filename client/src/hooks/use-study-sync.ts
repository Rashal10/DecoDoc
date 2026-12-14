import { useEffect } from "react";
import { setReviewAccountSync, syncReviewCardsWithAccount } from "../lib/review-store";
import { mergeNotesOnLogin, setNotesAccountSync } from "../lib/storage";
import { mergeTagsOnLogin, setTagsAccountSync } from "../lib/tags-store";

/** Merges the review deck, study notes and tags with the account on sign-in; stops syncing on sign-out. */
export function useStudySync(isSignedIn: boolean) {
  useEffect(() => {
    if (!isSignedIn) {
      setReviewAccountSync(false);
      setNotesAccountSync(false);
      setTagsAccountSync(false);
      return;
    }
    void syncReviewCardsWithAccount().catch(() => {
      // The local deck keeps working; the next sign-in retries the merge.
    });
    void mergeNotesOnLogin().catch(() => undefined);
    void mergeTagsOnLogin().catch(() => undefined);
  }, [isSignedIn]);
}
