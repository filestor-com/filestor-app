-- Migrate search from per-org SQLite FTS5 to Postgres + pg_textsearch
-- BM25. SQLite path was at $SEARCH_DATA_DIR/$orgId/search.db; new home is
-- `public.search_index` keyed by (organization_id, root_id, file_path).
-- The extension itself is loaded via `shared_preload_libraries` in
-- docker-compose.yaml; the CREATE EXTENSION here is per-database.
CREATE EXTENSION IF NOT EXISTS pg_textsearch;
--> statement-breakpoint

CREATE TABLE "search_index" (
  "organization_id" text NOT NULL,
  "root_id" text NOT NULL,
  "file_path" text NOT NULL,
  "file_name" text NOT NULL,
  "content" text,
  "size" bigint,
  "modified_at" timestamp with time zone,
  "mime_type" text,
  -- Generated `search_text` column gives pg_textsearch a stable, indexable
  -- expression. The file_name is repeated 3x so it weighs higher in BM25
  -- term-frequency scoring than body content (replaces the FTS5
  -- `setweight('A')` for names / `'B'` for content we had on SQLite). The
  -- query side just references `search_text`, so there's no need for the
  -- indexed expression to syntactically match the query expression — a
  -- recurring pitfall with raw expression indexes on `<@>`.
  "search_text" text GENERATED ALWAYS AS (
    coalesce("file_name", '') || ' ' ||
    coalesce("file_name", '') || ' ' ||
    coalesce("file_name", '') || ' ' ||
    coalesce("content", '')
  ) STORED,
  CONSTRAINT "search_index_pkey" PRIMARY KEY ("organization_id", "root_id", "file_path")
);
--> statement-breakpoint

-- B-tree index on org_id alone supports the pre-filter that runs before
-- BM25 scoring. Multi-tenant correctness requires `WHERE organization_id
-- = $1` on every query path, so this index is on the critical path.
CREATE INDEX "search_index_org_idx" ON "search_index" ("organization_id");
--> statement-breakpoint

-- BM25 index on the generated search_text column. text_config selects
-- Postgres's English stemmer (close enough to the prior FTS5 tokenizer
-- behavior in practice — both lowercase and stem).
CREATE INDEX "search_index_bm25" ON "search_index"
  USING bm25 ("search_text")
  WITH (text_config='english');
--> statement-breakpoint

CREATE TABLE "search_index_meta" (
  "organization_id" text NOT NULL,
  "root_id" text NOT NULL,
  "last_indexed_at" timestamp with time zone,
  "file_count" integer NOT NULL DEFAULT 0,
  "indexing" boolean NOT NULL DEFAULT false,
  CONSTRAINT "search_index_meta_pkey" PRIMARY KEY ("organization_id", "root_id")
);
