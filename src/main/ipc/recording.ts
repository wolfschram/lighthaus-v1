// ============================================
// LIGHTHAUS V1 - RECORDING HANDLER
// Audio Capture via Native Swift Binary
// Supports STEREO: LEFT=Mic, RIGHT=System Audio (for calls)
// ALL DATA SAVES TO SUPABASE - No local storage
// ============================================

import { ipcMain, BrowserWindow } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { transcribeWithWhisper, transcribeWithApple } from './transcription';
import { LighthausConfig, Item, TranscriptSegment } from '../../shared/types';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { diarizeStereoWAV, isStereoWAV, formatDiarizedTranscript, DiarizedSegment } from '../services/stereo-diarization';

// Helper to generate embeddings for Supabase vector search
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
    console.error('[recording] Embedding generation failed:', error);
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
      source: item.source || 'recording',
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
      console.error('[recording] Supabase insert error:', error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[recording] Save to Supabase failed:', error);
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
    console.error('[recording] Save person to Supabase failed:', error);
  }
}

// State
let isRecording = false;
let currentRecordingPath: string | null = null;
let recordingProcess: ChildProcess | null = null;
let recordingStartTime: number | null = null;

// ============================================
// HANDLERS
// ============================================

export function registerRecordingHandlers(
  mainWindow: BrowserWindow,
  dataFolder: string,
  config: LighthausConfig
): void {
  // Use stereo binary if stereoCapture is enabled (for calls)
  const useStereo = config.stereoCapture === true;
  const binaryPath = getBinaryPath(useStereo);
  console.log(`[recording] Mode: ${useStereo ? 'STEREO (mic+system)' : 'MONO (mic only)'}`);

  /**
   * Start recording
   */
  ipcMain.handle('recording-start', async (_, outputPath?: string) => {
    if (isRecording) {
      return { success: false, error: 'Already recording', path: currentRecordingPath };
    }

    // Generate output path if not provided
    const recordingPath = outputPath || generateRecordingPath(dataFolder);
    
    // Ensure directory exists
    const dir = path.dirname(recordingPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    console.log(`[recording] Starting: ${recordingPath}`);
    console.log(`[recording] Using binary: ${binaryPath}`);

    try {
      // Spawn the Swift binary
      recordingProcess = spawn(binaryPath, ['start', '--output', recordingPath]);

      recordingProcess.stdout?.on('data', (data) => {
        console.log(`[lighthaus-capture stdout]: ${data.toString().trim()}`);
      });

      recordingProcess.stderr?.on('data', (data) => {
        console.log(`[lighthaus-capture stderr]: ${data.toString().trim()}`);
      });

      recordingProcess.on('error', (err) => {
        console.error('[recording] Process error:', err);
        isRecording = false;
        mainWindow.webContents.send('recording-stopped', { error: err.message });
      });

      recordingProcess.on('close', (code, signal) => {
        console.log(`[recording] Process exited: code=${code}, signal=${signal}`);
      });

      isRecording = true;
      currentRecordingPath = recordingPath;
      recordingStartTime = Date.now();

      // Notify renderer
      mainWindow.webContents.send('recording-started', { path: recordingPath });

      return { success: true, path: recordingPath };

    } catch (error: any) {
      console.error('[recording] Failed to start:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * Stop recording - Returns IMMEDIATELY, processes in background
   */
  ipcMain.handle('recording-stop', async () => {
    // Prevent multiple stop calls
    if (!isRecording) {
      console.log('[recording] Stop called but not recording, ignoring');
      return { success: false, error: 'Not recording' };
    }

    // Capture state immediately
    const finalPath = currentRecordingPath;
    const duration = recordingStartTime ? Math.floor((Date.now() - recordingStartTime) / 1000) : 0;

    // Reset state IMMEDIATELY so UI can respond
    isRecording = false;
    currentRecordingPath = null;
    recordingStartTime = null;
    recordingProcess = null;

    if (!finalPath) {
      return { success: false, error: 'No recording path' };
    }

    console.log(`[recording] Stopping: ${finalPath}`);

    // Send stop command to binary
    spawn(binaryPath, ['stop']);

    // IMMEDIATELY notify UI that recording stopped (don't wait for processing)
    mainWindow.webContents.send('recording-stopped', {
      path: finalPath,
      duration,
      processing: true  // Let UI know processing will happen
    });

    // Return immediately to UI - processing happens in background
    // This makes the stop feel instant
    const result = { success: true, path: finalPath, duration };

    // Background processing (non-blocking)
    setImmediate(async () => {
      try {
        console.log('[recording] Background: Waiting for file to stabilize...');
        await waitForFileStableSimpleSimple(finalPath, 15000, 500);
        await new Promise(resolve => setTimeout(resolve, 500));

        if (fs.existsSync(finalPath)) {
          const stats = fs.statSync(finalPath);
          console.log(`[recording] Background: File ready. Size: ${stats.size} bytes`);

          if (stats.size > 1000) {
            processRecording(finalPath, mainWindow, config).catch(err => {
              console.error('[recording] Auto-process failed:', err);
              mainWindow.webContents.send('recording-process-failed', {
                path: finalPath,
                error: err.message
              });
            });
          } else {
            console.log('[recording] File too small, skipping processing');
            mainWindow.webContents.send('recording-process-failed', {
              path: finalPath,
              error: 'Recording too short'
            });
          }
        } else {
          console.log('[recording] File not created');
          mainWindow.webContents.send('recording-process-failed', {
            path: finalPath,
            error: 'Recording file not created'
          });
        }
      } catch (error: any) {
        console.error('[recording] Background processing error:', error);
        mainWindow.webContents.send('recording-process-failed', {
          path: finalPath,
          error: error.message
        });
      }
    });

    return result;
  });

  /**
   * Get a new recording path
   */
  ipcMain.handle('recording-get-path', async () => {
    return generateRecordingPath(dataFolder);
  });

  /**
   * Get current recording status
   */
  ipcMain.handle('recording-get-status', async () => {
    const seconds = recordingStartTime 
      ? Math.floor((Date.now() - recordingStartTime) / 1000) 
      : 0;
    
    return {
      isRecording,
      path: currentRecordingPath,
      seconds,
    };
  });
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Get the path to the native binary
 * @param stereo - If true, use the stereo capture binary (mic + system audio)
 */
function getBinaryPath(stereo: boolean = false): string {
  const binaryName = stereo ? 'lighthaus-capture-stereo' : 'lighthaus-capture';

  // Try multiple locations in order of preference
  const possiblePaths = [
    // 1. Project bin folder (development / running from source)
    path.join(__dirname, '..', '..', '..', 'bin', binaryName),
    // 2. App resources (packaged production app)
    path.join(process.resourcesPath || '', 'bin', binaryName),
    // 3. Relative to dist folder when running electron .
    path.join(process.cwd(), 'bin', binaryName),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      console.log(`[recording] Found binary at: ${p}`);
      return p;
    }
  }

  // If stereo binary not found, fall back to mono
  if (stereo) {
    console.warn('[recording] Stereo binary not found, falling back to mono');
    return getBinaryPath(false);
  }

  // Fallback to first path (will error with helpful message)
  console.error('[recording] Binary not found in any location:', possiblePaths);
  return possiblePaths[0];
}

/**
 * Generate a unique recording path
 * Format: recordings/YYYY/MM/DD/HH-MM-SS.wav
 */
function generateRecordingPath(dataFolder: string): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  
  const filename = `${hours}-${minutes}-${seconds}.wav`;
  return path.join(dataFolder, 'recordings', year.toString(), month, day, filename);
}

/**
 * Wait for a file to be written and stable (simplified like Jenny)
 * Returns true if file is stable, false if timeout
 */
async function waitForFileStableSimpleSimple(
  filePath: string,
  timeoutMs: number = 15000,
  checkIntervalMs: number = 500
): Promise<boolean> {
  const startTime = Date.now();
  let lastSize = -1;
  let stableCount = 0;

  while (Date.now() - startTime < timeoutMs) {
    try {
      const stats = fs.statSync(filePath);
      if (stats.size === lastSize && stats.size > 0) {
        stableCount++;
        if (stableCount >= 2) {
          console.log(`[recording] File stable at ${stats.size} bytes`);
          return true;
        }
      } else {
        stableCount = 0;
        lastSize = stats.size;
      }
    } catch (e) {
      // File doesn't exist yet, keep waiting
    }
    await new Promise(resolve => setTimeout(resolve, checkIntervalMs));
  }

  // Timeout - return whether file exists
  return fs.existsSync(filePath);
}

/**
 * Process a recording: Transcribe → Diarize (if stereo) → Extract → Save to Supabase
 * ALL DATA SAVES TO SUPABASE - No local storage
 */
async function processRecording(audioPath: string, mainWindow: BrowserWindow, config: LighthausConfig): Promise<void> {
  console.log(`[recording] Auto-processing: ${audioPath}`);

  // Validate required keys
  if (!config.openaiKey) {
    throw new Error('OpenAI API key not configured (needed for embeddings)');
  }
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    throw new Error('Supabase not configured');
  }

  // Create Supabase client
  const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

  try {
    // Step 1: Transcribe the audio
    mainWindow.webContents.send('recording-transcribing', { path: audioPath });
    console.log('[recording] Step 1: Transcribing...');

    const method = config.transcriptionMethod || 'whisper';
    const transcribeResult = method === 'whisper'
      ? await transcribeWithWhisper(audioPath, config.openaiKey || '')
      : await transcribeWithApple(audioPath);

    if (!transcribeResult.success || !transcribeResult.transcript) {
      throw new Error(`Transcription failed: ${transcribeResult.error || 'No text returned'}`);
    }

    let transcriptText = transcribeResult.transcript;
    const transcriptSegments: TranscriptSegment[] = transcribeResult.segments || [];
    console.log(`[recording] Transcribed ${transcriptText.length} characters, ${transcriptSegments.length} segments`);

    // Step 1.5: Check if stereo WAV and perform speaker diarization
    let diarizedSegments: DiarizedSegment[] = [];
    let calibrationInfo: { bleedRatio: number; confidence: string } | null = null;

    if (config.stereoCapture && isStereoWAV(audioPath) && transcriptSegments.length > 0) {
      console.log('[recording] Step 1.5: Performing stereo diarization...');
      mainWindow.webContents.send('recording-diarizing', { path: audioPath });

      const diarizationResult = diarizeStereoWAV(audioPath, transcriptSegments);

      if (diarizationResult.success) {
        diarizedSegments = diarizationResult.segments;
        calibrationInfo = diarizationResult.calibration || null;

        // Replace user name if configured (default is "Wolf")
        const userName = config.userName || 'Wolf';
        if (userName !== 'Wolf') {
          diarizedSegments = diarizedSegments.map(seg => ({
            ...seg,
            speaker: seg.speaker === 'Wolf' ? userName as any : seg.speaker
          }));
        }

        // Format transcript with speaker labels
        transcriptText = formatDiarizedTranscript(diarizedSegments);
        console.log(`[recording] Diarization complete: ${diarizationResult.speakers.join(', ')}`);
        console.log(`[recording] Calibration: bleedRatio=${calibrationInfo?.bleedRatio}, confidence=${calibrationInfo?.confidence}`);
      } else {
        console.warn('[recording] Diarization failed:', diarizationResult.error);
      }
    }

    // Step 2: Save the transcript to Supabase
    const transcriptMetadata: Record<string, any> = {
      recording_path: audioPath,
      transcript_length: transcriptText.length,
      segment_count: transcriptSegments.length
    };

    if (diarizedSegments.length > 0) {
      transcriptMetadata.diarized = true;
      transcriptMetadata.speakers = [...new Set(diarizedSegments.map(s => s.speaker))];
      if (calibrationInfo) {
        transcriptMetadata.calibration = calibrationInfo;
      }
    }

    await saveItemToSupabase(supabase, {
      content: transcriptText,
      type: 'transcript',
      source: 'recording',
      confidence: 100,
      priority: 'medium',
      metadata: transcriptMetadata
    }, config.openaiKey);
    console.log('[recording] Saved transcript to Supabase');

    // Step 3: Extract items from transcript using Claude
    mainWindow.webContents.send('recording-extracting', { path: audioPath });
    console.log('[recording] Step 3: Extracting items...');

    const extractionResult = await extractItemsFromTranscript(transcriptText, config.claudeKey || '');

    // Step 4: Save items to Supabase with embeddings
    let savedCount = 0;
    for (const item of extractionResult.items) {
      if (item.confidence >= 50) {
        const dbItem: Partial<Item> = {
          content: item.content,
          type: item.type,
          source: 'recording',
          confidence: item.confidence,
          priority: item.priority,
          person: item.person || undefined,
          deadline: item.deadline || undefined,
          review_needed: item.confidence >= 50 && item.confidence < 90,
          metadata: { recording_path: audioPath }
        };

        const saved = await saveItemToSupabase(supabase, dbItem, config.openaiKey);
        if (saved) savedCount++;
      }
    }

    // Save any extracted people to Supabase
    for (const person of extractionResult.people) {
      await savePersonToSupabase(supabase, { name: person.name, context: person.context, relationship: person.relationship });
    }

    console.log(`[recording] Saved ${savedCount} items to Supabase`);

    // Step 5: Notify completion
    mainWindow.webContents.send('recording-processed', {
      path: audioPath,
      transcriptLength: transcriptText.length,
      itemCount: savedCount,
      items: extractionResult.items,
      diarized: diarizedSegments.length > 0,
      speakers: diarizedSegments.length > 0 ? [...new Set(diarizedSegments.map(s => s.speaker))] : undefined
    });
    mainWindow.webContents.send('brain-updated', { type: 'recording', count: savedCount });

    console.log(`[recording] Auto-processing complete: ${savedCount} items saved to Supabase`);

  } catch (error: any) {
    console.error('[recording] Auto-processing error:', error);
    throw error;
  }
}

/**
 * Extract items from transcript using Claude API
 */
async function extractItemsFromTranscript(text: string, apiKey: string): Promise<any> {
  if (!apiKey) {
    throw new Error('Claude API key not configured');
  }

  const EXTRACTION_PROMPT = `You are Lighthaus, extracting structured data from transcripts for ADHD users.
The transcript may be in ENGLISH, GERMAN, or a mix of both languages. Process all content regardless of language.

EXTRACT with confidence scores (0-100):
- TASK: Action items
  - English: "I need to", "I should", "I have to", "let me"
  - German: "Ich muss", "Ich sollte", "Ich werde", "lass mich"
  → confidence based on clarity

- PROMISE: Commitments to others
  - English: "I'll send you", "by Friday", "I promise"
  - German: "Ich schicke dir", "bis Freitag", "Ich verspreche"
  → include person + deadline

- IDEA: Insights and thoughts
  - English: "what if we", "I just realized", "maybe we could"
  - German: "was wenn wir", "mir ist gerade aufgefallen", "vielleicht könnten wir"

- MEMORY: Facts about people/things
  - English: "their birthday is", "they mentioned", "he works at"
  - German: "sein Geburtstag ist", "sie hat erwähnt", "er arbeitet bei"
  → person + context

- NOTE: Worth keeping but doesn't fit above

CONFIDENCE: 90-100% clear intent, 70-89% likely but ambiguous, 50-69% uncertain, <50% skip

IMPORTANT: Keep extracted content in its ORIGINAL LANGUAGE. Do not translate.

Return JSON only:
{
  "items": [{"type": "task|promise|idea|memory|note", "content": "...", "confidence": 85, "person": "name or null", "deadline": "YYYY-MM-DD or null", "priority": "high|medium|low"}],
  "people": [{"name": "...", "context": "...", "relationship": "..."}],
  "summary": "One sentence summary (in the dominant language of the transcript)"
}`;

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
      system: EXTRACTION_PROMPT,
      messages: [{ role: 'user', content: `Extract from:\n\n${text}` }]
    })
  });

  const data = await response.json() as any;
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

// ============================================
// EXPORT FOR TESTING
// ============================================

export { generateRecordingPath, waitForFileStableSimpleSimple };
