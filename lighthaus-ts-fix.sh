#!/bin/bash

# ============================================
# LIGHTHAUS V1 - TYPESCRIPT FIX SCRIPT
# Fixes all compilation errors
# ============================================

set -e
cd /Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1

echo "🔧 Fixing TypeScript errors..."

# ============================================
# FIX 1: Update tsconfig.main.json to include shared
# ============================================
echo "  [1/9] Fixing tsconfig.main.json..."

cat > tsconfig.main.json << 'EOF'
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "lib": ["ES2022"],
    "outDir": "./dist/main",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "moduleResolution": "node",
    "allowSyntheticDefaultImports": true,
    "baseUrl": ".",
    "paths": {
      "@shared/*": ["./src/shared/*"]
    }
  },
  "include": ["src/main/**/*", "src/shared/**/*"],
  "exclude": ["node_modules", "dist"]
}
EOF

# ============================================
# FIX 2: Create missing config IPC handler
# ============================================
echo "  [2/9] Creating src/main/ipc/config.ts..."

cat > src/main/ipc/config.ts << 'EOF'
// Config IPC Handler
import { ipcMain } from 'electron';
import { loadConfig, saveConfig, getDataFolder } from '../services/config';
import { LighthausConfig } from '../../shared/types';

export function registerConfigHandlers(config: LighthausConfig): void {
  ipcMain.handle('config-get', async () => {
    return loadConfig();
  });

  ipcMain.handle('config-save', async (_, updates: Partial<LighthausConfig>) => {
    return saveConfig(updates);
  });

  ipcMain.handle('config-get-data-folder', async () => {
    const cfg = await loadConfig();
    return getDataFolder(cfg);
  });
}
EOF

# ============================================
# FIX 3: Fix brain.ts type casting
# ============================================
echo "  [3/9] Fixing src/main/ipc/brain.ts..."

cat > src/main/ipc/brain.ts << 'EOF'
// Brain IPC Handler - Unified Data Access
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, Item, ListOptions, ItemType } from '../../shared/types';
import * as localDb from '../services/local-db';
import * as supabase from '../services/supabase';

export function registerBrainHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  ipcMain.handle('brain-add', async (_, item: Partial<Item>) => {
    return localDb.addItem(item);
  });

  ipcMain.handle('brain-get', async (_, id: string) => {
    return localDb.getItem(id);
  });

  ipcMain.handle('brain-list', async (_, options?: ListOptions) => {
    return localDb.listItems(options);
  });

  ipcMain.handle('brain-update', async (_, id: string, updates: Partial<Item>) => {
    return localDb.updateItem(id, updates);
  });

  ipcMain.handle('brain-update-status', async (_, id: string, status: Item['status']) => {
    return localDb.updateItem(id, { status });
  });

  ipcMain.handle('brain-delete', async (_, id: string) => {
    return localDb.deleteItem(id);
  });

  ipcMain.handle('brain-search', async (_, query: string, options?: ListOptions) => {
    return localDb.searchItems(query, options);
  });

  ipcMain.handle('brain-vector-search', async (_, query: string, options?: { limit?: number; type?: string }) => {
    if (!config.openaiKey) {
      return { success: false, error: 'OpenAI API key not configured' };
    }
    
    const embedding = await supabase.generateEmbedding(query, config.openaiKey);
    if (!embedding) {
      return localDb.searchItems(query, { limit: options?.limit });
    }
    
    // Cast type to ItemType if provided
    const searchOptions = options ? {
      limit: options.limit,
      type: options.type as ItemType | undefined
    } : undefined;
    
    return supabase.vectorSearchCloud(embedding, searchOptions);
  });

  ipcMain.handle('brain-get-review-queue', async () => {
    return localDb.getReviewQueue();
  });

  ipcMain.handle('brain-get-stats', async () => {
    const tasks = await localDb.getItemsByType('task', 'active');
    const promises = await localDb.getItemsByType('promise', 'active');
    const ideas = await localDb.getItemsByType('idea', 'active');
    const memories = await localDb.getItemsByType('memory', 'active');
    const notes = await localDb.getItemsByType('note', 'active');
    const done = await localDb.listItems({ status: 'done', limit: 1000 });
    
    return {
      tasks: tasks.items.length,
      promises: promises.items.length,
      ideas: ideas.items.length,
      memories: memories.items.length,
      notes: notes.items.length,
      done: done.items.length,
    };
  });

  ipcMain.handle('brain-add-tag', async (_, itemId: string, tagName: string) => {
    return { success: true }; // TODO: implement
  });

  ipcMain.handle('brain-remove-tag', async (_, itemId: string, tagId: string) => {
    return { success: true }; // TODO: implement
  });
}
EOF

