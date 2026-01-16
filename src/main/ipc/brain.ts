// Brain IPC Handler - Unified Data Access
// ALL DATA OPERATIONS GO TO SUPABASE - No local storage
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, Item, ListOptions, ItemType } from '../../shared/types';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as supabaseService from '../services/supabase';

// Helper to generate embeddings
async function generateEmbedding(text: string, apiKey: string): Promise<number[] | null> {
  if (!apiKey) return null;
  try {
    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'text-embedding-3-small',
        input: text.substring(0, 8000),
      }),
    });
    const data = await response.json() as any;
    return data.data?.[0]?.embedding || null;
  } catch (error) {
    console.error('[brain] Embedding generation failed:', error);
    return null;
  }
}

export function registerBrainHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  // Helper to get Supabase client
  const getSupabase = () => createClient(config.supabaseUrl, config.supabaseAnonKey);

  // Add item to Supabase with embedding
  ipcMain.handle('brain-add', async (_, item: Partial<Item>) => {
    try {
      const supabase = getSupabase();
      const embedding = await generateEmbedding(item.content || '', config.openaiKey || '');

      const { data, error } = await supabase.from('items').insert({
        content: item.content,
        type: item.type,
        status: item.status || 'active',
        source: item.source || 'manual',
        confidence: item.confidence,
        priority: item.priority,
        person: item.person,
        deadline: item.deadline,
        review_needed: item.review_needed,
        metadata: item.metadata,
        embedding: embedding,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }).select().single();

      if (error) {
        console.error('[brain] Add item error:', error);
        return { success: false, error: error.message };
      }

      mainWindow.webContents.send('brain-updated', { type: 'add', count: 1 });
      return { success: true, item: data };
    } catch (error: any) {
      console.error('[brain] Add item failed:', error);
      return { success: false, error: error.message };
    }
  });

  // Get item from Supabase
  ipcMain.handle('brain-get', async (_, id: string) => {
    try {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('items')
        .select('*')
        .eq('id', id)
        .single();

      if (error) return { success: false, error: error.message };
      return { success: true, item: data };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  // List items from Supabase
  ipcMain.handle('brain-list', async (_, options?: ListOptions) => {
    try {
      const supabase = getSupabase();
      let query = supabase.from('items').select('*');

      if (options?.type) {
        query = query.eq('type', options.type);
      }
      if (options?.status) {
        query = query.eq('status', options.status);
      }
      if (options?.limit) {
        query = query.limit(options.limit);
      }

      query = query.order('created_at', { ascending: false });

      const { data, error } = await query;

      if (error) return { success: false, items: [], error: error.message };
      return { success: true, items: data || [] };
    } catch (error: any) {
      return { success: false, items: [], error: error.message };
    }
  });

  // Update item in Supabase
  ipcMain.handle('brain-update', async (_, id: string, updates: Partial<Item>) => {
    try {
      const supabase = getSupabase();

      // If content changed, regenerate embedding
      let updateData: any = {
        ...updates,
        updated_at: new Date().toISOString()
      };

      if (updates.content) {
        const embedding = await generateEmbedding(updates.content, config.openaiKey || '');
        if (embedding) {
          updateData.embedding = embedding;
        }
      }

      const { error } = await supabase
        .from('items')
        .update(updateData)
        .eq('id', id);

      if (error) return { success: false, error: error.message };

      mainWindow.webContents.send('brain-updated', { type: 'update', count: 1 });
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  // Update item status in Supabase
  ipcMain.handle('brain-update-status', async (_, id: string, status: Item['status']) => {
    try {
      const supabase = getSupabase();
      const { error } = await supabase
        .from('items')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id);

      if (error) return { success: false, error: error.message };

      mainWindow.webContents.send('brain-updated', { type: 'status-update', count: 1 });
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  // Delete item from Supabase
  ipcMain.handle('brain-delete', async (_, id: string) => {
    try {
      const supabase = getSupabase();
      const { error } = await supabase
        .from('items')
        .delete()
        .eq('id', id);

      if (error) return { success: false, error: error.message };

      mainWindow.webContents.send('brain-updated', { type: 'delete', count: 1 });
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  // Text search in Supabase (full-text search)
  ipcMain.handle('brain-search', async (_, query: string, options?: ListOptions) => {
    try {
      const supabase = getSupabase();

      // Use full-text search on content field
      let searchQuery = supabase
        .from('items')
        .select('*')
        .textSearch('content', query, { type: 'websearch' });

      if (options?.type) {
        searchQuery = searchQuery.eq('type', options.type);
      }
      if (options?.status) {
        searchQuery = searchQuery.eq('status', options.status);
      }
      if (options?.limit) {
        searchQuery = searchQuery.limit(options.limit);
      }

      const { data, error } = await searchQuery;

      if (error) {
        // Fallback to simple ILIKE search if full-text fails
        const fallbackQuery = supabase
          .from('items')
          .select('*')
          .ilike('content', `%${query}%`)
          .limit(options?.limit || 50);

        const fallbackResult = await fallbackQuery;
        return { success: true, items: fallbackResult.data || [] };
      }

      return { success: true, items: data || [] };
    } catch (error: any) {
      return { success: false, items: [], error: error.message };
    }
  });

  // Vector search in Supabase
  ipcMain.handle('brain-vector-search', async (_, query: string, options?: { limit?: number; type?: string }) => {
    if (!config.openaiKey || '') {
      return { success: false, error: 'OpenAI API key not configured' };
    }

    const embedding = await generateEmbedding(query, config.openaiKey || '');
    if (!embedding) {
      // Fallback to text search
      const supabase = getSupabase();
      const { data } = await supabase
        .from('items')
        .select('*')
        .ilike('content', `%${query}%`)
        .eq('status', 'active')
        .limit(options?.limit || 10);

      return { success: true, results: data || [] };
    }

    // Cast type to ItemType if provided
    const searchOptions = options ? {
      limit: options.limit,
      type: options.type as ItemType | undefined
    } : undefined;

    return supabaseService.vectorSearchCloud(embedding, searchOptions);
  });

  // Get review queue from Supabase
  ipcMain.handle('brain-get-review-queue', async () => {
    try {
      const supabase = getSupabase();
      const { data, error } = await supabase
        .from('items')
        .select('*')
        .eq('review_needed', true)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) return { success: false, items: [], error: error.message };
      return { success: true, items: data || [] };
    } catch (error: any) {
      return { success: false, items: [], error: error.message };
    }
  });

  // Get stats from Supabase (primary data source)
  ipcMain.handle('brain-get-stats', async () => {
    try {
      const stats = await supabaseService.getStatsFromCloud(config);
      return stats;
    } catch (error) {
      console.error('[brain] Failed to get stats from Supabase:', error);
      return {
        tasks: 0,
        promises: 0,
        ideas: 0,
        memories: 0,
        notes: 0,
        done: 0,
      };
    }
  });

  ipcMain.handle('brain-add-tag', async (_, itemId: string, tagName: string) => {
    // TODO: implement tags in Supabase
    return { success: true };
  });

  ipcMain.handle('brain-remove-tag', async (_, itemId: string, tagId: string) => {
    // TODO: implement tags in Supabase
    return { success: true };
  });

  // Bulk import items to Supabase with embeddings
  ipcMain.handle('brain-bulk-import', async (_, items: Array<Partial<Item>>) => {
    const results = { success_count: 0, failed: 0, errors: [] as string[] };
    const supabase = getSupabase();

    for (const item of items) {
      try {
        const embedding = await generateEmbedding(item.content || '', config.openaiKey || '');

        const { error } = await supabase.from('items').insert({
          content: item.content,
          type: item.type,
          status: item.status || 'active',
          source: item.source || 'import',
          confidence: item.confidence,
          priority: item.priority,
          person: item.person,
          deadline: item.deadline,
          review_needed: item.review_needed,
          metadata: item.metadata,
          embedding: embedding,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        });

        if (error) {
          results.failed++;
          results.errors.push(error.message);
        } else {
          results.success_count++;
        }
      } catch (error: any) {
        results.failed++;
        results.errors.push(error.message || 'Unknown error');
      }
    }

    console.log(`[brain] Bulk import complete: ${results.success_count} success, ${results.failed} failed`);
    mainWindow.webContents.send('brain-updated', { type: 'bulk-import', count: results.success_count });

    return { success: true, ...results };
  });
}
