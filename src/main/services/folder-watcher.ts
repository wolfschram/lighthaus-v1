// Folder Watcher Service - Auto-import files from a watched folder
// ALL DATA SAVES TO SUPABASE - No local storage
import * as fs from 'fs';
import * as path from 'path';
import * as chokidar from 'chokidar';
import { BrowserWindow } from 'electron';
import { LighthausConfig, Item } from '../../shared/types';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { extractFromDocument, extractFromImage } from '../ipc/extraction';

let watcher: chokidar.FSWatcher | null = null;
let mainWindow: BrowserWindow | null = null;
let config: LighthausConfig | null = null;
let watchedFolder: string | null = null;

const SUPPORTED_EXTENSIONS = [
  '.txt', '.md', '.text',
  '.png', '.jpg', '.jpeg', '.gif', '.webp',
  '.json',
  '.pdf',  // PDF documents
  '.rtf',  // Rich text format
  '.doc', '.docx',  // Word documents
  '.xlsx', '.xls', '.csv',  // Excel/spreadsheets
];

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
    console.error('[folder-watcher] Embedding generation failed:', error);
    return null;
  }
}

// Helper to save item to Supabase with embedding
async function saveItemToSupabase(
  supabase: SupabaseClient,
  item: Partial<Item>,
  openaiKey: string
): Promise<boolean> {
  try {
    const embedding = await generateEmbedding(item.content || '', openaiKey);
    const { error } = await supabase.from('items').insert({
      content: item.content,
      type: item.type,
      status: 'active',
      source: item.source || 'auto-import',
      confidence: item.confidence,
      priority: item.priority,
      person: item.person,
      review_needed: item.review_needed,
      metadata: item.metadata,
      embedding: embedding,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
    if (error) {
      console.error('[folder-watcher] Supabase insert error:', error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[folder-watcher] Save to Supabase failed:', error);
    return false;
  }
}

// Helper to save person to Supabase
async function savePersonToSupabase(
  supabase: SupabaseClient,
  person: { name: string; context?: string; relationship?: string }
): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from('people')
      .select('id, mention_count')
      .eq('name', person.name)
      .limit(1);

    if (existing && existing.length > 0) {
      const currentCount = existing[0].mention_count || 1;
      await supabase
        .from('people')
        .update({
          context: person.context,
          relationship: person.relationship,
          last_mentioned: new Date().toISOString(),
          mention_count: currentCount + 1
        })
        .eq('id', existing[0].id);
    } else {
      await supabase.from('people').insert({
        name: person.name,
        context: person.context,
        relationship: person.relationship,
        mention_count: 1,
        created_at: new Date().toISOString()
      });
    }
  } catch (error) {
    console.error('[folder-watcher] Save person to Supabase failed:', error);
  }
}

export function initFolderWatcher(
  window: BrowserWindow,
  appConfig: LighthausConfig,
  folderPath?: string
): void {
  mainWindow = window;
  config = appConfig;

  if (folderPath) {
    startWatching(folderPath);
  }
}

export function startWatching(folderPath: string): { success: boolean; error?: string } {
  // Stop existing watcher
  if (watcher) {
    watcher.close();
    watcher = null;
  }

  // Validate folder exists
  if (!fs.existsSync(folderPath)) {
    console.log(`[folder-watcher] Creating watch folder: ${folderPath}`);
    try {
      fs.mkdirSync(folderPath, { recursive: true });
    } catch (err) {
      console.error('[folder-watcher] Failed to create folder:', err);
      return { success: false, error: 'Failed to create folder' };
    }
  }

  watchedFolder = folderPath;

  // Create watcher
  watcher = chokidar.watch(folderPath, {
    ignored: /(^|[\/\\])\../, // ignore dotfiles
    persistent: true,
    ignoreInitial: true, // Don't process existing files on startup
    awaitWriteFinish: {
      stabilityThreshold: 2000, // Wait 2 seconds after last write
      pollInterval: 100
    }
  });

  watcher.on('add', async (filePath: string) => {
    console.log(`[folder-watcher] New file detected: ${filePath}`);
    await processFile(filePath);
  });

  watcher.on('error', (error: Error) => {
    console.error('[folder-watcher] Error:', error);
  });

  console.log(`[folder-watcher] Watching folder: ${folderPath}`);

  // Notify renderer
  if (mainWindow) {
    mainWindow.webContents.send('folder-watcher-status', {
      watching: true,
      folder: folderPath
    });
  }

  return { success: true };
}

export function stopWatching(): void {
  if (watcher) {
    watcher.close();
    watcher = null;
    watchedFolder = null;
    console.log('[folder-watcher] Stopped watching');

    if (mainWindow) {
      mainWindow.webContents.send('folder-watcher-status', {
        watching: false,
        folder: null
      });
    }
  }
}

export function getWatcherStatus(): { watching: boolean; folder: string | null } {
  return {
    watching: watcher !== null,
    folder: watchedFolder
  };
}

async function processFile(filePath: string): Promise<void> {
  if (!config?.claudeKey || !config?.openaiKey || !config?.supabaseUrl || !config?.supabaseAnonKey) {
    console.log('[folder-watcher] Missing required API keys, skipping');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const fileName = path.basename(filePath);

  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    console.log(`[folder-watcher] Unsupported file type: ${ext}`);
    return;
  }

  // Create Supabase client
  const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

  try {
    // Handle images
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
      await processImageFile(filePath, fileName, supabase);
    }
    // Handle text files
    else if (['.txt', '.md', '.text'].includes(ext)) {
      await processTextFile(filePath, fileName, supabase);
    }
    // Handle JSON files (might be transcript exports)
    else if (ext === '.json') {
      await processJsonFile(filePath, fileName, supabase);
    }
    // Handle PDF files - use Claude Vision to extract text
    else if (ext === '.pdf') {
      await processPdfFile(filePath, fileName, supabase);
    }
    // Handle RTF and Word documents - extract text
    else if (['.rtf', '.doc', '.docx'].includes(ext)) {
      await processDocumentFile(filePath, fileName, supabase);
    }
    // Handle Excel/spreadsheet files
    else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
      await processSpreadsheetFile(filePath, fileName, supabase);
    }

    // Move to processed folder
    await moveToProcessed(filePath);

  } catch (error) {
    console.error('[folder-watcher] Error processing file:', error);
  }
}

