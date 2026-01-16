-- ============================================
-- LIGHTHAUS V1 - SUPABASE DATABASE SETUP
-- ============================================
-- Run this in your Supabase SQL Editor
-- Dashboard: https://supabase.com/dashboard/project/YOUR_PROJECT/sql
-- ============================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgvector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================
-- ITEMS TABLE
-- Tasks, Promises, Ideas, Memories, Notes
-- ============================================
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  
  -- Core fields
  content TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('task', 'promise', 'idea', 'memory', 'note', 'transcript')),
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived', 'deleted')),
  source TEXT DEFAULT 'manual' CHECK (source IN ('manual', 'recording', 'email', 'import', 'voice_command')),
  
  -- Lighthaus intelligence fields
  confidence INTEGER CHECK (confidence >= 0 AND confidence <= 100),
  priority TEXT CHECK (priority IN ('high', 'medium', 'low')),
  person TEXT,
  deadline TIMESTAMPTZ,
  review_needed BOOLEAN DEFAULT FALSE,
  
  -- Pattern tracking
  mention_count INTEGER DEFAULT 1,
  last_mentioned TIMESTAMPTZ DEFAULT NOW(),
  
  -- Flexible metadata
  metadata JSONB DEFAULT '{}',
  
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  
  -- Vector embedding for semantic search (1536 dimensions for OpenAI)
  embedding vector(1536)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS items_user_id_idx ON items(user_id);
CREATE INDEX IF NOT EXISTS items_type_idx ON items(type);
CREATE INDEX IF NOT EXISTS items_status_idx ON items(status);
CREATE INDEX IF NOT EXISTS items_created_at_idx ON items(created_at DESC);
CREATE INDEX IF NOT EXISTS items_review_needed_idx ON items(review_needed) WHERE review_needed = TRUE;
CREATE INDEX IF NOT EXISTS items_deadline_idx ON items(deadline) WHERE deadline IS NOT NULL;

-- Vector similarity index (IVFFlat for fast approximate search)
CREATE INDEX IF NOT EXISTS items_embedding_idx ON items 
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Full-text search
ALTER TABLE items ADD COLUMN IF NOT EXISTS fts tsvector 
  GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
CREATE INDEX IF NOT EXISTS items_fts_idx ON items USING gin(fts);

-- ============================================
-- TAGS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS tags (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#6B7280',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, name)
);

CREATE INDEX IF NOT EXISTS tags_user_id_idx ON tags(user_id);

-- ============================================
-- ITEM_TAGS JUNCTION
-- ============================================
CREATE TABLE IF NOT EXISTS item_tags (
  item_id UUID REFERENCES items(id) ON DELETE CASCADE,
  tag_id UUID REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, tag_id)
);

-- ============================================
-- PEOPLE TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS people (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relationship TEXT,
  context TEXT,
  email TEXT,
  phone TEXT,
  metadata JSONB DEFAULT '{}',
  first_mentioned TIMESTAMPTZ DEFAULT NOW(),
  last_mentioned TIMESTAMPTZ DEFAULT NOW(),
  mention_count INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS people_user_id_idx ON people(user_id);
CREATE INDEX IF NOT EXISTS people_name_idx ON people(name);

-- ============================================
-- RECORDINGS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS recordings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  
  file_path TEXT NOT NULL,
  file_size INTEGER,
  duration_seconds INTEGER,
  
  transcript TEXT,
  transcript_segments JSONB,
  
  has_tasks BOOLEAN DEFAULT FALSE,
  has_promises BOOLEAN DEFAULT FALSE,
  has_decisions BOOLEAN DEFAULT FALSE,
  
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'transcribing', 'processing', 'done', 'error')),
  error_message TEXT,
  
  recorded_at TIMESTAMPTZ DEFAULT NOW(),
  transcribed_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS recordings_user_id_idx ON recordings(user_id);
CREATE INDEX IF NOT EXISTS recordings_recorded_at_idx ON recordings(recorded_at DESC);

-- ============================================
-- DIGESTS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS digests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  digest_date DATE NOT NULL,
  items_included UUID[],
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, digest_date)
);

CREATE INDEX IF NOT EXISTS digests_user_id_idx ON digests(user_id);
CREATE INDEX IF NOT EXISTS digests_date_idx ON digests(digest_date DESC);

-- ============================================
-- USER SETTINGS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS user_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  
  digest_time TIME DEFAULT '07:00',
  digest_enabled BOOLEAN DEFAULT TRUE,
  weekly_review_enabled BOOLEAN DEFAULT FALSE,
  weekly_review_day INTEGER DEFAULT 0,
  
  notification_style TEXT DEFAULT 'gentle' CHECK (notification_style IN ('silent', 'gentle', 'urgent')),
  
  audio_retention_days INTEGER DEFAULT 5,
  auto_transcribe BOOLEAN DEFAULT TRUE,
  auto_extract BOOLEAN DEFAULT TRUE,
  
  emotional_monitoring BOOLEAN DEFAULT FALSE,
  emotional_sensitivity TEXT DEFAULT 'medium' CHECK (emotional_sensitivity IN ('early', 'medium', 'late')),
  
  theme TEXT DEFAULT 'dark',
  font_size TEXT DEFAULT 'medium',
  
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- ROW LEVEL SECURITY
-- ============================================
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

-- Users can only access their own data
CREATE POLICY "Users access own items" ON items FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users access own tags" ON tags FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users access own people" ON people FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users access own recordings" ON recordings FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users access own digests" ON digests FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users access own settings" ON user_settings FOR ALL USING (auth.uid() = user_id);

-- ============================================
-- FUNCTIONS
-- ============================================

-- Vector similarity search function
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
    items.user_id = auth.uid()
    AND items.embedding IS NOT NULL
    AND (filter_type IS NULL OR items.type = filter_type)
  ORDER BY items.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Full-text search function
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
    items.user_id = auth.uid()
    AND items.fts @@ websearch_to_tsquery('english', search_query)
    AND (filter_type IS NULL OR items.type = filter_type)
  ORDER BY rank DESC
  LIMIT max_results;
END;
$$;

-- Auto-update timestamps trigger
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER items_updated_at
  BEFORE UPDATE ON items
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER people_updated_at
  BEFORE UPDATE ON people
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- ============================================
-- ENABLE REALTIME
-- ============================================
ALTER PUBLICATION supabase_realtime ADD TABLE items;
ALTER PUBLICATION supabase_realtime ADD TABLE digests;

-- ============================================
-- DONE!
-- ============================================
-- Your Lighthaus database is now set up!
-- Next steps:
-- 1. Copy your Supabase URL and keys to .env
-- 2. Run the app with: npm run dev
