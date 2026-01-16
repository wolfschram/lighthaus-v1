// ============================================
// LIGHTHAUS V1 - INFINITE LOOP MODE
// Real-time chunked transcription with Supabase streaming
// Now with VAD-based smart chunking for natural speech boundaries
// ============================================

import { ipcMain, BrowserWindow } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { LighthausConfig } from '../../shared/types';
import { transcribeWithWhisper } from './transcription';
import { analyzeAudioForSpeech, VADResult } from '../services/vad';

// ============================================
// STATE
// ============================================
let isInfiniteLoopActive = false;
let currentChunkPath: string | null = null;
let recordingProcess: ChildProcess | null = null;
let chunkNumber = 0;
let sessionId: string | null = null;
let chunkInterval: NodeJS.Timeout | null = null;
let sessionStartTime: number | null = null;
let vadCheckInterval: NodeJS.Timeout | null = null;
let chunkStartTime: number = 0;

// ============================================
// VAD-BASED SMART CHUNKING SETTINGS
// ============================================
// Base chunk duration - we'll extend if speech is still active
const BASE_CHUNK_DURATION_MS = 5000; // 5 seconds minimum
const MAX_CHUNK_DURATION_MS = 20000; // 20 seconds maximum (don't let chunks get too long)
const VAD_CHECK_INTERVAL_MS = 1000; // Check for silence every second
const MIN_SILENCE_FOR_BREAK_MS = 500; // Need at least 500ms of silence to consider it a break
const MIN_CHUNK_SIZE = 4000; // Minimum file size to process (bytes)

// ============================================
// SENTENCE BUFFERING
// Buffer partial transcripts and only emit complete sentences
// ============================================
let transcriptBuffer = ''; // Accumulates partial sentences
let bufferStartTime: string | null = null; // When buffer started accumulating
const MAX_BUFFER_AGE_MS = 30000; // Force flush after 30 seconds even if incomplete
const SENTENCE_ENDINGS = /[.!?]\s*$/; // Patterns that indicate sentence end

// ============================================
// HANDLERS
// ============================================

