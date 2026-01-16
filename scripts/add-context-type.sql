-- ============================================
-- LIGHTHAUS V1 - ADD CONTEXT TYPE MIGRATION
-- ============================================
-- Run this in your Supabase SQL Editor to add support for document context chunks
-- Dashboard: https://supabase.com/dashboard/project/YOUR_PROJECT/sql
-- ============================================

-- Drop existing check constraint and recreate with 'context' type
ALTER TABLE items DROP CONSTRAINT IF EXISTS items_type_check;
ALTER TABLE items ADD CONSTRAINT items_type_check
  CHECK (type IN ('task', 'promise', 'idea', 'memory', 'note', 'transcript', 'context'));

-- Also add 'document' source type for imported documents
ALTER TABLE items DROP CONSTRAINT IF EXISTS items_source_check;
ALTER TABLE items ADD CONSTRAINT items_source_check
  CHECK (source IN ('manual', 'recording', 'email', 'import', 'voice_command', 'document'));

-- ============================================
-- DONE!
-- ============================================
-- After running this migration, document uploads will work properly.
-- The 'context' type is used for document chunks with vector embeddings.