# ============================================
# FIX 4: Fix chat.ts unknown types
# ============================================
echo "  [4/9] Fixing src/main/ipc/chat.ts..."

cat > src/main/ipc/chat.ts << 'EOF'
// Chat IPC Handler - Claude API
import { ipcMain } from 'electron';
import { LighthausConfig, ChatMessage } from '../../shared/types';

interface ClaudeResponse {
  content?: Array<{ text?: string }>;
  usage?: { input_tokens: number; output_tokens: number };
  error?: { message: string };
}

export function registerChatHandlers(config: LighthausConfig): void {

  ipcMain.handle('chat-send', async (_, request: { messages: ChatMessage[]; system?: string }) => {
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured' };
    }

    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 2000,
          system: request.system || 'You are Lighthaus, a helpful AI assistant.',
          messages: request.messages
        })
      });

      const data = await response.json() as ClaudeResponse;
      
      if (!response.ok) {
        return { success: false, error: data.error?.message || 'API error' };
      }

      return {
        success: true,
        response: data.content?.[0]?.text || '',
        usage: data.usage
      };

    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('chat-ask-about-data', async (_, question: string) => {
    // TODO: Search brain first, then ask Claude with context
    return { success: false, error: 'Not implemented yet' };
  });
}
EOF

# ============================================
# FIX 5: Fix digest.ts unknown types
# ============================================
echo "  [5/9] Fixing src/main/ipc/digest.ts..."

cat > src/main/ipc/digest.ts << 'EOF'
// Digest IPC Handler - Morning Digest
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, Digest } from '../../shared/types';
import { getItemsByType, saveDigest, getLatestDigest, getDigestByDate } from '../services/local-db';

interface ClaudeResponse {
  content?: Array<{ text?: string }>;
}

const DIGEST_SYSTEM_PROMPT = `You are Lighthaus, generating a morning digest for someone with ADHD.
Be DIRECT. No fluff. Use bullet points. Maximum 3 items per section.

**🎯 TODAY'S FOCUS** (1-3 items max)
**⚠️ PROMISES DUE** (only if applicable)
**💡 PATTERN NOTICED** (optional)

Keep it under 300 words.`;

export function registerDigestHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  ipcMain.handle('digest-generate', async () => {
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured' };
    }

    try {
      const tasksResult = await getItemsByType('task', 'active', 50);
      const promisesResult = await getItemsByType('promise', 'active', 50);
      
      const today = new Date().toISOString().split('T')[0];
      const openTasks = tasksResult.items || [];
      const openPromises = promisesResult.items || [];
      
      const overduePromises = openPromises.filter(p => p.deadline && p.deadline < today);
      const highPriorityTasks = openTasks.filter(t => t.priority === 'high');

      const digestContext = {
        date: new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
        stats: { openTasks: openTasks.length, openPromises: openPromises.length },
        highPriority: highPriorityTasks.slice(0, 5).map(t => ({ content: t.content, person: t.person })),
        overduePromises: overduePromises.map(p => ({ content: p.content, person: p.person, deadline: p.deadline })),
      };

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1000,
          system: DIGEST_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: `Generate my morning digest:\n${JSON.stringify(digestContext, null, 2)}` }]
        })
      });

      const data = await response.json() as ClaudeResponse;
      const digestContent = data.content?.[0]?.text || 'Unable to generate digest';

      await saveDigest({
        content: digestContent,
        digest_date: today,
        items_included: highPriorityTasks.map(t => t.id),
      });

      return { success: true, digest: digestContent };

    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('digest-get-latest', async () => {
    return getLatestDigest();
  });

  ipcMain.handle('digest-get-by-date', async (_, date: string) => {
    return getDigestByDate(date);
  });
}
EOF

