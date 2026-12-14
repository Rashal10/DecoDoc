ALTER TABLE "analysis_jobs" ADD COLUMN IF NOT EXISTS "stage" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "paper_sources" (
  "paper_id" text PRIMARY KEY NOT NULL REFERENCES "papers"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "pages" jsonb NOT NULL,
  "pdf_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_paper_tags" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "paper_id" text NOT NULL REFERENCES "papers"("id") ON DELETE CASCADE,
  "tags" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_paper_tags_user_id_paper_id_pk" PRIMARY KEY ("user_id", "paper_id")
);