export function registerInfiniteLoopHandlers(
  mainWindow: BrowserWindow,
  dataFolder: string,
  config: LighthausConfig
): void {
  const binaryPath = getBinaryPath();

  /**
   * Start infinite loop mode
   */
  ipcMain.handle('infinite-loop-start', async () => {
    if (isInfiniteLoopActive) {
      return { success: false, error: 'Infinite loop already active' };
    }

    // Generate session ID for this recording session
    sessionId = new Date().toISOString().replace(/[:.]/g, '-');
    sessionStartTime = Date.now();
    chunkNumber = 0;

    // Reset sentence buffer for new session
    transcriptBuffer = '';
    bufferStartTime = null;

    console.log(`[infinite-loop] Starting session: ${sessionId}`);

    try {
      // Start the first chunk
      await startNewChunk(mainWindow, dataFolder, binaryPath, config);

      // Set up VAD-based smart chunking
      // Instead of fixed intervals, we check periodically if it's a good time to rotate
      vadCheckInterval = setInterval(async () => {
        if (!isInfiniteLoopActive || !currentChunkPath) return;
        await checkAndMaybeRotate(mainWindow, dataFolder, binaryPath, config);
      }, VAD_CHECK_INTERVAL_MS);

      isInfiniteLoopActive = true;
      mainWindow.webContents.send('infinite-loop-started', { sessionId });

      return { success: true, sessionId };
    } catch (error: any) {
      console.error('[infinite-loop] Failed to start:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * Stop infinite loop mode
   */
  ipcMain.handle('infinite-loop-stop', async () => {
    if (!isInfiniteLoopActive) {
      return { success: false, error: 'Infinite loop not active' };
    }

    console.log(`[infinite-loop] Stopping session: ${sessionId}`);

    // Clear the VAD check interval
    if (vadCheckInterval) {
      clearInterval(vadCheckInterval);
      vadCheckInterval = null;
    }

    // Clear the rotation interval (legacy, but keep for safety)
    if (chunkInterval) {
      clearInterval(chunkInterval);
      chunkInterval = null;
    }

    // Stop current recording
    if (recordingProcess) {
      spawn(binaryPath, ['stop']);
      recordingProcess = null;
    }

    // Process the final chunk
    if (currentChunkPath && fs.existsSync(currentChunkPath)) {
      await processChunk(currentChunkPath, mainWindow, config, true);
    }

    const finalSessionId = sessionId;
    const totalDuration = sessionStartTime ? Math.floor((Date.now() - sessionStartTime) / 1000) : 0;

    // Reset state
    isInfiniteLoopActive = false;
    currentChunkPath = null;
    sessionId = null;
    chunkNumber = 0;
    sessionStartTime = null;

    mainWindow.webContents.send('infinite-loop-stopped', {
      sessionId: finalSessionId,
      totalChunks: chunkNumber,
      totalDuration
    });

    return { success: true, sessionId: finalSessionId, totalChunks: chunkNumber, totalDuration };
  });

  /**
   * Get infinite loop status
   */
  ipcMain.handle('infinite-loop-status', async () => {
    return {
      isActive: isInfiniteLoopActive,
      sessionId,
      chunkNumber,
      elapsedSeconds: sessionStartTime ? Math.floor((Date.now() - sessionStartTime) / 1000) : 0
    };
  });
}

// ============================================
// CHUNK MANAGEMENT
// ============================================

async function startNewChunk(
  mainWindow: BrowserWindow,
  dataFolder: string,
  binaryPath: string,
  config: LighthausConfig
): Promise<void> {
  // Generate chunk path
  const chunkPath = generateChunkPath(dataFolder, sessionId!, chunkNumber);

  // Ensure directory exists
  const dir = path.dirname(chunkPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  console.log(`[infinite-loop] Starting chunk ${chunkNumber}: ${chunkPath}`);

  // Spawn the Swift binary for this chunk
  recordingProcess = spawn(binaryPath, ['start', '--output', chunkPath]);

  recordingProcess.stdout?.on('data', (data) => {
    console.log(`[lighthaus-capture]: ${data.toString().trim()}`);
  });

  recordingProcess.stderr?.on('data', (data) => {
    console.log(`[lighthaus-capture err]: ${data.toString().trim()}`);
  });

  recordingProcess.on('error', (err) => {
    console.error('[infinite-loop] Recording error:', err);
  });

  currentChunkPath = chunkPath;
  chunkStartTime = Date.now(); // Track when this chunk started
  isInfiniteLoopActive = true;
}

/**
 * VAD-based smart chunk rotation
 * Checks if we've recorded enough audio AND if there's a natural break (silence)
 */
async function checkAndMaybeRotate(
  mainWindow: BrowserWindow,
  dataFolder: string,
  binaryPath: string,
  config: LighthausConfig
): Promise<void> {
  if (!isInfiniteLoopActive || !currentChunkPath) return;

  const chunkDuration = Date.now() - chunkStartTime;

  // Haven't recorded enough yet - wait for minimum duration
  if (chunkDuration < BASE_CHUNK_DURATION_MS) {
    return;
  }

  // Force rotation if we've hit max duration (don't let chunks get too long)
  if (chunkDuration >= MAX_CHUNK_DURATION_MS) {
    console.log(`[infinite-loop] Max duration reached (${(chunkDuration/1000).toFixed(1)}s), forcing rotation`);
    await rotateChunk(mainWindow, dataFolder, binaryPath, config);
    return;
  }

  // Check if the current audio file has silence at the end (natural break point)
  try {
    // Only check if file exists and has some content
    if (!fs.existsSync(currentChunkPath)) return;

    const stats = fs.statSync(currentChunkPath);
    if (stats.size < MIN_CHUNK_SIZE) return;

    // Use VAD to check for natural break
    const vadResult = await analyzeAudioForSpeech(currentChunkPath);

    if (vadResult.silenceAtEnd && vadResult.silenceDurationMs >= MIN_SILENCE_FOR_BREAK_MS) {
      console.log(`[infinite-loop] Natural break detected (${vadResult.silenceDurationMs.toFixed(0)}ms silence), rotating at ${(chunkDuration/1000).toFixed(1)}s`);
      await rotateChunk(mainWindow, dataFolder, binaryPath, config);
    } else if (vadResult.hasSpeech) {
      // Speech is ongoing - wait for a pause
      console.log(`[infinite-loop] Speech ongoing, waiting for natural break...`);
    }
  } catch (error: any) {
    // VAD analysis failed - fall back to time-based rotation after base duration
    console.log(`[infinite-loop] VAD check failed, using time-based rotation: ${error.message}`);
    if (chunkDuration >= BASE_CHUNK_DURATION_MS * 2) {
      await rotateChunk(mainWindow, dataFolder, binaryPath, config);
    }
  }
}

async function rotateChunk(
  mainWindow: BrowserWindow,
  dataFolder: string,
  binaryPath: string,
  config: LighthausConfig
): Promise<void> {
  if (!isInfiniteLoopActive) return;

  const previousChunkPath = currentChunkPath;
  const previousChunkNumber = chunkNumber;

  // Increment chunk number
  chunkNumber++;

  // Stop current recording
  console.log(`[infinite-loop] Rotating: stopping chunk ${previousChunkNumber}`);
  spawn(binaryPath, ['stop']);

  // Start new chunk immediately (don't wait for processing)
  await startNewChunk(mainWindow, dataFolder, binaryPath, config);

  // Process previous chunk in background
  if (previousChunkPath) {
    setImmediate(async () => {
      // Wait for file to stabilize
      await waitForFileStable(previousChunkPath, 3000);
      await processChunk(previousChunkPath, mainWindow, config, false);
    });
  }
}

async function processChunk(
  chunkPath: string,
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  isFinalChunk: boolean
): Promise<void> {
  try {
    // Check if file exists and has content
    if (!fs.existsSync(chunkPath)) {
      console.log(`[infinite-loop] Chunk not found: ${chunkPath}`);
      return;
    }

    const stats = fs.statSync(chunkPath);
    if (stats.size < MIN_CHUNK_SIZE) {
      console.log(`[infinite-loop] Chunk too small (${stats.size} bytes), skipping`);
      return;
    }

    console.log(`[infinite-loop] Processing chunk: ${chunkPath} (${stats.size} bytes)`);

    // Transcribe with Whisper
    const transcribeResult = await transcribeWithWhisper(chunkPath, config.openaiKey || '');

    if (!transcribeResult.success || !transcribeResult.transcript) {
      console.log(`[infinite-loop] Transcription failed for chunk: ${transcribeResult.error}`);
      return;
    }

    const transcript = transcribeResult.transcript.trim();
    if (!transcript || transcript.length < 5) {
      console.log(`[infinite-loop] Empty or minimal transcript, skipping`);
      return;
    }

    // Filter out Whisper hallucinations (common when there's silence/noise)
    const HALLUCINATION_PATTERNS = [
      /thank you (for watching|so much)/i,
      /subscribe/i,
      /like and comment/i,
      /see you (next time|in the next)/i,
      /bye bye/i,
      /^\.+$/,  // Just dots
      /^[\u0400-\u04FF\u4E00-\u9FFF\u3040-\u309F\u30A0-\u30FF]+$/,  // Non-Latin only (Russian, Chinese, Japanese)
      /добавляйте|подписывайтесь/i,  // Russian spam
      /always be happy/i,
      /untertitel/i,  // German subtitle hallucinations
      /amara\.org/i,  // Subtitle service spam
      /zdf|funk/i,  // German TV hallucinations
      /transcribe accurately/i,  // System prompt leakage
      /original language spo/i,  // System prompt leakage
      /audio may contain/i,  // System prompt leakage
      /fema\.gov/i,  // FEMA hallucination
      /for more information/i,  // Generic filler
      /questions or comments/i,  // Generic filler
      /post them in the comments/i,  // YouTube spam
    ];

    if (HALLUCINATION_PATTERNS.some(pattern => pattern.test(transcript))) {
      console.log(`[infinite-loop] Filtered hallucination: "${transcript.substring(0, 30)}..."`);
      return;
    }

    const timestamp = new Date().toISOString();
    const chunkDuration = transcribeResult.duration || BASE_CHUNK_DURATION_MS / 1000;

    console.log(`[infinite-loop] Transcribed: "${transcript.substring(0, 50)}..."`);

    // Track Whisper usage
    mainWindow.webContents.send('usage-whisper', {
      durationSeconds: chunkDuration,
    });

    // ============================================
    // QUESTION DETECTION - Check BEFORE buffering
    // This ensures questions aren't lost when merged with other text
    // ============================================
    const questionCheck = detectQuestion(transcript);
    if (questionCheck.isQuestion) {
      console.log(`[infinite-loop] Question detected in chunk: "${transcript.substring(0, 50)}..."`);
      // Run context retrieval in background (don't block)
      setImmediate(() => {
        retrieveContextForQuestion(questionCheck.query, config, mainWindow);
      });
    }

    // ============================================
    // SENTENCE-AWARE BUFFERING
    // Accumulate transcript and only emit complete sentences
    // ============================================

    // Add to buffer
    if (!bufferStartTime) {
      bufferStartTime = timestamp;
    }

    // Append with space separator if buffer has content
    if (transcriptBuffer.length > 0 && !transcriptBuffer.endsWith(' ')) {
      transcriptBuffer += ' ';
    }
    transcriptBuffer += transcript;

    // Check if we should emit
    const bufferAge = bufferStartTime ? Date.now() - new Date(bufferStartTime).getTime() : 0;
    const hasCompleteSentence = SENTENCE_ENDINGS.test(transcriptBuffer);
    const shouldFlush = isFinalChunk || hasCompleteSentence || bufferAge > MAX_BUFFER_AGE_MS;

    if (!shouldFlush) {
      console.log(`[infinite-loop] Buffering (${transcriptBuffer.length} chars, waiting for sentence end)...`);
      return; // Keep accumulating
    }

    // Extract complete sentences from buffer
    let textToEmit: string;
    if (hasCompleteSentence && !isFinalChunk) {
      // Find the last sentence ending
      const lastSentenceMatch = transcriptBuffer.match(/^(.*[.!?])\s*(.*)$/s);
      if (lastSentenceMatch && lastSentenceMatch[1]) {
        textToEmit = lastSentenceMatch[1].trim();
        // Keep remainder in buffer for next time
        transcriptBuffer = lastSentenceMatch[2] || '';
        if (transcriptBuffer.length > 0) {
          bufferStartTime = timestamp; // Reset buffer age for remainder
        } else {
          bufferStartTime = null;
        }
      } else {
        textToEmit = transcriptBuffer.trim();
        transcriptBuffer = '';
        bufferStartTime = null;
      }
    } else {
      // Flush everything (final chunk or max age reached)
      textToEmit = transcriptBuffer.trim();
      transcriptBuffer = '';
      bufferStartTime = null;
    }

    if (!textToEmit || textToEmit.length < 5) {
      console.log(`[infinite-loop] Nothing to emit after sentence processing`);
      return;
    }

    console.log(`[infinite-loop] Emitting complete text: "${textToEmit.substring(0, 60)}..."`);

    // Send transcript to renderer (now with complete sentences!)
    mainWindow.webContents.send('transcript-chunk', {
      text: textToEmit,
      timestamp: bufferStartTime || timestamp,
      chunkPath,
      duration: chunkDuration,
      segments: transcribeResult.segments || [],
      isFinalChunk
    });

    // Save to Supabase (via the sync service)
    await saveTranscriptToSupabase(textToEmit, timestamp, chunkPath, chunkDuration, config, mainWindow);

    // Extract items if significant content (optional - can be done less frequently)
    if (textToEmit.length > 50) {
      const items = await extractItemsQuick(textToEmit, config);
      if (items.length > 0) {
        mainWindow.webContents.send('extraction-complete', {
          text: textToEmit,
          items,
          timestamp
        });
      }
    }

    // Note: Question detection now happens BEFORE buffering (see above)
    // to ensure questions in individual chunks are not lost when merged

  } catch (error: any) {
    console.error(`[infinite-loop] Chunk processing error:`, error);
    mainWindow.webContents.send('infinite-loop-error', {
      error: error.message,
      chunkPath
    });
  }
}

// ============================================
// SUPABASE INTEGRATION
// ============================================

async function saveTranscriptToSupabase(
  transcript: string,
  timestamp: string,
  chunkPath: string,
  duration: number,
  config: LighthausConfig,
  mainWindow: BrowserWindow
): Promise<void> {
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    console.log('[infinite-loop] Supabase not configured, skipping cloud save');
    return;
  }

  try {
    // Generate embedding for semantic search
    const embedding = await generateEmbedding(transcript, config.openaiKey || '');

    // Track embedding usage (text-embedding-3-small uses ~1 token per 4 chars)
    const embeddingTokens = Math.ceil(transcript.length / 4);
    mainWindow.webContents.send('usage-embedding', { tokens: embeddingTokens });

    // Save to Supabase items table as a transcript type
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

    const { error } = await supabase.from('items').insert({
      content: transcript,
      type: 'transcript',
      source: 'recording',
      status: 'active',
      confidence: 100,
      metadata: {
        session_id: sessionId,
        chunk_path: chunkPath,
        duration_seconds: duration,
        chunk_number: chunkNumber
      },
      created_at: timestamp,
      embedding: embedding
    });

    if (error) {
      console.error('[infinite-loop] Supabase insert error:', error);
    } else {
      console.log(`[infinite-loop] Saved to Supabase: ${transcript.substring(0, 30)}...`);
      // Notify renderer to refresh stats
      mainWindow.webContents.send('brain-updated', { type: 'transcript', count: 1 });
    }
  } catch (error: any) {
    console.error('[infinite-loop] Supabase save failed:', error);
  }
}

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
    console.error('[infinite-loop] Embedding generation failed:', error);
    return null;
  }
}

// ============================================
// QUICK EXTRACTION (Lightweight)
// ============================================

async function extractItemsQuick(transcript: string, config: LighthausConfig): Promise<any[]> {
  if (!config.claudeKey) return [];

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.claudeKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-20241022', // Use Haiku for speed
        max_tokens: 500,
        system: `Extract ONLY clear tasks, promises, or questions from this transcript. Be very selective - only extract if intent is clear. Return JSON array: [{"type":"task|promise|idea|question","content":"...","confidence":85}]. If nothing clear, return [].`,
        messages: [{ role: 'user', content: transcript }]
      })
    });

    const data = await response.json() as any;
    const text = data.content?.[0]?.text || '[]';
    const match = text.match(/\[[\s\S]*\]/);
    return match ? JSON.parse(match[0]) : [];
  } catch (error) {
    console.error('[infinite-loop] Quick extraction failed:', error);
    return [];
  }
}

