# LIGHTHAUS V1 - PROJECT BRIEF FOR CLAUDE CODE

## TL;DR

You're continuing development on **Lighthaus**, a voice-first "second brain" app for ADHD users. The backend is done (Electron + TypeScript + SQLite + Supabase). The frontend needs work (React UI). Your job is to make this thing actually usable.

---

## Who is Wolf?

- VP of Engineering with 25+ years experience
- Has ADHD and dyslexia
- Needs scannable content (bullets, not walls of text)
- Bilingual German/English (prefers English responses)
- Servant leadership philosophy
- Currently job searching

**Communication style**: Direct, concise, action-oriented. Don't over-explain.

---

## What is Lighthaus?

**The Problem**: ADHD brains have great ideas but terrible follow-through. Promises get forgotten. Tasks slip. Insights vanish.

**The Solution**: Always-on voice capture that extracts actionable items automatically.

**How it works**:
1. User talks (meetings, thinking out loud, phone calls)
2. App transcribes via Whisper API
3. AI extracts tasks, promises, ideas, memories with confidence scores
4. High-confidence items auto-file
5. Ambiguous items go to review queue
6. Morning digest surfaces priorities

---

## What's Already Built

### Backend (DONE)
```
src/main/
├── main.ts              ✅ Electron entry
├── preload.ts           ✅ Full API (50+ methods)
├── tray.ts              ✅ System tray
├── ipc/
│   ├── recording.ts     ✅ Audio capture
│   ├── transcription.ts ✅ Whisper API
│   ├── extraction.ts    ✅ AI extraction with confidence
│   ├── digest.ts        ✅ Morning digest
│   ├── brain.ts         ✅ CRUD operations
│   ├── chat.ts          ✅ Claude chat
│   ├── sync.ts          ✅ Supabase sync
│   └── ... (10 more)    ✅ All working
└── services/
    ├── local-db.ts      ✅ SQLite (better-sqlite3)
    ├── supabase.ts      ✅ Cloud sync
    └── config.ts        ✅ Configuration
```

### Frontend (NEEDS WORK)
```
src/renderer/
├── index.html           ✅ Basic shell
├── index.tsx            ✅ React entry
└── components/
    └── App.tsx          ⚠️ Minimal placeholder
```

---

## Your Immediate Tasks

### Priority 1: Make it Run
1. Verify `npm run dev` compiles clean (it should now)
2. Check Electron window opens
3. Verify Vite serves at localhost:5173

### Priority 2: Build Dashboard UI
Create these React components:
- `Dashboard.tsx` - Main view with stats, digest, quick actions
- `RecordingControls.tsx` - Start/stop button, timer, VU meter
- `DigestDisplay.tsx` - Show morning digest

### Priority 3: Build Brain UI
- `Brain.tsx` - List all items with type filters
- `ItemCard.tsx` - Display single item
- `ReviewQueue.tsx` - Show 50-89% confidence items for review

### Priority 4: Test Recording Flow
1. Click Start Recording
2. Speak for 30 seconds
3. Click Stop
4. Verify transcription runs
5. Verify extraction runs
6. Check items appear in Brain

---

## Key APIs to Use

### In React components, access via `window.lighthaus`:

```typescript
// Recording
const status = await window.lighthaus.recording.getStatus();
await window.lighthaus.recording.start();
await window.lighthaus.recording.stop();

// Brain data
const { items } = await window.lighthaus.brain.list({ type: 'task', status: 'active' });
const { items: reviewItems } = await window.lighthaus.brain.getReviewQueue();
const stats = await window.lighthaus.brain.getStats();

// AI
const { digest } = await window.lighthaus.digest.generate();
const { items, people, summary } = await window.lighthaus.extraction.extract(text);

// Events from main process
window.lighthaus.on('recording-started', (data) => { ... });
window.lighthaus.on('extraction-complete', (data) => { ... });
```

---

## File Locations

| What | Where |
|------|-------|
| Project root | `/Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1/` |
| React components | `src/renderer/components/` |
| TypeScript types | `src/shared/types.ts` |
| IPC handlers | `src/main/ipc/` |
| Local database | `~/Lighthaus/lighthaus-local.db` |
| Audio recordings | `~/Lighthaus/recordings/YYYY/MM/DD/` |
| Documentation | `docs/` |

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Desktop Shell | Electron 28 |
| Language | TypeScript (strict) |
| UI Framework | React 18 |
| Styling | Tailwind CSS |
| Build Tool | Vite |
| Local Database | better-sqlite3 |
| Cloud Database | Supabase (PostgreSQL + pgvector) |
| AI | Claude API (extraction, chat, digest) |
| Transcription | OpenAI Whisper API |
| Audio Capture | Native Swift binary |

---

## Important Design Patterns

### 1. Offline-First
- All data writes go to local SQLite first
- Sync queue holds pending changes
- Background sync to Supabase when online
- UI always responsive

### 2. Confidence-Based Routing
```
Extraction → Confidence Score
              ├─ 90-100% → Auto-file (no review)
              ├─ 70-89%  → Flag for review
              ├─ 50-69%  → Needs confirmation
              └─ <50%    → Skip
```

### 3. ADHD-Friendly UI
- Dark theme (easier on eyes)
- Scannable (bullets, cards, minimal text)
- Big touch targets
- Visual feedback (recording indicator, progress)
- No hidden menus

---

## Documentation to Read

In order of importance:

1. **CLAUDE.md** - This project's development guide
2. **docs/MASTER-ARCHITECTURE.md** - Full technical spec
3. **docs/QUICK-START.md** - Setup instructions
4. **Jenny-2_0-v1_3-Complete.docx** - Original product vision
5. **scripts/setup-supabase.sql** - Database schema

---

## Common Issues & Fixes

### "Cannot find module"
- Run `npm install`
- Check import paths (use relative `../` not absolute)

### TypeScript errors
- Check `src/shared/types.ts` for correct types
- Use type assertions when needed: `as ItemType`

### Recording doesn't work
- Check `bin/lighthaus-capture` exists and is executable
- Run `chmod +x bin/lighthaus-capture`

### Database errors
- Check `~/Lighthaus/` directory exists
- Delete `lighthaus-local.db` to reset

---

## Don't Do These Things

- ❌ Don't rewrite working backend code unless necessary
- ❌ Don't add complex state management (useState is fine)
- ❌ Don't over-engineer the UI (simple > clever)
- ❌ Don't use localStorage (we have SQLite)
- ❌ Don't skip TypeScript types

---

## Do These Things

- ✅ Read the docs before making changes
- ✅ Test in Electron, not just browser
- ✅ Keep components small and focused
- ✅ Use the existing `window.lighthaus` API
- ✅ Ask if something is unclear

---

## Success Criteria

MVP is done when:
1. [ ] App launches without errors
2. [ ] Can start/stop recording
3. [ ] Transcription works
4. [ ] Extraction produces items with confidence scores
5. [ ] Items display in Brain tab
6. [ ] Review queue shows ambiguous items
7. [ ] Morning digest generates and displays
8. [ ] Basic dark theme looks decent

---

## Let's Go

Start by running:
```bash
cd /Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1
npm run dev
```

Then open http://localhost:5173 and start building the UI.