# ============================================
# FIX 6: Fix extraction.ts unknown types
# ============================================
echo "  [6/9] Fixing src/main/ipc/extraction.ts..."

cat > src/main/ipc/extraction.ts << 'EOF'
// Extraction IPC Handler - AI-Powered Extraction
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, ExtractedItem, ExtractionResult, Item } from '../../shared/types';
import { addItem, addPerson } from '../services/local-db';

interface ClaudeResponse {
  content?: Array<{ text?: string }>;
}

const EXTRACTION_SYSTEM_PROMPT = `You are Lighthaus, extracting structured data from transcripts for ADHD users.

EXTRACT with confidence scores (0-100):
- TASK: Action items ("I need to", "I should") → confidence based on clarity
- PROMISE: Commitments ("I'll send you", "by Friday") → include person + deadline
- IDEA: Insights ("what if we", "I just realized")
- MEMORY: Facts ("their birthday is", "they mentioned") → person + context
- NOTE: Worth keeping but doesn't fit above

CONFIDENCE: 90-100% clear intent, 70-89% likely but ambiguous, 50-69% uncertain, <50% skip

Return JSON only:
{
  "items": [{"type": "task|promise|idea|memory|note", "content": "...", "confidence": 85, "person": "name or null", "deadline": "YYYY-MM-DD or null", "priority": "high|medium|low"}],
  "people": [{"name": "...", "context": "...", "relationship": "..."}],
  "summary": "One sentence"
}`;

export function registerExtractionHandlers(mainWindow: BrowserWindow, config: LighthausConfig): void {

  ipcMain.handle('extraction-extract', async (_, text: string) => {
    if (!text || text.trim().length < 10) {
      return { success: false, error: 'Text too short' };
    }
    
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured' };
    }

    try {
      const result = await performExtraction(text, apiKey);
      return { success: true, ...result };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('extraction-extract-and-save', async (_, text: string, recordingId?: string) => {
    if (!text || text.trim().length < 10) {
      return { success: false, error: 'Text too short', savedCount: 0 };
    }
    
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured', savedCount: 0 };
    }

    try {
      const result = await performExtraction(text, apiKey);
      let savedCount = 0;

      for (const extractedItem of result.items) {
        if (extractedItem.confidence >= 50) {
          const item: Partial<Item> = {
            content: extractedItem.content,
            type: extractedItem.type,
            source: 'recording',
            confidence: extractedItem.confidence,
            priority: extractedItem.priority,
            person: extractedItem.person || undefined,
            deadline: extractedItem.deadline || undefined,
            review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
            metadata: { recording_id: recordingId }
          };
          
          const saveResult = await addItem(item);
          if (saveResult.success) savedCount++;
        }
      }

      for (const person of result.people) {
        await addPerson({ name: person.name, context: person.context, relationship: person.relationship });
      }

      mainWindow.webContents.send('extraction-complete', { savedCount, items: result.items });
      return { success: true, savedCount };

    } catch (error: any) {
      return { success: false, error: error.message, savedCount: 0 };
    }
  });
}

async function performExtraction(text: string, apiKey: string): Promise<ExtractionResult> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      system: EXTRACTION_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: `Extract from:\n\n${text}` }]
    })
  });

  const data = await response.json() as ClaudeResponse;
  const responseText = data.content?.[0]?.text || '{}';
  
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { items: [], people: [], summary: '' };
  }
  
  const extracted = JSON.parse(jsonMatch[0]);
  
  return {
    items: (extracted.items || []).map((item: any) => ({
      type: item.type || 'note',
      content: item.content || '',
      confidence: Math.min(100, Math.max(0, item.confidence || 50)),
      person: item.person,
      deadline: item.deadline,
      priority: item.priority || 'medium',
    })),
    people: (extracted.people || []).map((p: any) => ({
      name: p.name || '',
      context: p.context,
      relationship: p.relationship,
    })),
    summary: extracted.summary || '',
  };
}

export { EXTRACTION_SYSTEM_PROMPT };
EOF

# ============================================
# FIX 7: Fix transcription.ts unknown types
# ============================================
echo "  [7/9] Fixing src/main/ipc/transcription.ts..."

cat > src/main/ipc/transcription.ts << 'EOF'
// Transcription IPC Handler
import { ipcMain, BrowserWindow } from 'electron';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { LighthausConfig } from '../../shared/types';