// ============================================
// CONTEXT RETRIEVAL (Phase 2)
// Detects questions and retrieves relevant context
// ============================================

// Question patterns that suggest the user is asking about their data
const QUESTION_PATTERNS = [
  /who (am i|is \w+)/i,
  /what('s| is) my/i,
  /what do i/i,
  /where (did|do|is|are)/i,
  /when (did|do|is|was|were)/i,
  /how (many|much|do|did|can)/i,
  /tell me about/i,
  /remind me/i,
  /what tasks/i,
  /what promises/i,
  /do i have any/i,
  /did i (say|mention|promise|commit)/i,
  /\?$/,
];

function detectQuestion(text: string): { isQuestion: boolean; query: string } {
  const cleaned = text.trim();

  // Minimum length for a meaningful question (avoid fragments like "What is my...")
  // A real question should have at least 15 characters
  if (cleaned.length < 15) {
    return { isQuestion: false, query: '' };
  }

  // Check if question ends with incomplete patterns (cut off mid-sentence)
  const incompletePatterns = [
    /\.\.\.$/, // ends with ...
    /\.\.\.\.$/, // ends with ....
    /\bmy\.?$/i, // ends with "my" or "my."
    /\bthe\.?$/i, // ends with "the" or "the."
    /\bwhat\s*$/i, // ends with just "what"
    /\bwhere\s*$/i, // ends with just "where"
    /\bwho\s*$/i, // ends with just "who"
  ];

  if (incompletePatterns.some(pattern => pattern.test(cleaned))) {
    console.log(`[context] Skipping incomplete question: "${cleaned.substring(0, 30)}..."`);
    return { isQuestion: false, query: '' };
  }

  // Check against patterns
  for (const pattern of QUESTION_PATTERNS) {
    if (pattern.test(cleaned)) {
      return { isQuestion: true, query: cleaned };
    }
  }

  return { isQuestion: false, query: '' };
}

async function retrieveContextForQuestion(
  question: string,
  config: LighthausConfig,
  mainWindow: BrowserWindow
): Promise<void> {
  if (!config.supabaseUrl || !config.supabaseAnonKey || !config.openaiKey) {
    console.log('[context] Missing config for context retrieval');
    return;
  }

  console.log(`[context] Detected question: "${question.substring(0, 50)}..."`);

  try {
    // Generate embedding for semantic search
    const embedding = await generateEmbedding(question, config.openaiKey);
    if (!embedding) {
      console.log('[context] Failed to generate embedding');
      return;
    }

    // Vector search in Supabase
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

    console.log(`[context] Searching for context (excluding transcripts)...`);

    // Search for relevant items using pgvector
    // We do multiple searches: prioritize memories/notes, then tasks/promises
    // EXCLUDE TRANSCRIPTS - they contain the user's own questions which creates false matches

    // First: Search for memories specifically (highest priority for personal questions)
    const { data: memoryItems, error: memErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 5,
      filter_type: 'memory',
    });

    if (memErr) {
      console.error('[context] Memory search error:', memErr);
    }

    // Second: Search for notes/context (documents, resume data)
    const { data: noteItems, error: noteErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 5,
      filter_type: 'note',
    });

    if (noteErr) {
      console.error('[context] Note search error:', noteErr);
    }

    // Third: Search for context items (full documents)
    const { data: contextItems, error: ctxErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 5,
      filter_type: 'context',
    });

    if (ctxErr) {
      console.error('[context] Context search error:', ctxErr);
    }

    // Fourth: Search for tasks/ideas (lower priority)
    const { data: taskItems, error: taskErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 3,
      filter_type: 'task',
    });

    // Fifth: Search for ideas
    const { data: ideaItems, error: ideaErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 3,
      filter_type: 'idea',
    });

    // Sixth: Search for promises
    const { data: promiseItems, error: promiseErr } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 3,
      filter_type: 'promise',
    });

    // Combine all results, prioritizing memories and context over tasks
    // Explicitly EXCLUDE transcripts (type='transcript') to avoid matching user's own questions
    const allItems: any[] = [
      ...(memoryItems || []),
      ...(contextItems || []),
      ...(noteItems || []),
      ...(taskItems || []),
      ...(ideaItems || []),
      ...(promiseItems || []),
    ];

    // Remove duplicates by id
    const seenIds = new Set<string>();
    const relevantItems = allItems.filter((item: any) => {
      if (seenIds.has(item.id)) return false;
      seenIds.add(item.id);
      return true;
    }).slice(0, 10);

    if (!relevantItems || relevantItems.length === 0) {
      console.log('[context] No relevant items found (excluding transcripts), skipping response');
      return;
    }

    console.log(`[context] Found ${relevantItems.length} relevant items (memories/notes/context/tasks)`);
    relevantItems.forEach((item: any, i: number) => {
      console.log(`[context]   ${i + 1}. [${item.type}] "${item.content?.substring(0, 80)}..." (similarity: ${item.similarity?.toFixed(3) || 'N/A'})`);
    });

    // Generate an answer using Claude with the context
    await generateContextAnswer(question, relevantItems, config, mainWindow);

  } catch (error: any) {
    console.error('[context] Context retrieval failed:', error);
  }
}