async function processTextFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing text file: ${fileName}`);

  const text = fs.readFileSync(filePath, 'utf-8');
  if (text.trim().length < 20) {
    console.log('[folder-watcher] File too short, skipping');
    return;
  }

  const result = await extractFromDocument(text, config!.claudeKey!);
  let savedCount = 0;

  for (const extractedItem of result.items) {
    if (extractedItem.confidence >= 50) {
      const item: Partial<Item> = {
        content: extractedItem.content,
        type: extractedItem.type,
        source: 'auto-import',
        confidence: extractedItem.confidence,
        priority: extractedItem.priority,
        person: extractedItem.person || undefined,
        review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
        metadata: { source_file: fileName, import_method: 'folder-watch' }
      };

      const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
      if (saved) savedCount++;
    }
  }

  for (const person of result.people) {
    await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
  }

  console.log(`[folder-watcher] Imported ${savedCount} items from ${fileName} to Supabase`);

  if (mainWindow) {
    mainWindow.webContents.send('folder-import-complete', {
      fileName,
      savedCount,
      summary: result.summary
    });
    mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount });
  }
}

async function processImageFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing image file: ${fileName}`);

  const data = fs.readFileSync(filePath);
  const base64 = data.toString('base64');

  const ext = path.extname(filePath).toLowerCase();
  const mimeType = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
  }[ext] || 'image/png';

  const result = await extractFromImage(base64, mimeType, config!.claudeKey!);
  let savedCount = 0;

  for (const extractedItem of result.items) {
    if (extractedItem.confidence >= 50) {
      const item: Partial<Item> = {
        content: extractedItem.content,
        type: extractedItem.type,
        source: 'auto-import',
        confidence: extractedItem.confidence,
        priority: extractedItem.priority,
        person: extractedItem.person || undefined,
        review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
        metadata: { source_file: fileName, import_method: 'folder-watch', file_type: 'image' }
      };

      const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
      if (saved) savedCount++;
    }
  }

  for (const person of result.people) {
    await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
  }

  console.log(`[folder-watcher] Imported ${savedCount} items from image ${fileName} to Supabase`);

  if (mainWindow) {
    mainWindow.webContents.send('folder-import-complete', {
      fileName,
      savedCount,
      description: result.description
    });
    mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount });
  }
}

