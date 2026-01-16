# LIGHTHAUS V1 - MASTER ARCHITECTURE & IMPLEMENTATION GUIDE

**Version:** 1.0  
**Date:** January 12, 2026  
**Author:** Wolf Schram + Claude  

---

## TABLE OF CONTENTS

1. [Executive Summary](#1-executive-summary)
2. [Services & Accounts Needed](#2-services--accounts-needed)
3. [Project Structure](#3-project-structure)
4. [Database Architecture (Supabase)](#4-database-architecture-supabase)
5. [Native Development Architecture](#5-native-development-architecture)
6. [Code Migration: Jenny → Lighthaus](#6-code-migration-jenny--lighthaus)
7. [Phase 1: Tonight's Build](#7-phase-1-tonights-build)
8. [Phase 2: Tomorrow - Supabase & Real-Time](#8-phase-2-tomorrow---supabase--real-time)
9. [Phase 3: Advanced Features](#9-phase-3-advanced-features)
10. [Complete File Manifest](#10-complete-file-manifest)

---

## 1. EXECUTIVE SUMMARY

### What We're Building
Lighthaus V1 is the evolution of Jenny - a second brain application for ADHD/neurodivergent users that:
- Records and transcribes voice continuously
- Extracts tasks, promises, ideas, and memories with AI
- Provides morning digests and real-time context
- Monitors emotional state during conversations
- Syncs across devices with offline-first architecture

### Tech Stack Decision
**KEEP Electron** (not Tauri) because:
- Your Swift binary (jenny-capture-v2) already works perfectly
- Electron + Web Audio API handles the renderer-side audio visualization
- Native Swift binary handles actual recording (best quality)
- Migration effort to Tauri not worth it for marginal gains

### Architecture Overview
```
┌─────────────────────────────────────────────────────────────┐
│                    LIGHTHAUS V1 STACK                        │
├─────────────────────────────────────────────────────────────┤
│  CLIENT LAYER                                                │
│  ├─ Electron 28 (Desktop Shell)                             │
│  ├─ React + TypeScript (UI Components)                      │
│  ├─ Web Audio API (VU Meters, Audio Visualization)          │
│  └─ Swift Binary (jenny-capture-v2 → lighthaus-capture)     │
├─────────────────────────────────────────────────────────────┤
│  INTELLIGENCE LAYER                                          │
│  ├─ Claude API (Extraction, Chat, Digest)                   │
│  ├─ OpenAI Embeddings (Vector Search)                       │
│  ├─ Hume AI (Emotional Analysis) [Phase 3]                  │
│  └─ Whisper API (Transcription)                             │
├─────────────────────────────────────────────────────────────┤
│  DATA LAYER                                                  │
│  ├─ Supabase (PostgreSQL + Auth + Realtime + Storage)       │
│  ├─ Local SQLite (Offline Cache)                            │
│  └─ pgvector (Vector Embeddings in Supabase)                │
├─────────────────────────────────────────────────────────────┤
│  SYNC LAYER                                                  │
│  ├─ Supabase Realtime (WebSocket Sync)                      │
│  ├─ Offline Queue (Local-First)                             │
│  └─ Conflict Resolution (Last-Write-Wins)                   │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. SERVICES & ACCOUNTS NEEDED

### Required Services (Sign Up Tonight)

| Service | Purpose | URL | Cost |
|---------|---------|-----|------|
| **Supabase** | Database, Auth, Realtime, Storage | https://supabase.com | Free tier (500MB) |
| **Anthropic** | Claude API for extraction/chat | https://console.anthropic.com | ~$8/mo |
| **OpenAI** | Whisper + Embeddings | https://platform.openai.com | ~$8/mo |
| **Hume AI** | Emotional analysis (Phase 3) | https://hume.ai | Free beta |

### Setup Instructions

#### 2.1 Supabase Setup (Do This First)

1. **Create Account**: Go to https://supabase.com → Sign up with GitHub
2. **Create Project**: 
   - Name: `lighthaus-prod`
   - Database Password: Generate strong password, **SAVE IT**
   - Region: `us-west-1` (closest to LA)
3. **Get Credentials** (Settings → API):
   - `Project URL`: https://xxxxx.supabase.co
   - `anon/public key`: eyJhbGci...
   - `service_role key`: eyJhbGci... (keep secret!)
4. **Enable Extensions** (Database → Extensions):
   - Enable `pgvector` (for embeddings)
   - Enable `pg_trgm` (for fuzzy search)

#### 2.2 Anthropic Setup

1. Go to https://console.anthropic.com
2. Create API key → Save as `CLAUDE_API_KEY`
3. Note: You already have this in Jenny config

#### 2.3 OpenAI Setup

1. Go to https://platform.openai.com
2. Create API key → Save as `OPENAI_API_KEY`
3. Note: You already have this in Jenny config

#### 2.4 Hume AI Setup (Phase 3)

1. Go to https://hume.ai
2. Sign up for API access (beta)
3. Get API key when approved

### Environment Variables

Create `.env` file in project root:
```bash
# Supabase
SUPABASE_URL=https://xxxxx.supabase.co
SUPABASE_ANON_KEY=eyJhbGci...
SUPABASE_SERVICE_KEY=eyJhbGci...

# AI Services
CLAUDE_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
HUME_API_KEY=...  # Phase 3

# App Config
DATA_FOLDER=~/Lighthaus
AUDIO_RETENTION_DAYS=5
```

---

## 3. PROJECT STRUCTURE

### New Lighthaus V1 Structure

```
lighthaus-v1/
├── .env                          # Environment variables (git-ignored)
├── .env.example                  # Template for env vars
├── package.json                  # Dependencies
├── tsconfig.json                 # TypeScript config
├── electron-builder.json         # Build config
│
├── docs/                         # Documentation
│   ├── MASTER-ARCHITECTURE.md    # This file
│   ├── SUPABASE-SETUP.md         # Database setup guide
│   ├── API-REFERENCE.md          # Internal API docs
│   └── CHANGELOG.md              # Version history
│
├── src/
│   ├── main/                     # Electron Main Process
│   │   ├── main.ts               # Entry point
│   │   ├── preload.ts            # Context bridge
│   │   ├── tray.ts               # System tray
│   │   │
│   │   ├── ipc/                  # IPC Handlers
│   │   │   ├── index.ts          # Register all handlers
│   │   │   ├── recording.ts      # Audio capture
│   │   │   ├── transcription.ts  # Whisper/Apple
│   │   │   ├── extraction.ts     # Claude AI extraction
│   │   │   ├── brain.ts          # Unified data access
│   │   │   ├── digest.ts         # Morning digest
│   │   │   ├── realtime.ts       # Live context engine
│   │   │   ├── emotional.ts      # Hume AI (Phase 3)
│   │   │   ├── sync.ts           # Supabase sync
│   │   │   ├── google-auth.ts    # OAuth
│   │   │   ├── gmail.ts          # Email
│   │   │   └── calendar.ts       # Calendar
│   │   │
│   │   └── services/             # Core Services
│   │       ├── supabase.ts       # Supabase client
│   │       ├── local-db.ts       # SQLite offline cache
│   │       ├── embedding.ts      # OpenAI embeddings
│   │       ├── queue.ts          # Offline queue
│   │       └── config.ts         # Configuration
│   │
│   ├── renderer/                 # Electron Renderer Process
│   │   ├── index.html            # Main HTML
│   │   ├── index.tsx             # React entry
│   │   │
│   │   ├── components/           # React Components
│   │   │   ├── App.tsx           # Main app shell
│   │   │   ├── Layout/
│   │   │   │   ├── Sidebar.tsx   # Navigation
│   │   │   │   ├── Header.tsx    # Top bar
│   │   │   │   └── Tray.tsx      # Tray status
│   │   │   │
│   │   │   ├── Dashboard/
│   │   │   │   ├── Dashboard.tsx # Main dashboard
│   │   │   │   ├── Stats.tsx     # Quick stats
│   │   │   │   ├── Digest.tsx    # Morning digest
│   │   │   │   └── AskJenny.tsx  # Chat interface
│   │   │   │
│   │   │   ├── Brain/
│   │   │   │   ├── Brain.tsx     # Unified view
│   │   │   │   ├── ItemCard.tsx  # Item display
│   │   │   │   ├── ItemForm.tsx  # Add/edit
│   │   │   │   ├── Filters.tsx   # Type filters
│   │   │   │   └── ReviewQueue.tsx # 70-89% confidence
│   │   │   │
│   │   │   ├── Recording/
│   │   │   │   ├── Recording.tsx # Recording tab
│   │   │   │   ├── Controls.tsx  # Start/stop
│   │   │   │   ├── VUMeter.tsx   # Audio levels
│   │   │   │   └── Status.tsx    # Recording status
│   │   │   │
│   │   │   ├── Archive/
│   │   │   │   ├── Archive.tsx   # Recording history
│   │   │   │   ├── Player.tsx    # Audio playback
│   │   │   │   └── Transcript.tsx # View transcript
│   │   │   │
│   │   │   ├── Realtime/
│   │   │   │   ├── ContextPanel.tsx  # Live suggestions
│   │   │   │   ├── EmotionalLED.tsx  # Mood indicator
│   │   │   │   └── TriggerAlert.tsx  # Phrase triggers
│   │   │   │
│   │   │   └── Settings/
│   │   │       ├── Settings.tsx  # Settings page
│   │   │       ├── APIKeys.tsx   # API configuration
│   │   │       └── Preferences.tsx # User prefs
│   │   │
│   │   ├── hooks/                # React Hooks
│   │   │   ├── useBrain.ts       # Brain data access
│   │   │   ├── useRecording.ts   # Recording state
│   │   │   ├── useRealtime.ts    # Supabase realtime
│   │   │   └── useDigest.ts      # Digest generation
│   │   │
│   │   ├── styles/               # CSS/Tailwind
│   │   │   ├── globals.css       # Global styles
│   │   │   ├── theme.ts          # Theme config
│   │   │   └── components.css    # Component styles
│   │   │
│   │   └── utils/                # Utilities
│   │       ├── api.ts            # IPC wrappers
│   │       ├── format.ts         # Date/text formatting
│   │       └── constants.ts      # App constants
│   │
│   └── shared/                   # Shared Types
│       ├── types.ts              # TypeScript types
│       ├── schemas.ts            # Validation schemas
│       └── constants.ts          # Shared constants
│
├── bin/                          # Native Binaries
│   ├── lighthaus-capture         # Renamed from jenny-capture-v2
│   ├── lighthaus-transcribe      # Transcription helper
│   └── diarize.py                # Speaker diarization
│
├── assets/                       # Static Assets
│   ├── icon.icns                 # macOS icon
│   ├── icon.ico                  # Windows icon
│   ├── icon-on.png               # Tray: recording
│   ├── icon-off.png              # Tray: stopped
│   └── splash.png                # Splash screen
│
├── scripts/                      # Build/Migration Scripts
│   ├── migrate-jenny-data.ts     # Migrate from Jenny
│   ├── setup-supabase.sql        # Database schema
│   └── build-native.sh           # Build Swift binary
│
└── tests/                        # Tests
    ├── unit/
    └── integration/
```

### What to Keep from Jenny

| Jenny File | Lighthaus Equivalent | Action |
|------------|---------------------|--------|
| `main.js` | `src/main/main.ts` | Rewrite in TypeScript |
| `preload.js` | `src/main/preload.ts` | Rewrite in TypeScript |
| `main/ipc/*.js` | `src/main/ipc/*.ts` | Port to TypeScript, enhance |
| `main/services/brain-db.js` | `src/main/services/local-db.ts` | Keep for offline cache |
| `main/services/embedding-helper.js` | `src/main/services/embedding.ts` | Port to TypeScript |
| `renderer/renderer.js` | `src/renderer/components/*` | Split into React components |
| `renderer/styles.css` | `src/renderer/styles/*` | Modernize with Tailwind |
| `bin/jenny-capture-v2` | `bin/lighthaus-capture` | Rename, keep as-is |
| `bin/diarize.py` | `bin/diarize.py` | Keep as-is |
| `python/` | DELETE | Migrate data, remove folder |

### What to Delete from Jenny

- `python/` folder (after migration)
- `migrate-*.js` scripts (one-time use)
- Legacy JSON files (tasks_enhanced.json, etc.)
- Old `jenny-config.json` (move to .env)

---

## 4. DATABASE ARCHITECTURE (SUPABASE)

### Why Supabase?

1. **PostgreSQL** - Production-grade database
2. **pgvector** - Native vector embeddings (replaces sqlite-vss)
3. **Realtime** - WebSocket subscriptions for sync
4. **Auth** - User authentication built-in
5. **Storage** - Audio file storage (optional)
6. **Edge Functions** - Serverless compute (future)

### Database Schema

Run this SQL in Supabase SQL Editor:

```sql
-- Enable extensions
CREATE EXTENSION IF NOT EXISTS "pgvector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================
-- ITEMS TABLE (Tasks, Promises, Ideas, Memories, Notes)
-- ============================================
CREATE TABLE items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  
  -- Core fields
  content TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('task', 'promise', 'idea', 'memory', 'note', 'transcript')),
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived', 'deleted')),
  source TEXT DEFAULT 'manual' CHECK (source IN ('manual', 'recording', 'email', 'import', 'voice_command')),
  
  -- Lighthaus fields
  confidence INTEGER CHECK (confidence >= 0 AND confidence <= 100),
  priority TEXT CHECK (priority IN ('high', 'medium', 'low')),
  person TEXT,
  deadline TIMESTAMPTZ,
  review_needed BOOLEAN DEFAULT FALSE,
  
  -- Pattern tracking
  mention_count INTEGER DEFAULT 1,
  last_mentioned TIMESTAMPTZ DEFAULT NOW(),
  
  -- Metadata (JSON for flexibility)
  metadata JSONB DEFAULT '{}',
  
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  
  -- Vector embedding (1536 dimensions for OpenAI)
  embedding vector(1536)
);

-- Indexes
CREATE INDEX items_user_id_idx ON items(user_id);
CREATE INDEX items_type_idx ON items(type);
CREATE INDEX items_status_idx ON items(status);
CREATE INDEX items_created_at_idx ON items(created_at DESC);
CREATE INDEX items_embedding_idx ON items USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Full-text search
ALTER TABLE items ADD COLUMN fts tsvector 
  GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
CREATE INDEX items_fts_idx ON items USING gin(fts);

-- ============================================
-- TAGS TABLE
-- ============================================
CREATE TABLE tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#6B7280',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, name)
);

-- ============================================
-- ITEM_TAGS JUNCTION
-- ============================================
CREATE TABLE item_tags (
  item_id UUID REFERENCES items(id) ON DELETE CASCADE,
  tag_id UUID REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, tag_id)
);

-- ============================================
-- PEOPLE TABLE
-- ============================================
CREATE TABLE people (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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

CREATE INDEX people_user_id_idx ON people(user_id);
CREATE INDEX people_name_idx ON people(name);

-- ============================================
-- RECORDINGS TABLE
-- ============================================
CREATE TABLE recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  
  -- File info
  file_path TEXT NOT NULL,
  file_size INTEGER,
  duration_seconds INTEGER,
  
  -- Transcription
  transcript TEXT,
  transcript_segments JSONB, -- [{start, end, text, speaker}]
  
  -- Analysis flags
  has_tasks BOOLEAN DEFAULT FALSE,
  has_promises BOOLEAN DEFAULT FALSE,
  has_decisions BOOLEAN DEFAULT FALSE,
  
  -- Processing status
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'transcribing', 'processing', 'done', 'error')),
  error_message TEXT,
  
  -- Timestamps
  recorded_at TIMESTAMPTZ DEFAULT NOW(),
  transcribed_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX recordings_user_id_idx ON recordings(user_id);
CREATE INDEX recordings_recorded_at_idx ON recordings(recorded_at DESC);

-- ============================================
-- DIGESTS TABLE
-- ============================================
CREATE TABLE digests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  digest_date DATE NOT NULL,
  items_included UUID[], -- Array of item IDs
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, digest_date)
);

-- ============================================
-- SYNC_QUEUE TABLE (Offline Operations)
-- ============================================
CREATE TABLE sync_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  operation TEXT NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
  table_name TEXT NOT NULL,
  record_id UUID NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  synced_at TIMESTAMPTZ
);

-- ============================================
-- USER SETTINGS TABLE
-- ============================================
CREATE TABLE user_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  
  -- Digest settings
  digest_time TIME DEFAULT '07:00',
  digest_enabled BOOLEAN DEFAULT TRUE,
  weekly_review_enabled BOOLEAN DEFAULT FALSE,
  weekly_review_day INTEGER DEFAULT 0, -- 0 = Sunday
  
  -- Notification settings
  notification_style TEXT DEFAULT 'gentle' CHECK (notification_style IN ('silent', 'gentle', 'urgent')),
  
  -- Recording settings
  audio_retention_days INTEGER DEFAULT 5,
  auto_transcribe BOOLEAN DEFAULT TRUE,
  auto_extract BOOLEAN DEFAULT TRUE,
  
  -- Emotional monitoring
  emotional_monitoring BOOLEAN DEFAULT FALSE,
  emotional_sensitivity TEXT DEFAULT 'medium' CHECK (emotional_sensitivity IN ('early', 'medium', 'late')),
  
  -- Display settings
  theme TEXT DEFAULT 'dark',
  font_size TEXT DEFAULT 'medium',
  
  -- API Keys (encrypted in production)
  claude_key TEXT,
  openai_key TEXT,
  hume_key TEXT,
  
  -- Google OAuth tokens
  google_tokens JSONB,
  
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
ALTER TABLE sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

-- Policies: Users can only access their own data
CREATE POLICY "Users can access own items" ON items FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own tags" ON tags FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own people" ON people FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own recordings" ON recordings FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own digests" ON digests FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own sync_queue" ON sync_queue FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Users can access own settings" ON user_settings FOR ALL USING (auth.uid() = user_id);

-- ============================================
-- FUNCTIONS
-- ============================================

-- Vector similarity search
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

-- Full-text search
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

-- Update mention count
CREATE OR REPLACE FUNCTION update_mention_count()
RETURNS TRIGGER AS $$
BEGIN
  -- Check if similar item exists
  UPDATE items
  SET 
    mention_count = mention_count + 1,
    last_mentioned = NOW()
  WHERE 
    user_id = NEW.user_id
    AND type = NEW.type
    AND content ILIKE '%' || substring(NEW.content, 1, 50) || '%'
    AND id != NEW.id
    AND status = 'active';
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER on_item_insert
  AFTER INSERT ON items
  FOR EACH ROW
  EXECUTE FUNCTION update_mention_count();

-- ============================================
-- REALTIME SUBSCRIPTIONS
-- ============================================
-- Enable realtime for items table
ALTER PUBLICATION supabase_realtime ADD TABLE items;
ALTER PUBLICATION supabase_realtime ADD TABLE digests;
```

### Local SQLite Schema (Offline Cache)

Keep a local SQLite database for offline operation:

```sql
-- Local cache schema (mirrors Supabase)
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  content TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  source TEXT DEFAULT 'manual',
  confidence INTEGER,
  priority TEXT,
  person TEXT,
  deadline TEXT,
  review_needed INTEGER DEFAULT 0,
  mention_count INTEGER DEFAULT 1,
  last_mentioned TEXT,
  metadata TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  synced_at TEXT,
  is_dirty INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS items_type_idx ON items(type);
CREATE INDEX IF NOT EXISTS items_status_idx ON items(status);
CREATE INDEX IF NOT EXISTS items_is_dirty_idx ON items(is_dirty);
```

---

## 5. NATIVE DEVELOPMENT ARCHITECTURE

### Audio Recording Stack

```
┌─────────────────────────────────────────────────────────────┐
│                    AUDIO CAPTURE FLOW                        │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  User clicks "Start"                                         │
│         │                                                    │
│         ▼                                                    │
│  ┌─────────────────────┐                                    │
│  │  Electron Renderer  │  Web Audio API                     │
│  │  - VU Meter canvas  │  (visualization only)              │
│  │  - Timer display    │                                    │
│  └─────────┬───────────┘                                    │
│            │ IPC                                             │
│            ▼                                                 │
│  ┌─────────────────────┐                                    │
│  │  Electron Main      │                                    │
│  │  - Spawn binary     │                                    │
│  │  - Manage state     │                                    │
│  └─────────┬───────────┘                                    │
│            │ spawn()                                         │
│            ▼                                                 │
│  ┌─────────────────────┐                                    │
│  │  Swift Binary       │  Core Audio API                    │
│  │  lighthaus-capture  │  (actual recording)                │
│  │  - Start/stop       │                                    │
│  │  - Write WAV        │                                    │
│  └─────────┬───────────┘                                    │
│            │                                                 │
│            ▼                                                 │
│  ┌─────────────────────┐                                    │
│  │  WAV File           │  ~/Lighthaus/recordings/           │
│  │  YYYY/MM/DD/        │  HH-MM-SS.wav                      │
│  └─────────────────────┘                                    │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

### Why Keep Swift Binary?

1. **Already working** - jenny-capture-v2 is production-ready
2. **Core Audio quality** - Better than Web Audio API for capture
3. **System audio** - Can capture system audio (not just mic)
4. **Low latency** - Native performance
5. **Separation of concerns** - Binary handles capture, Electron handles UI

### Web Audio API Usage

Web Audio API is used ONLY for:
- VU meter visualization (already implemented in Jenny)
- Silence detection (already implemented)
- NOT for actual recording

```typescript
// renderer/components/Recording/VUMeter.tsx
export function useVUMeter() {
  const [audioLevel, setAudioLevel] = useState(0);
  const analyserRef = useRef<AnalyserNode | null>(null);
  
  useEffect(() => {
    let animationId: number;
    
    async function setup() {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;
      
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      
      function tick() {
        analyser.getByteFrequencyData(dataArray);
        const average = dataArray.reduce((a, b) => a + b) / dataArray.length / 255;
        setAudioLevel(average);
        animationId = requestAnimationFrame(tick);
      }
      
      tick();
    }
    
    setup();
    return () => cancelAnimationFrame(animationId);
  }, []);
  
  return audioLevel;
}
```

### System Tray Implementation

```typescript
// src/main/tray.ts
import { Tray, Menu, nativeImage, app } from 'electron';
import path from 'path';

let tray: Tray | null = null;
let isRecording = false;

export function createTray(mainWindow: BrowserWindow) {
  const iconPath = path.join(__dirname, '..', '..', 'assets', 
    isRecording ? 'icon-on.png' : 'icon-off.png'
  );
  
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  
  updateTrayMenu(mainWindow);
  
  tray.on('click', () => {
    mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
  });
}

export function updateTrayMenu(mainWindow: BrowserWindow) {
  if (!tray) return;
  
  const contextMenu = Menu.buildFromTemplate([
    {
      label: isRecording ? '🔴 Recording...' : '⚫ Stopped',
      enabled: false
    },
    { type: 'separator' },
    {
      label: isRecording ? 'Stop Recording' : 'Start Recording',
      click: () => {
        mainWindow.webContents.send('toggle-recording');
      }
    },
    {
      label: 'Open Lighthaus',
      click: () => mainWindow.show()
    },
    { type: 'separator' },
    {
      label: 'Morning Digest',
      click: () => {
        mainWindow.show();
        mainWindow.webContents.send('show-digest');
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit()
    }
  ]);
  
  tray.setContextMenu(contextMenu);
  tray.setToolTip(isRecording ? 'Lighthaus - Recording' : 'Lighthaus');
}

export function setRecordingState(recording: boolean, mainWindow: BrowserWindow) {
  isRecording = recording;
  
  const iconPath = path.join(__dirname, '..', '..', 'assets',
    isRecording ? 'icon-on.png' : 'icon-off.png'
  );
  
  const icon = nativeImage.createFromPath(iconPath);
  tray?.setImage(icon.resize({ width: 16, height: 16 }));
  
  updateTrayMenu(mainWindow);
}
```

---

## 6. CODE MIGRATION: JENNY → LIGHTHAUS

### Migration Checklist

#### Phase 1: Structure (Tonight)
- [ ] Create new project folder structure
- [ ] Set up package.json with TypeScript
- [ ] Copy and rename Swift binary
- [ ] Port main.js → main.ts
- [ ] Port preload.js → preload.ts
- [ ] Create tray.ts

#### Phase 2: Services (Tomorrow AM)
- [ ] Set up Supabase project
- [ ] Run database schema SQL
- [ ] Port brain-db.js → local-db.ts + supabase.ts
- [ ] Port embedding-helper.js → embedding.ts
- [ ] Create sync.ts for offline queue

#### Phase 3: IPC Handlers (Tomorrow PM)
- [ ] Port recording.ts (minimal changes)
- [ ] Port transcription.ts (minimal changes)
- [ ] Create extraction.ts (new Claude prompts)
- [ ] Create digest.ts (new)
- [ ] Port google-auth.ts, gmail.ts, calendar.ts

#### Phase 4: UI (Day 3)
- [ ] Set up React + TypeScript
- [ ] Create component structure
- [ ] Port renderer.js logic to components
- [ ] Implement new Lighthaus styling

### File-by-File Migration

#### main.js → src/main/main.ts

```typescript
// src/main/main.ts
import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import { createTray, setRecordingState } from './tray';
import { registerAllHandlers } from './ipc';
import { initLocalDb } from './services/local-db';
import { initSupabase } from './services/supabase';
import { loadConfig } from './services/config';

let mainWindow: BrowserWindow | null = null;

async function createWindow() {
  // Load config
  const config = await loadConfig();
  
  // Initialize databases
  await initLocalDb(config.dataFolder);
  await initSupabase(config);
  
  // Create window
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: '#0F172A', // Lighthaus dark theme
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  
  // Load renderer
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  
  // Create system tray
  createTray(mainWindow);
  
  // Register IPC handlers
  registerAllHandlers(mainWindow, config);
  
  console.log('[lighthaus] Window created');
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// Handle recording state changes from renderer
ipcMain.on('recording-state-changed', (_, isRecording: boolean) => {
  if (mainWindow) {
    setRecordingState(isRecording, mainWindow);
  }
});
```

#### preload.js → src/main/preload.ts

```typescript
// src/main/preload.ts
import { contextBridge, ipcRenderer } from 'electron';

// Type-safe API exposed to renderer
const api = {
  // Config
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (config: any) => ipcRenderer.invoke('save-config', config),
  
  // Recording
  startRecording: (outputPath: string) => ipcRenderer.invoke('start-recording', outputPath),
  stopRecording: (outputPath: string) => ipcRenderer.invoke('stop-recording', outputPath),
  getRecordingPath: () => ipcRenderer.invoke('get-recording-path'),
  
  // Transcription
  transcribe: (audioPath: string) => ipcRenderer.invoke('transcribe', audioPath),
  
  // Brain (Unified Data)
  brain: {
    add: (item: any) => ipcRenderer.invoke('brain-add', item),
    update: (id: string, updates: any) => ipcRenderer.invoke('brain-update', id, updates),
    delete: (id: string) => ipcRenderer.invoke('brain-delete', id),
    get: (id: string) => ipcRenderer.invoke('brain-get', id),
    list: (options?: any) => ipcRenderer.invoke('brain-list', options),
    search: (query: string, options?: any) => ipcRenderer.invoke('brain-search', query, options),
    vectorSearch: (query: string, options?: any) => ipcRenderer.invoke('brain-vector-search', query, options),
  },
  
  // Extraction
  extract: (text: string) => ipcRenderer.invoke('extract', text),
  
  // Digest
  generateDigest: () => ipcRenderer.invoke('generate-digest'),
  getLatestDigest: () => ipcRenderer.invoke('get-latest-digest'),
  
  // People
  people: {
    list: () => ipcRenderer.invoke('people-list'),
    get: (id: string) => ipcRenderer.invoke('people-get', id),
    getByName: (name: string) => ipcRenderer.invoke('people-get-by-name', name),
  },
  
  // Tags
  tags: {
    list: () => ipcRenderer.invoke('tags-list'),
    create: (name: string, color?: string) => ipcRenderer.invoke('tags-create', name, color),
  },
  
  // Recordings Archive
  archive: {
    list: (options?: any) => ipcRenderer.invoke('archive-list', options),
    get: (id: string) => ipcRenderer.invoke('archive-get', id),
    delete: (id: string) => ipcRenderer.invoke('archive-delete', id),
    retranscribe: (id: string) => ipcRenderer.invoke('archive-retranscribe', id),
  },
  
  // Google Integration
  google: {
    startAuth: () => ipcRenderer.invoke('google-auth-start'),
    logout: () => ipcRenderer.invoke('google-logout'),
    isAuthenticated: () => ipcRenderer.invoke('google-is-authenticated'),
  },
  gmail: {
    getMessages: (query?: string, maxResults?: number) => 
      ipcRenderer.invoke('gmail-messages', query, maxResults),
    getMessage: (id: string) => ipcRenderer.invoke('gmail-message', id),
  },
  calendar: {
    getToday: () => ipcRenderer.invoke('calendar-today'),
    getUpcoming: (days?: number) => ipcRenderer.invoke('calendar-upcoming', days),
  },
  
  // Claude Chat
  chat: (messages: any[], system?: string) => 
    ipcRenderer.invoke('claude-chat', { messages, system }),
  
  // Sync
  sync: {
    status: () => ipcRenderer.invoke('sync-status'),
    forceSync: () => ipcRenderer.invoke('sync-force'),
  },
  
  // Events from main process
  on: (channel: string, callback: (...args: any[]) => void) => {
    const validChannels = [
      'toggle-recording',
      'show-digest',
      'sync-update',
      'extraction-complete',
      'transcription-progress'
    ];
    if (validChannels.includes(channel)) {
      ipcRenderer.on(channel, (_, ...args) => callback(...args));
    }
  },
  
  off: (channel: string, callback: (...args: any[]) => void) => {
    ipcRenderer.removeListener(channel, callback);
  }
};

contextBridge.exposeInMainWorld('lighthaus', api);

// Type declaration for renderer
export type LighthausAPI = typeof api;
```

---

## 7. PHASE 1: TONIGHT'S BUILD

### What to Build Tonight (4-6 hours)

1. **Project Structure** - Create all folders and base files
2. **Package.json** - Set up dependencies
3. **TypeScript Config** - tsconfig.json
4. **Main Process** - main.ts, preload.ts, tray.ts
5. **Core IPC Handlers** - recording.ts, config.ts
6. **New Extraction Prompt** - extraction.ts with Lighthaus prompts
7. **Digest Service** - digest.ts

### Step-by-Step Instructions

#### Step 1: Create Project

```bash
# Create new project (keep jenny-app as backup)
mkdir lighthaus-v1
cd lighthaus-v1

# Initialize
npm init -y

# Install dependencies
npm install electron electron-builder typescript @types/node
npm install @supabase/supabase-js sqlite3 better-sqlite3
npm install react react-dom @types/react @types/react-dom
npm install tailwindcss postcss autoprefixer
npm install --save-dev concurrently nodemon ts-node

# Create structure
mkdir -p src/{main/{ipc,services},renderer/{components,hooks,styles,utils},shared}
mkdir -p bin assets scripts docs tests
```

#### Step 2: package.json

```json
{
  "name": "lighthaus",
  "version": "1.0.0",
  "description": "Your Second Brain - ADHD-Optimized Personal Assistant",
  "main": "dist/main/main.js",
  "scripts": {
    "start": "electron .",
    "dev": "concurrently \"npm run dev:main\" \"npm run dev:renderer\"",
    "dev:main": "tsc -w -p tsconfig.main.json",
    "dev:renderer": "vite",
    "build": "npm run build:main && npm run build:renderer",
    "build:main": "tsc -p tsconfig.main.json",
    "build:renderer": "vite build",
    "package": "electron-builder",
    "migrate": "ts-node scripts/migrate-jenny-data.ts"
  },
  "build": {
    "appId": "com.wolfschram.lighthaus",
    "productName": "Lighthaus",
    "mac": {
      "category": "public.app-category.productivity",
      "icon": "assets/icon.icns"
    },
    "files": [
      "dist/**/*",
      "bin/**/*",
      "assets/**/*"
    ],
    "extraResources": [
      {
        "from": "bin",
        "to": "bin"
      }
    ]
  },
  "dependencies": {
    "@supabase/supabase-js": "^2.39.0",
    "better-sqlite3": "^9.2.2",
    "electron-store": "^8.1.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.8",
    "@types/node": "^20.10.0",
    "@types/react": "^18.2.0",
    "@types/react-dom": "^18.2.0",
    "@vitejs/plugin-react": "^4.2.0",
    "autoprefixer": "^10.4.16",
    "concurrently": "^8.2.2",
    "electron": "^28.0.0",
    "electron-builder": "^24.9.1",
    "postcss": "^8.4.32",
    "tailwindcss": "^3.3.6",
    "typescript": "^5.3.2",
    "vite": "^5.0.0"
  }
}
```

#### Step 3: Copy Binary

```bash
# Copy Swift binary from Jenny
cp ~/jenny-app/bin/jenny-capture-v2 ./bin/lighthaus-capture
cp ~/jenny-app/bin/diarize.py ./bin/

# Make executable
chmod +x ./bin/lighthaus-capture
```

#### Step 4: Create Core Files

I'll generate these files for you now.

---

## 8. PHASE 2: TOMORROW - SUPABASE & REAL-TIME

### Morning Tasks (2-3 hours)

1. **Create Supabase Project**
   - Sign up at supabase.com
   - Create project "lighthaus-prod"
   - Run SQL schema (from Section 4)
   - Get API keys

2. **Implement Supabase Service**
   - supabase.ts client setup
   - Sync service for offline queue
   - Realtime subscriptions

3. **Migrate Jenny Data**
   - Run migration script
   - Verify data in Supabase
   - Test sync

### Afternoon Tasks (3-4 hours)

1. **Real-Time Context Engine**
   - WebSocket connection to Supabase
   - Trigger phrase detection
   - Context surfacing logic

2. **Review Queue UI**
   - Display 70-89% confidence items
   - Quick edit/confirm interface
   - Voice command support

### Supabase Setup Steps

```bash
# 1. Install Supabase CLI
npm install -g supabase

# 2. Login
supabase login

# 3. Link to your project
supabase link --project-ref YOUR_PROJECT_REF

# 4. Run migrations
supabase db push

# 5. Generate types
supabase gen types typescript --linked > src/shared/database.types.ts
```

---

## 9. PHASE 3: ADVANCED FEATURES

### Week 2: Real-Time Context

- [ ] Floating context window
- [ ] Trigger phrase detection ("What did we decide about...")
- [ ] Live information surfacing
- [ ] Second screen support

### Week 3: Emotional Intelligence

- [ ] Hume AI integration
- [ ] Voice emotion analysis
- [ ] LED indicator component
- [ ] Alert system

### Week 4: Mobile Foundation

- [ ] Research Swift/SwiftUI options
- [ ] Design mobile API
- [ ] Push notification service

---

## 10. COMPLETE FILE MANIFEST

### Files to Create Tonight

| File | Priority | Status |
|------|----------|--------|
| `package.json` | P0 | Template above |
| `tsconfig.json` | P0 | Generate |
| `src/main/main.ts` | P0 | Generate |
| `src/main/preload.ts` | P0 | Generate |
| `src/main/tray.ts` | P0 | Generate |
| `src/main/ipc/index.ts` | P0 | Generate |
| `src/main/ipc/recording.ts` | P0 | Port from Jenny |
| `src/main/ipc/config.ts` | P0 | Port from Jenny |
| `src/main/ipc/extraction.ts` | P0 | **NEW** - Generate |
| `src/main/ipc/digest.ts` | P0 | **NEW** - Generate |
| `src/main/ipc/brain.ts` | P1 | Port from Jenny |
| `src/main/services/local-db.ts` | P1 | Port from Jenny |
| `src/main/services/supabase.ts` | P1 | **NEW** - Generate |
| `src/main/services/embedding.ts` | P1 | Port from Jenny |
| `src/shared/types.ts` | P0 | Generate |
| `.env.example` | P0 | Generate |

### Files to Create Tomorrow

| File | Priority |
|------|----------|
| `src/main/ipc/sync.ts` | P0 |
| `src/main/ipc/realtime.ts` | P1 |
| `src/main/services/queue.ts` | P0 |
| `scripts/setup-supabase.sql` | P0 |
| `scripts/migrate-jenny-data.ts` | P0 |
| `src/renderer/*` | P1 |

---

## NEXT: CODE GENERATION

I will now generate all the core code files for Phase 1. Ready to proceed?
