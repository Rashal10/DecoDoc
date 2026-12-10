-- Approximate nearest-neighbour index for public paper search.
-- vector(3072) is above pgvector's 2,000-dimension HNSW limit, so index a halfvec(3072) expression
-- (pgvector >= 0.7, shipped in pgvector/pgvector:pg16). Existing 3072-dim rows work without re-embedding.
-- If halfvec is unavailable the index is skipped and search falls back to an exact vector scan.
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS "papers_embedding_halfvec_hnsw_idx"
    ON "papers" USING hnsw (("embedding_vec"::halfvec(3072)) halfvec_cosine_ops);
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Skipping halfvec HNSW index: %', SQLERRM;
END $$;
--> statement-breakpoint
-- Make sure every public JSONB embedding has a vector copy before the JSONB copy is dropped.
UPDATE "papers"
SET "embedding_vec" = "embedding"::text::vector
WHERE "visibility" = 'public'
  AND "embedding" IS NOT NULL
  AND jsonb_typeof("embedding") = 'array'
  AND jsonb_array_length("embedding") = 3072
  AND "embedding_vec" IS NULL;
--> statement-breakpoint
-- embedding_vec is now the single source of truth for public embeddings.
UPDATE "papers"
SET "embedding" = NULL
WHERE "embedding_vec" IS NOT NULL
  AND "embedding" IS NOT NULL;