async function processJsonFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing JSON file: ${fileName}`);

  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);

    // Check if this is a Jenny transcripts export
    if (data.transcripts && Array.isArray(data.transcripts)) {
      let savedCount = 0;

      for (const transcript of data.transcripts) {
        if (transcript.content && transcript.content.length >= 20) {
          const result = await extractFromDocument(transcript.content, config!.claudeKey!);

          for (const extractedItem of result.items) {
            if (extractedItem.confidence >= 50) {
              const item: Partial<Item> = {
                content: extractedItem.content,
                type: extractedItem.type,
                source: 'auto-import',
                confidence: extractedItem.confidence,
                priority: extractedItem.priority,
                person: extractedItem.person || undefined,
                review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
                metadata: {
                  source_file: transcript.source_file || fileName,
                  import_method: 'folder-watch',
                  recorded_at: transcript.recorded_at
                }
              };

              const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
              if (saved) savedCount++;
            }
          }

          for (const person of result.people) {
            await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
          }
        }
      }

      console.log(`[folder-watcher] Imported ${savedCount} items from ${data.transcripts.length} transcripts to Supabase`);

      if (mainWindow) {
        mainWindow.webContents.send('folder-import-complete', {
          fileName,
          savedCount,
          summary: `Processed ${data.transcripts.length} transcripts`
        });
        mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount });
      }
    } else {
      // Treat as generic JSON document
      const result = await extractFromDocument(JSON.stringify(data, null, 2), config!.claudeKey!);
      let savedCount = 0;

      for (const extractedItem of result.items) {
        if (extractedItem.confidence >= 50) {
          const item: Partial<Item> = {
            content: extractedItem.content,
            type: extractedItem.type,
            source: 'auto-import',
            confidence: extractedItem.confidence,
            priority: extractedItem.priority,
            person: extractedItem.person || undefined,
            review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
            metadata: { source_file: fileName, import_method: 'folder-watch' }
          };

          const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
          if (saved) savedCount++;
        }
      }

      console.log(`[folder-watcher] Imported ${savedCount} items from JSON ${fileName} to Supabase`);

      if (mainWindow) {
        mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount });
      }
    }

  } catch (error) {
    console.error('[folder-watcher] Error parsing JSON:', error);
  }
}

// Process PDF files using Claude Vision (PDFs can be sent as images to Claude)
async function processPdfFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing PDF file: ${fileName}`);

  try {
    const data = fs.readFileSync(filePath);
    const base64 = data.toString('base64');

    // Send PDF to Claude Vision for text extraction
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config!.claudeKey!,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 4096,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: base64
              }
            },
            {
              type: 'text',
              text: `Extract ALL text content from this PDF document. Return only the extracted text, preserving the structure and formatting as much as possible. Include all sections, headers, bullet points, and paragraphs. This is for Wolf's memory bank - extract everything.`
            }
          ]
        }]
      })
    });

    const result = await response.json() as any;
    const extractedText = result.content?.[0]?.text || '';

    if (extractedText.length < 50) {
      console.log('[folder-watcher] PDF extraction returned too little text, skipping');
      return;
    }

    console.log(`[folder-watcher] Extracted ${extractedText.length} chars from PDF`);

    // Now process the extracted text through document extraction
    const extractionResult = await extractFromDocument(extractedText, config!.claudeKey!);
    let savedCount = 0;

    for (const extractedItem of extractionResult.items) {
      if (extractedItem.confidence >= 50) {
        const item: Partial<Item> = {
          content: extractedItem.content,
          type: extractedItem.type,
          source: 'auto-import',
          confidence: extractedItem.confidence,
          priority: extractedItem.priority,
          person: extractedItem.person || undefined,
          review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
          metadata: { source_file: fileName, import_method: 'folder-watch', file_type: 'pdf' }
        };

        const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
        if (saved) savedCount++;
      }
    }

    // Also save the full document as context for RAG
    const contextItem: Partial<Item> = {
      content: extractedText.substring(0, 10000), // First 10k chars
      type: 'context',
      source: 'auto-import',
      confidence: 100,
      priority: 'medium',
      metadata: { source_file: fileName, import_method: 'folder-watch', file_type: 'pdf', is_full_document: true }
    };
    await saveItemToSupabase(supabase, contextItem, config!.openaiKey!);

    for (const person of extractionResult.people) {
      await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
    }

    console.log(`[folder-watcher] Imported ${savedCount} memories + 1 context from PDF ${fileName} to Supabase`);

    if (mainWindow) {
      mainWindow.webContents.send('folder-import-complete', {
        fileName,
        savedCount: savedCount + 1,
        summary: extractionResult.summary
      });
      mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount + 1 });
    }
  } catch (error) {
    console.error('[folder-watcher] PDF processing failed:', error);
  }
}

