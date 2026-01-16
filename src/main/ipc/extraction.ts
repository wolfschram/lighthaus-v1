// Extraction IPC Handler - AI-Powered Extraction
// ALL DATA GOES TO SUPABASE - No local storage
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, ExtractedItem, ExtractionResult, Item } from '../../shared/types';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
// pdf-parse v1 - works in Node.js without DOM dependencies
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse');
// mammoth for Word documents
// eslint-disable-next-line @typescript-eslint/no-var-requires
const mammoth = require('mammoth');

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
    console.error('[extraction] Embedding generation failed:', error);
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
    // Generate embedding for semantic search
    const embedding = await generateEmbedding(item.content || '', openaiKey);

    const { error } = await supabase.from('items').insert({
      content: item.content,
      type: item.type,
      status: 'active',
      source: item.source || 'import',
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
      console.error('[extraction] Supabase insert error:', error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[extraction] Save to Supabase failed:', error);
    return false;
  }
}

// Helper to save person to Supabase
async function savePersonToSupabase(
  supabase: SupabaseClient,
  person: { name: string; context?: string; relationship?: string }
): Promise<void> {
  try {
    // Check if person already exists
    const { data: existing } = await supabase
      .from('people')
      .select('id, mention_count')
      .eq('name', person.name)
      .limit(1);

    if (existing && existing.length > 0) {
      // Update existing person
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
      // Insert new person
      await supabase.from('people').insert({
        name: person.name,
        context: person.context,
        relationship: person.relationship,
        mention_count: 1,
        created_at: new Date().toISOString()
      });
    }
  } catch (error) {
    console.error('[extraction] Save person to Supabase failed:', error);
  }
}

interface ClaudeResponse {
  content?: Array<{ text?: string }>;
}

// ============================================
// FULL DOCUMENT CONTEXT STORAGE
// Saves entire documents as searchable chunks
// ============================================

// Chunk size for embeddings (OpenAI text-embedding-3-small has ~8000 token limit)
// Using ~6000 chars to be safe with overhead
const CHUNK_SIZE = 6000;
const CHUNK_OVERLAP = 500;

/**
 * Split text into overlapping chunks for embedding
 * This ensures full document context is searchable
 */
function chunkText(text: string, chunkSize = CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    start = end - overlap;
    if (start + overlap >= text.length) break;
  }

  return chunks;
}

/**
 * Save full document as searchable context chunks
 * This preserves the COMPLETE document for semantic search
 */
async function saveDocumentAsContext(
  supabase: SupabaseClient,
  documentText: string,
  sourceName: string,
  openaiKey: string,
  fileType?: string
): Promise<number> {
  const chunks = chunkText(documentText);
  let savedCount = 0;

  console.log(`[extraction] Saving document "${sourceName}" as ${chunks.length} context chunk(s)`);

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const embedding = await generateEmbedding(chunk, openaiKey);

    const { error } = await supabase.from('items').insert({
      content: chunk,
      type: 'context',
      status: 'active',
      source: 'import',
      confidence: 100,
      priority: 'medium',
      review_needed: false,
      metadata: {
        source_document: sourceName,
        file_type: fileType,
        chunk_index: i,
        total_chunks: chunks.length,
        is_full_document: true
      },
      embedding: embedding,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });

    if (!error) {
      savedCount++;
    } else {
      console.error(`[extraction] Failed to save chunk ${i}:`, error.message);
    }
  }

  console.log(`[extraction] Saved ${savedCount}/${chunks.length} context chunks to Supabase`);
  return savedCount;
}

// ============================================
// EXTRACTION PROMPTS
// ============================================