async function generateContextAnswer(
  question: string,
  relevantItems: any[],
  config: LighthausConfig,
  mainWindow: BrowserWindow
): Promise<void> {
  if (!config.claudeKey) return;

  try {
    // Build context from relevant items
    let context = '';
    if (relevantItems.length > 0) {
      context = 'RELEVANT INFORMATION FROM YOUR BRAIN:\n';
      relevantItems.forEach((item: any, i: number) => {
        const typeEmoji = item.type === 'task' ? '📋' :
                          item.type === 'promise' ? '🤝' :
                          item.type === 'memory' ? '🧠' :
                          item.type === 'idea' ? '💡' :
                          item.type === 'transcript' ? '🎙️' : '📝';
        context += `${i + 1}. ${typeEmoji} [${(item.type || 'note').toUpperCase()}] ${item.content}`;
        if (item.person) context += ` (Related to: ${item.person})`;
        if (item.deadline) context += ` (Due: ${item.deadline})`;
        context += '\n';
      });
    }

    // Call Claude with Haiku for speed
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.claudeKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-20241022', // Use Haiku for speed
        max_tokens: 150,
        system: `You are Lighthaus, Wolf's memory assistant. Answer using ONLY the context below.

RULES:
1. Be CONCISE - 1 sentence max, no preambles like "Based on..." or "According to..."
2. Use "Wolf" not "Wolfgang" or "you"
3. If question is incomplete/unclear, respond: "..."
4. If no relevant info found, respond: "..."
5. Never apologize, never explain, never make up info
6. Just state facts directly: "Wolf lives in LA" not "You live in Los Angeles"

CONTEXT:
${context || 'None'}`,
        messages: [{ role: 'user', content: question }]
      })
    });

    const data = await response.json() as any;
    const answer = data.content?.[0]?.text || '';

    console.log(`[context] Raw answer from Claude: "${answer}"`);

    // Track Haiku usage
    if (data.usage) {
      mainWindow.webContents.send('usage-claude-haiku', {
        inputTokens: data.usage.input_tokens || 0,
        outputTokens: data.usage.output_tokens || 0,
      });
    }

    // Filter out "no info" type responses and incomplete question responses
    const noInfoPatterns = [
      /no info/i,
      /no data/i,
      /don't have that information/i,
      /not available/i,
      /no stored data/i,
      /cannot find/i,
      /no relevant/i,
      /^\.{2,}$/,  // Just "..." or "...."
      /question was cut off/i,
      /incomplete/i,
      /please complete/i,
      /i apologize/i,
      /could you/i,
    ];

    const isNoInfoResponse = noInfoPatterns.some(pattern => pattern.test(answer)) || answer.trim().length < 5;

    if (answer && !isNoInfoResponse) {
      console.log(`[context] Sending answer to UI: "${answer.substring(0, 50)}..."`);

      // Send the answer back to the renderer
      mainWindow.webContents.send('context-answer', {
        question,
        answer,
        sources: relevantItems.slice(0, 3).map((item: any) => ({
          type: item.type,
          content: item.content?.substring(0, 100)
        })),
        timestamp: new Date().toISOString()
      });
    } else {
      console.log(`[context] Filtered out response: "${answer.substring(0, 50)}..."`);
    }

  } catch (error: any) {
    console.error('[context] Answer generation failed:', error);
  }
}

