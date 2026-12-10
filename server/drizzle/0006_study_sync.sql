CREATE TABLE IF NOT EXISTS "user_review_cards" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "card_id" text NOT NULL,
  "paper_id" text NOT NULL,
  "card" jsonb NOT NULL,
  "reps" integer DEFAULT 0 NOT NULL,
  "last_reviewed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_review_cards_user_id_card_id_pk" PRIMARY KEY ("user_id", "card_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_review_cards_user_paper_idx" ON "user_review_cards" ("user_id", "paper_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_notes" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "paper_id" text NOT NULL REFERENCES "papers"("id") ON DELETE CASCADE,
  "note" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_notes_user_id_paper_id_pk" PRIMARY KEY ("user_id", "paper_id")
);
