# LIGHTHAUS V1 - QUICK START GUIDE

## What Was Built Tonight

### ✅ Core Infrastructure
- `src/main/main.ts` - Electron main process
- `src/main/preload.ts` - Full API bridge (50+ methods)
- `src/main/tray.ts` - System tray with recording toggle

### ✅ IPC Handlers (17 modules)
- `recording.ts` - Audio capture via Swift binary
- `transcription.ts` - Whisper/Apple Speech
- `extraction.ts` - **NEW: Lighthaus AI prompts with confidence scoring**
- `digest.ts` - **NEW: Morning digest generation**
- `brain.ts` - Unified data access
- `sync.ts` - Supabase sync
- Plus: chat, gmail, calendar, people, tags, archive, settings, utils

### ✅ Services
- `local-db.ts` - SQLite offline cache (better-sqlite3)
- `supabase.ts` - Cloud sync with realtime
- `config.ts` - Configuration management

### ✅ Shared Types
- `types.ts` - Full TypeScript type definitions

### ✅ Scripts
- `setup-supabase.sql` - Complete database schema
- `migrate-jenny-data.ts` - Migration from Jenny

---

## TOMORROW: Step-by-Step Setup

### Step 1: Supabase Setup (30 min)

1. **Go to** https://supabase.com
2. **Sign up** with GitHub
3. **Create New Project**
   - Name: `lighthaus-prod`
   - Database Password: **Generate & SAVE**
   - Region: `us-west-1`
4. **Wait** for project to initialize (~2 min)
5. **Go to** Settings → API
6. **Copy these values:**
   - Project URL → `SUPABASE_URL`
   - anon public key → `SUPABASE_ANON_KEY`
   - service_role key → `SUPABASE_SERVICE_KEY`
7. **Go to** Database → Extensions
8. **Enable:**
   - `pgvector`
   - `pg_trgm`
9. **Go to** SQL Editor
10. **Paste & Run** contents of `scripts/setup-supabase.sql`

### Step 2: Environment Setup (5 min)

```bash
cd lighthaus-v1
cp .env.example .env
```

Edit `.env` with your keys:
```
SUPABASE_URL=https://xxxxx.supabase.co
SUPABASE_ANON_KEY=eyJhbGci...
CLAUDE_API_KEY=sk-ant-...  # From Jenny config
OPENAI_API_KEY=sk-...      # From Jenny config
```

### Step 3: Install Dependencies (5 min)

```bash
npm install
```

### Step 4: Copy Swift Binary (2 min)

```bash
# From your jenny-app folder
cp ~/path-to-jenny/bin/jenny-capture-v2 ./bin/lighthaus-capture
chmod +x ./bin/lighthaus-capture
```

### Step 5: Migrate Jenny Data (10 min)

```bash
npx ts-node scripts/migrate-jenny-data.ts
```

### Step 6: Run!

```bash
npm run dev
```

---

## What Each File Does

### Main Process Files

| File | Purpose |
|------|---------|
| `main.ts` | Creates window, initializes DBs, registers handlers |
| `preload.ts` | Exposes `window.lighthaus` API to renderer |
| `tray.ts` | System tray icon with recording toggle |

### IPC Handlers

| File | Purpose |
|------|---------|
| `extraction.ts` | **THE MAGIC** - AI extraction with confidence scoring |
| `digest.ts` | Morning digest generation |
| `recording.ts` | Start/stop recording via Swift binary |
| `transcription.ts` | Whisper/Apple transcription |
| `brain.ts` | CRUD for all items (tasks, promises, etc.) |
| `sync.ts` | Supabase cloud sync |
| `chat.ts` | Claude chat interface |

### Services

| File | Purpose |
|------|---------|
| `local-db.ts` | SQLite offline database |
| `supabase.ts` | Cloud database + realtime |
| `config.ts` | Load/save configuration |

---

## Key API Endpoints