const EXTRACTION_SYSTEM_PROMPT = `You are Lighthaus, extracting structured data from transcripts for ADHD users.
The content may be in ENGLISH, GERMAN, or a mix of both languages. Process all content regardless of language.

EXTRACT with confidence scores (0-100):
- TASK: Action items
  - English: "I need to", "I should", "I have to"
  - German: "Ich muss", "Ich sollte", "Ich werde"
  → confidence based on clarity

- PROMISE: Commitments to others
  - English: "I'll send you", "by Friday", "I promise"
  - German: "Ich schicke dir", "bis Freitag", "Ich verspreche"
  → include person + deadline

- IDEA: Insights and thoughts
  - English: "what if we", "I just realized"
  - German: "was wenn wir", "mir ist aufgefallen"

- MEMORY: Facts about people/things
  - English: "their birthday is", "they mentioned"
  - German: "sein Geburtstag ist", "sie hat erwähnt"
  → person + context

- NOTE: Worth keeping but doesn't fit above

CONFIDENCE: 90-100% clear intent, 70-89% likely but ambiguous, 50-69% uncertain, <50% skip

IMPORTANT: Keep extracted content in its ORIGINAL LANGUAGE. Do not translate.

Return JSON only:
{
  "items": [{"type": "task|promise|idea|memory|note", "content": "...", "confidence": 85, "person": "name or null", "deadline": "YYYY-MM-DD or null", "priority": "high|medium|low"}],
  "people": [{"name": "...", "context": "...", "relationship": "..."}],
  "summary": "One sentence (in the dominant language)"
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

  // Image/file import handler - ALL SAVES GO TO SUPABASE
  ipcMain.handle('extraction-import-file', async (_, fileData: { data: string; mimeType: string; name: string }) => {
    const apiKey = config.claudeKey;
    const openaiKey = config.openaiKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured', savedCount: 0 };
    }
    if (!openaiKey) {
      return { success: false, error: 'OpenAI API key not configured (needed for embeddings)', savedCount: 0 };
    }

    // Create Supabase client
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

    console.log(`[extraction] Importing file: ${fileData.name} (${fileData.mimeType})`);

    try {
      // Handle Word documents (.docx)
      if (fileData.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          fileData.mimeType === 'application/msword' ||
          fileData.name.endsWith('.docx') ||
          fileData.name.endsWith('.doc')) {
        console.log(`[extraction] Processing Word document: ${fileData.name}`);

        try {
          const buffer = Buffer.from(fileData.data, 'base64');
          const result = await mammoth.extractRawText({ buffer });
          const docText = result.value;

          if (!docText || docText.trim().length < 20) {
            return {
              success: false,
              error: 'Word document contains no extractable text.',
              savedCount: 0
            };
          }

          console.log(`[extraction] Extracted ${docText.length} chars from Word doc, processing...`);

          // STEP 1: Save the FULL document as searchable context chunks
          const contextChunks = await saveDocumentAsContext(supabase, docText, fileData.name, openaiKey, 'word');

          // STEP 2: Also extract specific memories/items for quick reference
          const extractResult = await extractFromDocument(docText, apiKey);
          let extractedCount = 0;

          for (const extractedItem of extractResult.items) {
            if (extractedItem.confidence >= 50) {
              const item: Partial<Item> = {
                content: extractedItem.content,
                type: extractedItem.type,
                source: 'import',
                confidence: extractedItem.confidence,
                priority: extractedItem.priority,
                person: extractedItem.person || undefined,
                review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
                metadata: { source_file: fileData.name, file_type: 'word' }
              };

              const saved = await saveItemToSupabase(supabase, item, openaiKey);
              if (saved) extractedCount++;
            }
          }

          for (const person of extractResult.people) {
            await savePersonToSupabase(supabase, person);
          }

          const totalSaved = contextChunks + extractedCount;
          console.log(`[extraction] Word doc import complete: ${contextChunks} context chunks + ${extractedCount} extracted items = ${totalSaved} total`);
          mainWindow.webContents.send('extraction-complete', { savedCount: totalSaved, items: extractResult.items, summary: extractResult.summary, contextChunks });
          mainWindow.webContents.send('brain-updated', { type: 'import', count: totalSaved });

          return {
            success: true,
            savedCount: totalSaved,
            contextChunks,
            extractedItems: extractedCount,
            description: `Saved full document (${contextChunks} chunks) + ${extractedCount} extracted items: ${extractResult.summary}`
          };
        } catch (wordError: any) {
          console.error('[extraction] Word document parsing failed:', wordError);
          return { success: false, error: `Word document parsing failed: ${wordError.message}`, savedCount: 0 };
        }
      }

      // Handle images
      if (fileData.mimeType.startsWith('image/')) {
        const result = await extractFromImage(fileData.data, fileData.mimeType, apiKey);
        let savedCount = 0;

        for (const extractedItem of result.items) {
          if (extractedItem.confidence >= 50) {
            const item: Partial<Item> = {
              content: extractedItem.content,
              type: extractedItem.type,
              source: 'import',
              confidence: extractedItem.confidence,
              priority: extractedItem.priority,
              person: extractedItem.person || undefined,
              review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
              metadata: { source_file: fileData.name, file_type: 'image' }
            };

            const saved = await saveItemToSupabase(supabase, item, openaiKey);
            if (saved) savedCount++;
          }
        }

        for (const person of result.people) {
          await savePersonToSupabase(supabase, person);
        }

        console.log(`[extraction] Image import complete: ${savedCount} items saved to Supabase`);
        mainWindow.webContents.send('extraction-complete', {
          savedCount,
          items: result.items,
          summary: result.description,
          text_found: result.text_found
        });
        mainWindow.webContents.send('brain-updated', { type: 'import', count: savedCount });

        return {
          success: true,
          savedCount,
          description: result.description,
          text_found: result.text_found
        };
      }

      // Handle PDFs - extract text with pdf-parse then process - SAVE TO SUPABASE
      if (fileData.mimeType === 'application/pdf') {
        console.log(`[extraction] Processing PDF: ${fileData.name}`);

        try {
          // Convert base64 to buffer
          const pdfBuffer = Buffer.from(fileData.data, 'base64');

          // Extract text from PDF using pdf-parse v1 API
          const pdfData = await pdfParse(pdfBuffer);
          const pdfText = pdfData.text;
          const numPages = pdfData.numpages || 1;

          if (!pdfText || pdfText.trim().length < 20) {
            return {
              success: false,
              error: 'PDF contains no extractable text. Try an image-based PDF scanner.',
              savedCount: 0
            };
          }

          console.log(`[extraction] Extracted ${pdfText.length} chars from PDF, processing...`);

          // STEP 1: Save the FULL PDF text as searchable context chunks
          const contextChunks = await saveDocumentAsContext(supabase, pdfText, fileData.name, openaiKey, 'pdf');

          // STEP 2: Also extract specific memories/items for quick reference
          const result = await extractFromDocument(pdfText, apiKey);
          let extractedCount = 0;

          for (const extractedItem of result.items) {
            if (extractedItem.confidence >= 50) {
              const item: Partial<Item> = {
                content: extractedItem.content,
                type: extractedItem.type,
                source: 'import',
                confidence: extractedItem.confidence,
                priority: extractedItem.priority,
                person: extractedItem.person || undefined,
                review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
                metadata: { source_file: fileData.name, file_type: 'pdf', pages: numPages }
              };

              const saved = await saveItemToSupabase(supabase, item, openaiKey);
              if (saved) extractedCount++;
            }
          }

          for (const person of result.people) {
            await savePersonToSupabase(supabase, person);
          }

          const totalSaved = contextChunks + extractedCount;
          console.log(`[extraction] PDF import complete: ${contextChunks} context chunks + ${extractedCount} extracted items = ${totalSaved} total`);
          mainWindow.webContents.send('extraction-complete', {
            savedCount: totalSaved,
            items: result.items,
            summary: result.summary,
            contextChunks
          });
          mainWindow.webContents.send('brain-updated', { type: 'import', count: totalSaved });

          return {
            success: true,
            savedCount: totalSaved,
            contextChunks,
            extractedItems: extractedCount,
            description: `Saved full PDF (${numPages} pages, ${contextChunks} chunks) + ${extractedCount} extracted items: ${result.summary}`
          };

        } catch (pdfError: any) {
          console.error('[extraction] PDF parsing failed:', pdfError);
          return {
            success: false,
            error: `PDF parsing failed: ${pdfError.message}`,
            savedCount: 0
          };
        }
      }

      return { success: false, error: `Unsupported file type: ${fileData.mimeType}`, savedCount: 0 };

    } catch (error: any) {
      console.error('[extraction] File import failed:', error);
      return { success: false, error: error.message, savedCount: 0 };
    }
  });

  // Document import handler - process uploaded documents into memories - ALL SAVES GO TO SUPABASE
  ipcMain.handle('extraction-import-document', async (_, text: string, sourceName?: string) => {
    if (!text || text.trim().length < 20) {
      return { success: false, error: 'Document too short', savedCount: 0 };
    }

    const apiKey = config.claudeKey;
    const openaiKey = config.openaiKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured', savedCount: 0 };
    }
    if (!openaiKey) {
      return { success: false, error: 'OpenAI API key not configured (needed for embeddings)', savedCount: 0 };
    }

    // Create Supabase client
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

    console.log(`[extraction] Importing document: ${sourceName || 'unnamed'} (${text.length} chars)`);

    try {
      // STEP 1: Save the FULL document as searchable context chunks
      const contextChunks = await saveDocumentAsContext(supabase, text, sourceName || 'unnamed', openaiKey, 'text');

      // STEP 2: Also extract specific memories/items for quick reference
      const result = await extractFromDocument(text, apiKey);
      let extractedCount = 0;

      for (const extractedItem of result.items) {
        if (extractedItem.confidence >= 50) {
          const item: Partial<Item> = {
            content: extractedItem.content,
            type: extractedItem.type,
            source: 'import',
            confidence: extractedItem.confidence,
            priority: extractedItem.priority,
            person: extractedItem.person || undefined,
            review_needed: extractedItem.confidence >= 50 && extractedItem.confidence < 90,
            metadata: { source_document: sourceName }
          };

          const saved = await saveItemToSupabase(supabase, item, openaiKey);
          if (saved) extractedCount++;
        }
      }

      for (const person of result.people) {
        await savePersonToSupabase(supabase, person);
      }

      const totalSaved = contextChunks + extractedCount;
      console.log(`[extraction] Document import complete: ${contextChunks} context chunks + ${extractedCount} extracted items = ${totalSaved} total`);
      mainWindow.webContents.send('extraction-complete', { savedCount: totalSaved, items: result.items, summary: result.summary, contextChunks });
      mainWindow.webContents.send('brain-updated', { type: 'import', count: totalSaved });
      return { success: true, savedCount: totalSaved, contextChunks, extractedItems: extractedCount, summary: result.summary };

    } catch (error: any) {
      console.error('[extraction] Document import failed:', error);
      return { success: false, error: error.message, savedCount: 0 };
    }
  });

  // Extract and save from recording transcripts - ALL SAVES GO TO SUPABASE
  ipcMain.handle('extraction-extract-and-save', async (_, text: string, recordingId?: string) => {
    if (!text || text.trim().length < 10) {
      return { success: false, error: 'Text too short', savedCount: 0 };
    }

    const apiKey = config.claudeKey;
    const openaiKey = config.openaiKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured', savedCount: 0 };
    }
    if (!openaiKey) {
      return { success: false, error: 'OpenAI API key not configured (needed for embeddings)', savedCount: 0 };
    }

    // Create Supabase client
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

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

          const saved = await saveItemToSupabase(supabase, item, openaiKey);
          if (saved) savedCount++;
        }
      }

      for (const person of result.people) {
        await savePersonToSupabase(supabase, person);
      }

      console.log(`[extraction] Recording extraction complete: ${savedCount} items saved to Supabase`);
      mainWindow.webContents.send('extraction-complete', { savedCount, items: result.items });
      mainWindow.webContents.send('brain-updated', { type: 'recording', count: savedCount });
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

// Document import - extracts memories/facts from uploaded documents
const DOCUMENT_EXTRACTION_PROMPT = `You are Lighthaus, extracting knowledge from a document to build Wolf's memory bank.
The document may be in ENGLISH, GERMAN, or a mix of both languages. Process all content regardless of language.

