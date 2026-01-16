// Chat IPC Handler - Claude API with Brain Context
import { ipcMain } from 'electron';
import { LighthausConfig, ChatMessage, Item } from '../../shared/types';
import * as localDb from '../services/local-db';
import * as supabase from '../services/supabase';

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

  /**
   * Ask Lighthaus - Query brain data with AI context
   * Uses vector search (Supabase) for semantic matching, then asks Claude with relevant context
   */
  ipcMain.handle('chat-ask-about-data', async (_, question: string) => {
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured' };
    }

    console.log(`[chat] Ask Lighthaus: "${question}"`);

    try {
      // Step 1: Try vector search first (semantic) if Supabase is available
      let relevantItems: Item[] = [];

      if (config.openaiKey && config.supabaseUrl) {
        // Generate embedding for the question
        const embedding = await supabase.generateEmbedding(question, config.openaiKey);
        if (embedding) {
          const vectorResult = await supabase.vectorSearchCloud(embedding, { limit: 15 });
          if (vectorResult.success && vectorResult.results.length > 0) {
            relevantItems = vectorResult.results;
            console.log(`[chat] Vector search found ${relevantItems.length} items`);
          }
        }
      }

      // Fallback to text search if vector search didn't return results
      if (relevantItems.length === 0) {
        const searchResult = await localDb.searchItems(question, { limit: 20 });
        relevantItems = searchResult.results || [];
        console.log(`[chat] Text search fallback found ${relevantItems.length} items`);
      }

      // Step 2: Get active tasks and promises for context
      const tasksResult = await localDb.getItemsByType('task', 'active');
      const promisesResult = await localDb.getItemsByType('promise', 'active');
      const memoriesResult = await localDb.getItemsByType('memory', 'active');

      // Step 3: Build context string
      let context = '';

      if (relevantItems.length > 0) {
        context += 'RELEVANT ITEMS FROM YOUR BRAIN:\n';
        relevantItems.forEach((item: Item, i: number) => {
          context += `${i + 1}. [${item.type.toUpperCase()}] ${item.content}`;
          if (item.person) context += ` (Person: ${item.person})`;
          if (item.deadline) context += ` (Deadline: ${item.deadline})`;
          context += '\n';
        });
        context += '\n';
      }

      if (tasksResult.items.length > 0) {
        context += 'ACTIVE TASKS:\n';
        tasksResult.items.slice(0, 10).forEach((item: Item) => {
          context += `- ${item.content}\n`;
        });
        context += '\n';
      }

      if (promisesResult.items.length > 0) {
        context += 'OPEN PROMISES:\n';
        promisesResult.items.slice(0, 10).forEach((item: Item) => {
          const person = item.person ? `To ${item.person}: ` : '';
          context += `- ${person}${item.content}\n`;
        });
        context += '\n';
      }

      if (memoriesResult.items.length > 0) {
        context += 'RELEVANT MEMORIES:\n';
        memoriesResult.items.slice(0, 10).forEach((item: Item) => {
          context += `- ${item.content}\n`;
        });
        context += '\n';
      }

      // Step 4: Create system prompt
      const systemPrompt = `You are Lighthaus, Wolf's personal AI assistant and second brain.
Wolf has ADHD, so keep responses concise and actionable with bullet points.

Your user's name is Wolf (not Brian or any other name).

You have access to Wolf's brain data below. Use this context to answer questions accurately.
If you don't have relevant information in the context, say so clearly.

${context || 'No relevant data found in brain.'}

When answering:
- Be direct and helpful
- Reference specific items from the context when relevant
- If asked about tasks/promises, check the context first
- For follow-up actions, be specific about what needs to be done`;

      // Step 5: Call Claude with context
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1500,
          system: systemPrompt,
          messages: [{ role: 'user', content: question }]
        })
      });

      const data = await response.json() as ClaudeResponse;

      if (!response.ok) {
        return { success: false, error: data.error?.message || 'API error' };
      }

      console.log(`[chat] Response generated (${relevantItems.length} items in context)`);

      return {
        success: true,
        response: data.content?.[0]?.text || '',
        sources: relevantItems.slice(0, 5), // Return top sources
        usage: data.usage
      };

    } catch (error: any) {
      console.error('[chat] Ask Lighthaus error:', error);
      return { success: false, error: error.message };
    }
  });
}