### Recording
```typescript
window.lighthaus.recording.start()
window.lighthaus.recording.stop()
window.lighthaus.recording.getStatus()
```

### Brain (Data)
```typescript
window.lighthaus.brain.add({ content: 'Buy milk', type: 'task', priority: 'low' })
window.lighthaus.brain.list({ type: 'task', status: 'active' })
window.lighthaus.brain.search('project')
window.lighthaus.brain.getReviewQueue()  // 70-89% confidence items
```

### AI
```typescript
window.lighthaus.extraction.extract(transcriptText)
window.lighthaus.extraction.extractAndSave(transcriptText, recordingId)
window.lighthaus.digest.generate()
window.lighthaus.chat.send({ messages: [...], system: '...' })
```

### Sync
```typescript
window.lighthaus.sync.getStatus()
window.lighthaus.sync.forceSync()
```

---

## Phase 2 Tasks (Day 2-3)

### Real-Time Context Engine
1. Create `src/main/ipc/realtime.ts`
2. Implement trigger phrase detection
3. Create floating context window component
4. Wire up WebSocket subscriptions

### Review Queue UI
1. Create `src/renderer/components/Brain/ReviewQueue.tsx`
2. Show items with 50-89% confidence
3. Add quick-edit buttons (change type, confirm, delete)
4. Add voice command support ("that was a promise")

---

## Phase 3 Tasks (Day 4-5)

### Emotional Monitoring
1. Sign up for Hume AI beta
2. Create `src/main/ipc/emotional.ts`
3. Implement voice analysis during recording
4. Create LED indicator component
5. Add alert system

### iPhone App Foundation
1. Create Swift/SwiftUI project
2. Implement Supabase SDK
3. Create button-to-speak interface
4. Add push notifications

---

## Architecture Decisions

### Why Keep Electron (Not Tauri)?
- Swift binary works perfectly
- Electron ecosystem more mature
- Faster development

### Why Supabase (Not Firebase)?
- PostgreSQL = real database
- pgvector for embeddings
- Realtime built-in
- Open source, can self-host

### Why Local SQLite + Cloud?
- Offline-first for ADHD users
- Never lose data
- Instant UI response
- Background sync

---

## File Locations

### Development
```
lighthaus-v1/
├── src/main/           # Electron main process
├── src/renderer/       # React UI (Phase 2)
├── src/shared/         # Shared types
├── bin/                # Native binaries
├── scripts/            # Setup/migration
└── docs/               # Documentation
```

### User Data (Runtime)
```
~/Library/Application Support/lighthaus/
├── lighthaus-config.json    # Settings
└── lighthaus-local.db       # Offline cache

~/Lighthaus/                  # Data folder (configurable)
├── recordings/              # Audio files
│   └── YYYY/MM/DD/
├── transcripts/             # Text transcripts
└── lighthaus-local.db       # Main database
```

---

## Troubleshooting

### "Database not initialized"
```bash
# Check data folder exists
ls ~/Lighthaus
# If not, it will be created on first run
```

### "Claude API error"
- Check CLAUDE_API_KEY in .env
- Verify key at console.anthropic.com

### "Recording binary not found"
```bash
# Verify binary exists
ls -la ./bin/lighthaus-capture
# Make executable
chmod +x ./bin/lighthaus-capture
```

### "Supabase connection failed"
- Check SUPABASE_URL and SUPABASE_ANON_KEY
- Verify extensions enabled (pgvector, pg_trgm)
- App will run in offline mode if Supabase unavailable

---

## Success Checklist

- [ ] Supabase project created
- [ ] SQL schema executed
- [ ] .env configured
- [ ] Dependencies installed
- [ ] Swift binary copied
- [ ] Jenny data migrated
- [ ] App runs with `npm run dev`
- [ ] Recording works
- [ ] Items appear in Brain tab
- [ ] Morning digest generates

---

**You're ready to build the future of personal AI assistants!**

*Lighthaus: Because your brain has better things to do than remember everything.*
