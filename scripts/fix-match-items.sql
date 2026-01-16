-- ============================================
-- LIGHTHAUS - FIX MATCH_ITEMS FUNCTION
-- ============================================
-- Run this in your Supabase SQL Editor to fix vector search
-- This version works without user authentication
-- ============================================

-- Drop existing function if it exists
DROP FUNCTION IF EXISTS match_items(vector, INT, TEXT);
DROP FUNCTION IF EXISTS match_items(vector(1536), INT, TEXT);

-- Create the vector search function (works without auth)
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
  person TEXT,
  deadline TIMESTAMPTZ,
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
    items.person,
    items.deadline,
    1 - (items.embedding <=> query_embedding) AS similarity
  FROM items
  WHERE
    items.embedding IS NOT NULL
    AND items.status != 'deleted'
    AND (filter_type IS NULL OR items.type = filter_type)
  ORDER BY items.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Grant execute permission to anon and authenticated users
GRANT EXECUTE ON FUNCTION match_items(vector(1536), INT, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION match_items(vector(1536), INT, TEXT) TO authenticated;

-- ============================================
-- ALSO: Make sure items table allows anon insert/select
-- (needed for saving transcripts without auth)
-- ============================================

-- Disable RLS temporarily for development (remove in production!)
-- ALTER TABLE items DISABLE ROW LEVEL SECURITY;

-- OR create a policy that allows anon access:
DROP POLICY IF EXISTS "Allow anon read items" ON items;
DROP POLICY IF EXISTS "Allow anon insert items" ON items;

CREATE POLICY "Allow anon read items" ON items
  FOR SELECT
  USING (true);

CREATE POLICY "Allow anon insert items" ON items
  FOR INSERT
  WITH CHECK (true);

-- ============================================
-- VERIFY: Test the function
-- ============================================
-- You can test with:
-- SELECT * FROM match_items(
--   (SELECT embedding FROM items WHERE embedding IS NOT NULL LIMIT 1),
--   5,
--   NULL
-- );
