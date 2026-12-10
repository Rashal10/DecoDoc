import { useEffect } from "react";
import { setReviewAccountSync, syncReviewCardsWithAccount } from "../lib/review-store";
import { mergeNotesOnLogin, setNotesAccountSync } from "../lib/storage";

/** Merges the review deck and study notes with the account on sign-in; stops syncing on sign-out. */
export function useStudySync(isSignedIn: boolean) {
  useEffect(() => {
    if (!isSignedIn) {
      setReviewAccountSync(false);
      setNotesAccountSync(false);
      return;
    }
    void syncReviewCardsWithAccount().catch(() => {
      // The local deck keeps working; the next sign-in retries the merge.
    });
    void mergeNotesOnLogin().catch(() => undefined);
  }, [isSignedIn]);
}
