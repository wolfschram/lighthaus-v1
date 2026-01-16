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

// Cache OpenAI key for embedding generation
let openaiKey: string | null = null;

export function setOpenAIKey(key: string): void {
  openaiKey = key;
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

        if (item.operation === 'insert' && item.table_name === 'items') {
          // Generate embedding for vector search before inserting
          if (openaiKey && payload.content) {
            try {
              const embedding = await generateEmbedding(payload.content, openaiKey);
              if (embedding) {
                payload.embedding = embedding;
                console.log(`[supabase] Generated embedding for item ${payload.id}`);
              }
            } catch (embError) {
              console.error('[supabase] Embedding generation failed:', embError);
            }
          }

          const { error } = await supabase.from(item.table_name).insert(payload);
          if (error) {
            console.error('[supabase] Insert error:', error.message);
          } else {
            syncedIds.push(item.id);
            syncedCount++;
          }
        } else if (item.operation === 'insert') {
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
    console.log('[supabase] Vector search skipped: offline or no client');
    return { success: false, results: [] };
  }

  try {
    console.log(`[supabase] Calling match_items RPC (limit: ${options?.limit || 10}, type: ${options?.type || 'all'})`);
    const { data, error } = await supabase.rpc('match_items', {
      query_embedding: queryEmbedding,
      match_count: options?.limit || 10,
      filter_type: options?.type || null,
    });

    if (error) {
      console.error('[supabase] match_items RPC error:', error);
      throw error;
    }

    console.log(`[supabase] match_items returned ${data?.length || 0} results`);
    return { success: true, results: (data as Item[]) || [] };
  } catch (error) {
    console.error('[supabase] Vector search failed:', error);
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

// Get stats directly from Supabase cloud
export async function getStatsFromCloud(config: LighthausConfig): Promise<{
  tasks: number;
  promises: number;
  ideas: number;
  memories: number;
  notes: number;
  context: number;
  transcripts: number;
  done: number;
}> {
  // Create a fresh client to ensure we have latest config
  const client = createClient(config.supabaseUrl, config.supabaseAnonKey);

  // Fetch counts for each type (including context for full document storage)
  const [tasksRes, promisesRes, ideasRes, memoriesRes, notesRes, contextRes, transcriptsRes, doneRes] = await Promise.all([
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'task').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'promise').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'idea').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'memory').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'note').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'context').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('type', 'transcript').eq('status', 'active'),
    client.from('items').select('*', { count: 'exact', head: true }).eq('status', 'done'),
  ]);

  return {
    tasks: tasksRes.count || 0,
    promises: promisesRes.count || 0,
    ideas: ideasRes.count || 0,
    memories: memoriesRes.count || 0,
    notes: notesRes.count || 0,
    context: contextRes.count || 0,
    transcripts: transcriptsRes.count || 0,
    done: doneRes.count || 0,
  };
}

export function closeSupabase(): void {
  if (realtimeChannel) realtimeChannel.unsubscribe();
  supabase = null;
}

export { supabase };