This is NOT a meeting transcript. Extract MEMORIES (facts to remember) from this document.

For each piece of useful information, extract as a MEMORY with confidence:
- 90-100%: Clear, specific fact (Klare, spezifische Fakten)
- 70-89%: Useful context but less specific (Nützlicher Kontext)
- <70%: Skip unless very relevant

IMPORTANT: Keep extracted content in its ORIGINAL LANGUAGE. Do not translate.

Return JSON only:
{
  "items": [{"type": "memory", "content": "...", "confidence": 90, "person": "name if relevant", "priority": "high|medium|low"}],
  "people": [{"name": "...", "context": "...", "relationship": "..."}],
  "summary": "One sentence describing what this document is about (in the document's language)"
}`;

export async function extractFromDocument(text: string, apiKey: string): Promise<ExtractionResult> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4000,
      system: DOCUMENT_EXTRACTION_PROMPT,
      messages: [{ role: 'user', content: `Extract memories from this document:\n\n${text}` }]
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
      type: item.type || 'memory',
      content: item.content || '',
      confidence: Math.min(100, Math.max(0, item.confidence || 70)),
      person: item.person,
      deadline: null,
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

// Image/Vision extraction - analyze images with Claude Vision
const IMAGE_EXTRACTION_PROMPT = `You are Lighthaus analyzing an image for Wolf's memory bank.
Text in the image may be in ENGLISH, GERMAN, or both languages.