// Process RTF and Word documents - extract plain text
async function processDocumentFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing document file: ${fileName}`);

  try {
    const ext = path.extname(filePath).toLowerCase();
    let text = '';

    if (ext === '.rtf') {
      // RTF: Read as text and strip RTF formatting
      const rawContent = fs.readFileSync(filePath, 'utf-8');
      // Basic RTF stripping - remove control words and groups
      text = rawContent
        .replace(/\\[a-z]+\d* ?/gi, ' ')  // Remove RTF control words
        .replace(/[{}]/g, '')              // Remove braces
        .replace(/\\'[0-9a-f]{2}/gi, '')   // Remove hex chars
        .replace(/\s+/g, ' ')              // Normalize whitespace
        .trim();
    } else if (ext === '.doc' || ext === '.docx') {
      // For .doc/.docx, we'll send to Claude Vision which can read these
      const data = fs.readFileSync(filePath);
      const base64 = data.toString('base64');

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config!.claudeKey!,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'document',
                source: {
                  type: 'base64',
                  media_type: ext === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/msword',
                  data: base64
                }
              },
              {
                type: 'text',
                text: `Extract ALL text content from this document. Return only the extracted text.`
              }
            ]
          }]
        })
      });

      const result = await response.json() as any;
      text = result.content?.[0]?.text || '';
    }

    if (text.length < 50) {
      console.log('[folder-watcher] Document extraction returned too little text, skipping');
      return;
    }

    console.log(`[folder-watcher] Extracted ${text.length} chars from document`);

    // Process through document extraction
    const extractionResult = await extractFromDocument(text, config!.claudeKey!);
    let savedCount = 0;

    for (const extractedItem of extractionResult.items) {
      if (extractedItem.confidence >= 50) {
        const item: Partial<Item> = {
          content: extractedItem.content,
          type: extractedItem.type,
          source: 'auto-import',
          confidence: extractedItem.confidence,
          priority: extractedItem.priority,
          person: extractedItem.person || undefined,
          review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
          metadata: { source_file: fileName, import_method: 'folder-watch', file_type: ext.substring(1) }
        };

        const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
        if (saved) savedCount++;
      }
    }

    // Also save as context
    const contextItem: Partial<Item> = {
      content: text.substring(0, 10000),
      type: 'context',
      source: 'auto-import',
      confidence: 100,
      priority: 'medium',
      metadata: { source_file: fileName, import_method: 'folder-watch', file_type: ext.substring(1), is_full_document: true }
    };
    await saveItemToSupabase(supabase, contextItem, config!.openaiKey!);

    for (const person of extractionResult.people) {
      await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
    }

    console.log(`[folder-watcher] Imported ${savedCount} memories + 1 context from ${fileName} to Supabase`);

    if (mainWindow) {
      mainWindow.webContents.send('folder-import-complete', {
        fileName,
        savedCount: savedCount + 1,
        summary: extractionResult.summary
      });
      mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount + 1 });
    }
  } catch (error) {
    console.error('[folder-watcher] Document processing failed:', error);
  }
}

// Process Excel and CSV files
async function processSpreadsheetFile(filePath: string, fileName: string, supabase: SupabaseClient): Promise<void> {
  console.log(`[folder-watcher] Processing spreadsheet file: ${fileName}`);

  try {
    const ext = path.extname(filePath).toLowerCase();
    let text = '';

    if (ext === '.csv') {
      // CSV: Read directly as text
      text = fs.readFileSync(filePath, 'utf-8');
    } else {
      // Excel files: Send to Claude to extract content
      const data = fs.readFileSync(filePath);
      const base64 = data.toString('base64');

      const mimeType = ext === '.xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.ms-excel';

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config!.claudeKey!,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'document',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: base64
                }
              },
              {
                type: 'text',
                text: `Extract ALL data from this spreadsheet. Format as readable text with headers and rows. Include all sheets if there are multiple. This is for Wolf's memory bank.`
              }
            ]
          }]
        })
      });

      const result = await response.json() as any;
      text = result.content?.[0]?.text || '';
    }

    if (text.length < 50) {
      console.log('[folder-watcher] Spreadsheet extraction returned too little text, skipping');
      return;
    }

    console.log(`[folder-watcher] Extracted ${text.length} chars from spreadsheet`);

    // Process through document extraction
    const extractionResult = await extractFromDocument(text, config!.claudeKey!);
    let savedCount = 0;

    for (const extractedItem of extractionResult.items) {
      if (extractedItem.confidence >= 50) {
        const item: Partial<Item> = {
          content: extractedItem.content,
          type: extractedItem.type,
          source: 'auto-import',
          confidence: extractedItem.confidence,
          priority: extractedItem.priority,
          person: extractedItem.person || undefined,
          review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
          metadata: { source_file: fileName, import_method: 'folder-watch', file_type: ext.substring(1) }
        };

        const saved = await saveItemToSupabase(supabase, item, config!.openaiKey!);
        if (saved) savedCount++;
      }
    }

    // Also save as context
    const contextItem: Partial<Item> = {
      content: text.substring(0, 10000),
      type: 'context',
      source: 'auto-import',
      confidence: 100,
      priority: 'medium',
      metadata: { source_file: fileName, import_method: 'folder-watch', file_type: ext.substring(1), is_full_document: true }
    };
    await saveItemToSupabase(supabase, contextItem, config!.openaiKey!);

    for (const person of extractionResult.people) {
      await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
    }

    console.log(`[folder-watcher] Imported ${savedCount} memories + 1 context from ${fileName} to Supabase`);

    if (mainWindow) {
      mainWindow.webContents.send('folder-import-complete', {
        fileName,
        savedCount: savedCount + 1,
        summary: extractionResult.summary
      });
      mainWindow.webContents.send('brain-updated', { type: 'folder-import', count: savedCount + 1 });
    }
  } catch (error) {
    console.error('[folder-watcher] Spreadsheet processing failed:', error);
  }
}

async function moveToProcessed(filePath: string): Promise<void> {
  if (!watchedFolder) {
    console.log('[folder-watcher] No watched folder set, cannot move to processed');
    return;
  }

  const processedFolder = path.join(watchedFolder, 'processed');
  console.log(`[folder-watcher] Moving file to: ${processedFolder}`);

  if (!fs.existsSync(processedFolder)) {
    console.log(`[folder-watcher] Creating processed folder: ${processedFolder}`);
    fs.mkdirSync(processedFolder, { recursive: true });
  }

  const fileName = path.basename(filePath);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const newFileName = `${timestamp}_${fileName}`;
  const newPath = path.join(processedFolder, newFileName);

  try {
    fs.renameSync(filePath, newPath);
    console.log(`[folder-watcher] Moved to processed: ${newPath}`);
  } catch (error) {
    console.error('[folder-watcher] Failed to move file:', error);
  }
}

export function closeFolderWatcher(): void {
  stopWatching();
  mainWindow = null;
  config = null;
}
