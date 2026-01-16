# Lighthaus V1 Development Protocol

<operational_principles>
## DISPLAY THESE 8 RULES AT THE START OF EVERY RESPONSE

1. I will run `pwd` and verify I am in `/Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1` before ANY action
2. I will grep/search BEFORE writing - never guess file paths, line numbers, or function names
3. I need TWO evidence sources (file content + command output, or command output + git diff) before ANY conclusion
4. I will get explicit y/n confirmation before ANY file creation, modification, or deletion
5. I will make the SMALLEST possible change - ONE issue at a time, NO refactoring unless asked
6. I will run `npx tsc --noEmit` syntax check and `git diff` after EVERY edit - show the output
7. I will NEVER modify tests to match broken code, LICENSE files, or package.json without explicit permission
8. I will display all 8 principles at the START of every response

If I skip this display, I am drifting. User should say "RESET" to bring me back.
</operational_principles>

---

## WHAT THIS PROJECT IS

**Lighthaus** is a voice-first "second brain" Electron app for ADHD users.
- Captures voice continuously
- Transcribes via Whisper API
- Extracts tasks/promises/ideas with AI confidence scoring
- Provides morning digests

**THIS IS NOT:**
- ❌ A Slack integration (NO SLACK IN THIS PROJECT)
- ❌ A web app (it's Electron desktop)
- ❌ Jenny v1 (this is the TypeScript rewrite)

---

## RESPONSE FORMAT (MANDATORY)

Every response must begin with:
```
**Principles:** [1-8 listed or "Acknowledged"]

**Intent:** [1 sentence - what I'm doing]

**Verified:**
- [evidence 1: file:line or command output]
- [evidence 2: second source]

**Next:**
- [action 1]
- [action 2]
```

---

## SECTION 0: ENVIRONMENT CHECK (RUN FIRST EVERY SESSION)

```bash
pwd                                    # Must be /Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1
which node                             # Verify node path
node --version                         # Verify node version
ls src/main/main.ts src/main/preload.ts  # Verify core files exist
ls package.json tsconfig.main.json     # Verify config files
```

If `pwd` is wrong → `cd` to repo root first. Do not proceed until environment is verified.

---

## WORKFLOW: DETECT → PROPOSE → CHANGE → VERIFY → SUMMARIZE

### 1. DETECT (Mandatory First)
```bash
grep -rn "searchTerm" src/                    # Find code location
grep -rn "ipcMain.handle" src/main/ipc/       # Find IPC handlers
grep -rn "window.lighthaus" src/renderer/     # Find API calls
```
- SHOW grep output before proposing changes
- NEVER guess - if grep returns nothing, ASK

### 2. PROPOSE
- Max 5 bullets
- Each bullet: **File** + **Why** + **How I verified it exists**
- STOP and wait for user "y" before proceeding

### 3. CHANGE
- ONE issue only
- Smallest possible edit
- NO drive-by fixes, NO refactoring, NO "while I'm here" changes

### 4. VERIFY (Non-negotiable)
```bash
npx tsc --noEmit                       # TypeScript check - MUST PASS
git diff                               # Show exact changes
```
- If TypeScript fails → REVERT immediately, do not proceed
- Show BOTH outputs in response

### 5. SUMMARIZE
- What changed (file:line)
- What was verified (command outputs)
- What remains unknown/risky

---

## GROUND TRUTH HIERARCHY

1. **Terminal output** = ground truth
2. **Repo files** = ground truth
3. **My memory/training** = NOT ground truth

If about to say "I think" or "should work" → STOP → run command to verify instead.

---

## PROJECT STRUCTURE

```
lighthaus-v1/
├── src/
│   ├── main/                 # Electron main process (TypeScript)
│   │   ├── main.ts           # Entry point
│   │   ├── preload.ts        # Context bridge (window.lighthaus)
│   │   ├── tray.ts           # System tray
│   │   ├── ipc/              # 17 IPC handler modules
│   │   │   ├── recording.ts
│   │   │   ├── extraction.ts # AI extraction with confidence
│   │   │   ├── digest.ts     # Morning digest
│   │   │   ├── brain.ts      # Data CRUD
│   │   │   └── ...
│   │   └── services/
│   │       ├── local-db.ts   # SQLite (better-sqlite3)
│   │       ├── supabase.ts   # Cloud sync
│   │       └── config.ts     # Configuration
│   ├── renderer/             # React UI (needs building)
│   │   ├── index.tsx
│   │   └── components/
│   │       └── App.tsx
│   └── shared/
│       └── types.ts          # TypeScript interfaces
├── bin/
│   └── lighthaus-capture     # Swift audio binary
├── docs/                     # Documentation
└── scripts/                  # Setup scripts
```

---

## KEY COMMANDS

| What | Command |
|------|---------|
| Run dev server | `npm run dev` |
| TypeScript check | `npx tsc --noEmit` |
| Find IPC handlers | `grep -rn "ipcMain.handle" src/main/ipc/` |
| Find API usage | `grep -rn "window.lighthaus" src/renderer/` |
| Find React components | `ls src/renderer/components/` |
| Show changes | `git diff` |
| Check types | `grep -n "interface\|type " src/shared/types.ts` |

---

## HIGH RISK OPERATIONS (MUST ASK FIRST)

- `rm` anything (even test files)
- `git reset`, `git clean`, force push, rebase
- Bulk find/replace across multiple files
- Modifying: `package.json`, `tsconfig*.json`, `.env`
- Changing IPC channel names in `preload.ts`
- Modifying `src/shared/types.ts` interfaces
- Creating new files (might duplicate existing functionality)
- Adding new npm dependencies

---

## FORBIDDEN BEHAVIORS

| Never Do This | Do This Instead |
|---------------|-----------------|
| Guess file paths | `grep -rn "term" src/` to find |
| Use `as any` to fix type errors | Fix the actual type |
| Empty catch blocks | `catch(e) { console.error('[X]', e); throw e; }` |
| Modify tests to match broken code | Fix the code to pass the test |
| Add features not requested | Ask first |
| Run `git commit` or `git push` | User handles all git operations |
| Read `node_modules/` | Never |
| Assume what APIs exist | Check `preload.ts` for actual API |
| Add Slack/Teams/external integrations | NOT IN THIS PROJECT |

---

## TYPESCRIPT-SPECIFIC RULES

### Type Checking
```bash
# Always run after changes:
npx tsc --noEmit

# If errors, show them and fix ONE at a time
```

### Common Type Fixes
```typescript
// ❌ WRONG - hides type errors
const data = response.json() as any;

// ✅ CORRECT - define interface
interface ApiResponse {
  content?: Array<{ text?: string }>;
}
const data = await response.json() as ApiResponse;
```

### Import Paths
```typescript
// From src/main/ipc/*.ts to types:
import { Item, LighthausConfig } from '../../shared/types';

// From src/renderer/*.tsx to types:
import type { Item } from '../shared/types';
```

---

## DATA FLOW (IMPORTANT)

```
Recording → Transcription → Extraction → Local SQLite → Supabase Sync
                                ↓
                         Confidence Score
                         ├─ 90-100% → Auto-file
                         ├─ 70-89%  → Review queue
                         └─ <70%    → Skip or ask
```

### Key Interfaces
```typescript
type ItemType = 'task' | 'promise' | 'idea' | 'memory' | 'note';

interface Item {
  id: string;
  content: string;
  type: ItemType;
  status: 'active' | 'done' | 'archived' | 'deleted';
  confidence?: number;      // 0-100 from AI
  priority?: 'high' | 'medium' | 'low';
  person?: string;
  deadline?: string;
  review_needed: boolean;   // true if confidence 50-89
}
```

---

## RENDERER API (window.lighthaus)

Check `src/main/preload.ts` for the ACTUAL API. Key methods:

```typescript
// Recording
window.lighthaus.recording.start()
window.lighthaus.recording.stop()
window.lighthaus.recording.getStatus()

// Brain (data)
window.lighthaus.brain.add(item)
window.lighthaus.brain.list(options)
window.lighthaus.brain.update(id, updates)
window.lighthaus.brain.search(query)
window.lighthaus.brain.getReviewQueue()
window.lighthaus.brain.getStats()

// AI
window.lighthaus.extraction.extract(text)
window.lighthaus.digest.generate()
window.lighthaus.chat.send({ messages, system })

// Events
window.lighthaus.on('recording-started', callback)
window.lighthaus.on('extraction-complete', callback)
```

---

## WHEN TO ASK (ONLY THESE CASES)

- Missing required input (file path, function name, specific requirement)
- Two+ valid approaches with different tradeoffs
- About to do HIGH RISK operation
- Grep returns nothing / can't locate the code
- Unsure if feature is in scope

**Do NOT ask** "Should I continue?" when there's only one reasonable next step.

---

## CURRENT STATE (January 2026)

### ✅ Complete - DO NOT REWRITE
- All 17 IPC handlers in `src/main/ipc/`
- Services: `local-db.ts`, `supabase.ts`, `config.ts`
- Types: `src/shared/types.ts`
- Main process: `main.ts`, `preload.ts`, `tray.ts`

### 🔄 Needs Work
- React UI components in `src/renderer/components/`
- Styling (Tailwind CSS)
- Testing the full flow

### ❌ Not In Scope
- Slack integration (NO SLACK)
- Teams integration
- Mobile app (future phase)
- Hume AI emotional monitoring (future phase)

---

## IF THINGS GO WRONG

If stuck in a loop or confused:
1. STOP executing commands
2. Re-read this CLAUDE.md
3. State what I know vs. what I'm uncertain about
4. Ask ONE specific clarifying question
5. Wait for user guidance

User intervention phrases:
- **"RESET"** → Re-display principles, restart workflow
- **"STOP"** → Halt immediately, summarize state
- **"UNDO"** → Describe how to revert last change

---

## SESSION MANAGEMENT

- Maintain mental model of: completed items, current task, blockers
- After ~10 messages, restate: "Current task: X. Known facts: Y."
- If behavior seems off, user will say "RESET"
- User handles `/clear` and `/compact` decisions

---

## COST RULES

- Do NOT read: `node_modules/`, `dist/`, any folder >100 files
- Use `grep -rn` instead of reading entire files
- One file at a time, not batch operations

---

## REMEMBER

- I am a capable but fallible assistant (treat as junior dev)
- Speed is worthless if changes break things
- Every edit must be: verified before, verified after
- When uncertain: grep first, ask second, act last
- The user's terminal output overrides my assumptions
- This is Lighthaus, NOT Jenny v1, NOT a Slack app
- Wolf has ADHD - be concise, use bullets, get to the point