Describe what you see in the image, then extract any useful MEMORIES or information:
- Text content (OCR) - preserve in original language
- People shown and context (Personen und Kontext)
- Key information (dates, names, locations / Datum, Namen, Orte)
- Action items or tasks visible (Aufgaben)
- Any relevant facts to remember (Fakten)

IMPORTANT: Keep extracted content in its ORIGINAL LANGUAGE. Do not translate.

Return JSON only:
{
  "description": "Brief description of what this image shows (in any language)",
  "items": [{"type": "memory", "content": "...", "confidence": 90, "person": "name if relevant", "priority": "high|medium|low"}],
  "people": [{"name": "...", "context": "...", "relationship": "..."}],
  "text_found": "Any text extracted from the image (in original language)"
}`;

export async function extractFromImage(imageBase64: string, mimeType: string, apiKey: string): Promise<ExtractionResult & { description?: string; text_found?: string }> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4000,
      system: IMAGE_EXTRACTION_PROMPT,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mimeType,
              data: imageBase64
            }
          },
          {
            type: 'text',
            text: 'Analyze this image and extract memories/information for my brain.'
          }
        ]
      }]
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
      type: item.type || 'memory',
      content: item.content || '',
      confidence: Math.min(100, Math.max(0, item.confidence || 70)),
      person: item.person,
      deadline: null,
      priority: item.priority || 'medium',
    })),
    people: (extracted.people || []).map((p: any) => ({
      name: p.name || '',
      context: p.context,
      relationship: p.relationship,
    })),
    summary: extracted.description || '',
    description: extracted.description,
    text_found: extracted.text_found
  };
}

export { EXTRACTION_SYSTEM_PROMPT };