// ============================================
// HELPER FUNCTIONS
// ============================================

function getBinaryPath(): string {
  const possiblePaths = [
    path.join(__dirname, '..', '..', '..', 'bin', 'lighthaus-capture'),
    path.join(process.resourcesPath || '', 'bin', 'lighthaus-capture'),
    path.join(process.cwd(), 'bin', 'lighthaus-capture'),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  return possiblePaths[0];
}

function generateChunkPath(dataFolder: string, sessionId: string, chunkNum: number): string {
  const chunkStr = String(chunkNum).padStart(4, '0');
  return path.join(dataFolder, 'recordings', 'chunks', sessionId, `chunk-${chunkStr}.wav`);
}

async function waitForFileStable(filePath: string, timeoutMs: number): Promise<boolean> {
  const startTime = Date.now();
  let lastSize = -1;
  let stableCount = 0;

  while (Date.now() - startTime < timeoutMs) {
    try {
      const stats = fs.statSync(filePath);
      if (stats.size === lastSize && stats.size > 0) {
        stableCount++;
        if (stableCount >= 2) return true;
      } else {
        stableCount = 0;
        lastSize = stats.size;
      }
    } catch (e) {
      // File doesn't exist yet
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  return fs.existsSync(filePath);
}

export { isInfiniteLoopActive };