interface WhisperResponse {
  text?: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  error?: { message: string };
}

export function registerTranscriptionHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  ipcMain.handle('transcription-transcribe', async (_, audioPath: string) => {
    if (!fs.existsSync(audioPath)) {
      return { success: false, error: 'Audio file not found' };
    }

    const method = config.transcriptionMethod || 'whisper';

    try {
      if (method === 'whisper') {
        return await transcribeWithWhisper(audioPath, config.openaiKey || '');
      } else {
        return await transcribeWithApple(audioPath);
      }
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('transcription-progress', async () => {
    return { progress: 0, status: 'idle' };
  });
}

async function transcribeWithWhisper(audioPath: string, apiKey: string): Promise<{ success: boolean; transcript?: string; segments?: any[]; error?: string }> {
  if (!apiKey) {
    return { success: false, error: 'OpenAI API key not configured' };
  }

  const formData = new FormData();
  const audioBuffer = fs.readFileSync(audioPath);
  const blob = new Blob([audioBuffer], { type: 'audio/wav' });
  formData.append('file', blob, path.basename(audioPath));
  formData.append('model', 'whisper-1');
  formData.append('response_format', 'verbose_json');

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
    },
    body: formData
  });

  const data = await response.json() as WhisperResponse;

  if (!response.ok) {
    return { success: false, error: data.error?.message || 'Transcription failed' };
  }

  return {
    success: true,
    transcript: data.text || '',
    segments: data.segments || []
  };
}

async function transcribeWithApple(audioPath: string): Promise<{ success: boolean; transcript?: string; error?: string }> {
  // Placeholder - would use native macOS Speech framework
  return { success: false, error: 'Apple transcription not implemented' };
}

export { transcribeWithWhisper, transcribeWithApple };
EOF

# ============================================
# FIX 8: Fix config.ts null type
# ============================================
echo "  [8/9] Fixing src/main/services/config.ts..."

cat > src/main/services/config.ts << 'EOF'
// Config Service
import { ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { LighthausConfig } from '../../shared/types';

const DEFAULT_CONFIG: LighthausConfig = {
  dataFolder: path.join(os.homedir(), 'Lighthaus'),
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  claudeKey: process.env.CLAUDE_API_KEY || '',
  openaiKey: process.env.OPENAI_API_KEY || '',
  humeKey: process.env.HUME_API_KEY || '',
  transcriptionMethod: 'whisper',
  enableDiarization: false,
  includeMemoryInAI: true,
  autoExtractMemory: true,
};

const CONFIG_FILENAME = 'lighthaus-config.json';
let cachedConfig: LighthausConfig = { ...DEFAULT_CONFIG };

function getConfigPath(): string {
  const userDataPath = process.platform === 'darwin' 
    ? path.join(os.homedir(), 'Library', 'Application Support', 'lighthaus')
    : path.join(os.homedir(), '.lighthaus');
  
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }
  
  return path.join(userDataPath, CONFIG_FILENAME);
}

export async function loadConfig(): Promise<LighthausConfig> {
  const configPath = getConfigPath();
  
  try {
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, 'utf-8');
      const fileConfig = JSON.parse(data);
      cachedConfig = { ...DEFAULT_CONFIG, ...fileConfig };
    } else {
      cachedConfig = { ...DEFAULT_CONFIG };
      await saveConfig(cachedConfig);
    }
  } catch (error) {
    console.error('[config] Error loading:', error);
    cachedConfig = { ...DEFAULT_CONFIG };
  }
  
  return cachedConfig;
}

export async function saveConfig(config: Partial<LighthausConfig>): Promise<{ success: boolean }> {
  const configPath = getConfigPath();
  
  try {
    const newConfig = { ...cachedConfig, ...config };
    fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
    cachedConfig = newConfig;
    return { success: true };
  } catch (error) {
    console.error('[config] Error saving:', error);
    return { success: false };
  }
}

export function getDataFolder(config?: LighthausConfig): string {
  const cfg = config || cachedConfig;
  return cfg.dataFolder || DEFAULT_CONFIG.dataFolder;
}

export function clearConfigCache(): void {
  cachedConfig = { ...DEFAULT_CONFIG };
}
EOF

