-- ============================================
-- LIGHTHAUS V1 - FIX MATCH_ITEMS AUTH
-- ============================================
-- Run this in your Supabase SQL Editor to fix the vector search
-- The issue: match_items uses auth.uid() which is NULL when using anon key
--
-- Dashboard: https://supabase.com/dashboard/project/YOUR_PROJECT/sql
-- ============================================

-- Drop and recreate match_items WITHOUT user_id filter
-- (This is safe for single-user app using anon key)

CREATE OR REPLACE FUNCTION match_items(
  query_embedding vector(1536),
  match_count INT DEFAULT 10,
  filter_type TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  content TEXT,
  type TEXT,
  status TEXT,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    items.id,
    items.content,
    items.type,
    items.status,
    1 - (items.embedding <=> query_embedding) AS similarity
  FROM items
  WHERE
    items.embedding IS NOT NULL
    AND items.status = 'active'
    AND (filter_type IS NULL OR items.type = filter_type)
  ORDER BY items.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Also fix search_items function
CREATE OR REPLACE FUNCTION search_items(
  search_query TEXT,
  filter_type TEXT DEFAULT NULL,
  max_results INT DEFAULT 50
)
RETURNS TABLE (
  id UUID,
  content TEXT,
  type TEXT,
  status TEXT,
  rank FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    items.id,
    items.content,
    items.type,
    items.status,
    ts_rank(items.fts, websearch_to_tsquery('english', search_query)) AS rank
  FROM items
  WHERE
    items.fts @@ websearch_to_tsquery('english', search_query)
    AND items.status = 'active'
    AND (filter_type IS NULL OR items.type = filter_type)
  ORDER BY rank DESC
  LIMIT max_results;
END;
$$;

-- ============================================
-- VERIFY: After running this, test with:
-- ============================================
-- SELECT * FROM match_items(
--   (SELECT embedding FROM items WHERE embedding IS NOT NULL LIMIT 1),
--   5,
--   NULL
-- );
--
-- This should return 5 items if there are items with embeddings.
-- ============================================