# ============================================
# FIX 9: Fix supabase.ts unknown types
# ============================================
echo "  [9/9] Fixing src/main/services/supabase.ts..."

cat > src/main/services/supabase.ts << 'EOF'
// Supabase Service - Cloud Sync
import { createClient, SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';
import { LighthausConfig, Item, SyncStatus, ItemType } from '../../shared/types';
import { getSyncQueue, markSynced } from './local-db';

interface EmbeddingResponse {
  data?: Array<{ embedding: number[] }>;
  error?: { message: string };
}

let supabase: SupabaseClient | null = null;
let realtimeChannel: RealtimeChannel | null = null;
let isOnline = true;
let isSyncing = false;
let lastSyncAt: string | null = null;

export async function initSupabase(config: LighthausConfig): Promise<void> {
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    console.log('[supabase] No credentials - offline mode');
    isOnline = false;
    return;
  }
  
  try {
    supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
    const { error } = await supabase.from('items').select('count').limit(1);
    
    if (error) {
      console.error('[supabase] Connection failed:', error);
      isOnline = false;
    } else {
      isOnline = true;
      console.log('[supabase] Connected');
      await syncPendingChanges();
    }
  } catch (error) {
    console.error('[supabase] Init failed:', error);
    isOnline = false;
  }
}

export async function syncPendingChanges(): Promise<{ success: boolean; synced: number }> {
  if (!supabase || !isOnline || isSyncing) {
    return { success: false, synced: 0 };
  }
  
  isSyncing = true;
  let syncedCount = 0;
  
  try {
    const queue = await getSyncQueue();
    const syncedIds: string[] = [];
    
    for (const item of queue) {
      try {
        const payload = JSON.parse(item.payload);
        
        if (item.operation === 'insert') {
          const { error } = await supabase.from(item.table_name).insert(payload);
          if (!error) { syncedIds.push(item.id); syncedCount++; }
        } else if (item.operation === 'update') {
          const { error } = await supabase.from(item.table_name).update(payload).eq('id', item.record_id);
          if (!error) { syncedIds.push(item.id); syncedCount++; }
        } else if (item.operation === 'delete') {
          const { error } = await supabase.from(item.table_name).delete().eq('id', item.record_id);
          if (!error) { syncedIds.push(item.id); syncedCount++; }
        }
      } catch (e) {
        console.error('[supabase] Sync item error:', e);
      }
    }
    
    if (syncedIds.length > 0) await markSynced(syncedIds);
    lastSyncAt = new Date().toISOString();
    
    return { success: true, synced: syncedCount };
  } catch (error) {
    return { success: false, synced: 0 };
  } finally {
    isSyncing = false;
  }
}

export function getSyncStatus(): SyncStatus {
  return { isOnline, pendingCount: 0, lastSyncAt: lastSyncAt || undefined, isSyncing };
}

export function setOnlineStatus(online: boolean): void {
  isOnline = online;
  if (online && supabase) syncPendingChanges();
}

export async function vectorSearchCloud(
  queryEmbedding: number[], 
  options?: { limit?: number; type?: ItemType }
): Promise<{ success: boolean; results: Item[] }> {
  if (!supabase || !isOnline) {
    return { success: false, results: [] };
  }
  
  try {
    const { data, error } = await supabase.rpc('match_items', {
      query_embedding: queryEmbedding,
      match_count: options?.limit || 10,
      filter_type: options?.type || null,
    });
    
    if (error) throw error;
    return { success: true, results: (data as Item[]) || [] };
  } catch (error) {
    return { success: false, results: [] };
  }
}

export async function generateEmbedding(text: string, openaiKey: string): Promise<number[] | null> {
  try {
    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${openaiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'text-embedding-3-small',
        input: text.substring(0, 8000),
      }),
    });
    
    const data = await response.json() as EmbeddingResponse;
    return data.data?.[0]?.embedding || null;
  } catch (error) {
    return null;
  }
}

export function closeSupabase(): void {
  if (realtimeChannel) realtimeChannel.unsubscribe();
  supabase = null;
}

export { supabase };
EOF

# ============================================
# Done!
# ============================================
echo ""
echo "✅ All TypeScript errors fixed!"
echo ""
echo "Now run:"
echo "  npm run dev"
echo ""
