// AssemblyAI Transcription Service - Speaker Diarization Support
import { AssemblyAI, TranscriptUtterance } from 'assemblyai';
import * as fs from 'fs';
import * as path from 'path';

let client: AssemblyAI | null = null;

export interface DiarizedTranscript {
  text: string;
  utterances: Array<{
    speaker: string;
    text: string;
    start: number;
    end: number;
    confidence: number;
  }>;
  speakers: string[];
  audio_duration: number;
}

export function initAssemblyAI(apiKey: string): void {
  if (!apiKey) {
    console.log('[assemblyai] No API key provided, service disabled');
    return;
  }
  client = new AssemblyAI({ apiKey });
  console.log('[assemblyai] Service initialized');
}

export function isAssemblyAIAvailable(): boolean {
  return client !== null;
}

/**
 * Transcribe an audio file with speaker diarization
 * Supports: MP3, M4A, WAV, FLAC, OGG, WEBM
 *
 * @param audioPath Path to the audio file
 * @param options Transcription options
 * @returns Diarized transcript with speaker labels
 */
export async function transcribeWithDiarization(
  audioPath: string,
  options: {
    speakersExpected?: number;  // Hint for number of speakers (2-10)
    languageCode?: string;       // e.g., 'en', 'es', 'fr'
  } = {}
): Promise<DiarizedTranscript> {
  if (!client) {
    throw new Error('AssemblyAI not initialized. Set ASSEMBLYAI_API_KEY in config.');
  }

  if (!fs.existsSync(audioPath)) {
    throw new Error(`Audio file not found: ${audioPath}`);
  }

  console.log(`[assemblyai] Starting transcription with diarization: ${path.basename(audioPath)}`);

  const config: any = {
    audio: audioPath,
    speaker_labels: true,  // Enable speaker diarization
  };

  // Add speaker count hint if provided
  if (options.speakersExpected && options.speakersExpected >= 2 && options.speakersExpected <= 10) {
    config.speakers_expected = options.speakersExpected;
  }

  // Add language if specified
  if (options.languageCode) {
    config.language_code = options.languageCode;
  }

  try {
    const transcript = await client.transcripts.transcribe(config);

    if (transcript.status === 'error') {
      throw new Error(`Transcription failed: ${transcript.error}`);
    }

    // Process utterances into our format
    const utterances = (transcript.utterances || []).map((u: TranscriptUtterance) => ({
      speaker: u.speaker,
      text: u.text,
      start: u.start,
      end: u.end,
      confidence: u.confidence
    }));

    // Get unique speakers
    const speakers = [...new Set(utterances.map(u => u.speaker))];

    // Format the full text with speaker labels
    const formattedText = utterances
      .map(u => `${u.speaker}: ${u.text}`)
      .join('\n\n');

    console.log(`[assemblyai] Transcription complete: ${speakers.length} speakers detected`);

    return {
      text: formattedText,
      utterances,
      speakers,
      audio_duration: transcript.audio_duration || 0
    };

  } catch (error: any) {
    console.error('[assemblyai] Transcription error:', error);
    throw error;
  }
}

/**
 * Transcribe from a URL (e.g., cloud storage)
 */
export async function transcribeUrlWithDiarization(
  audioUrl: string,
  options: {
    speakersExpected?: number;
    languageCode?: string;
  } = {}
): Promise<DiarizedTranscript> {
  if (!client) {
    throw new Error('AssemblyAI not initialized. Set ASSEMBLYAI_API_KEY in config.');
  }

  console.log(`[assemblyai] Starting URL transcription with diarization`);

  const config: any = {
    audio_url: audioUrl,
    speaker_labels: true,
  };

  if (options.speakersExpected && options.speakersExpected >= 2 && options.speakersExpected <= 10) {
    config.speakers_expected = options.speakersExpected;
  }

  if (options.languageCode) {
    config.language_code = options.languageCode;
  }

  try {
    const transcript = await client.transcripts.transcribe(config);

    if (transcript.status === 'error') {
      throw new Error(`Transcription failed: ${transcript.error}`);
    }

    const utterances = (transcript.utterances || []).map((u: TranscriptUtterance) => ({
      speaker: u.speaker,
      text: u.text,
      start: u.start,
      end: u.end,
      confidence: u.confidence
    }));

    const speakers = [...new Set(utterances.map(u => u.speaker))];

    const formattedText = utterances
      .map(u => `${u.speaker}: ${u.text}`)
      .join('\n\n');

    console.log(`[assemblyai] URL transcription complete: ${speakers.length} speakers detected`);

    return {
      text: formattedText,
      utterances,
      speakers,
      audio_duration: transcript.audio_duration || 0
    };

  } catch (error: any) {
    console.error('[assemblyai] URL transcription error:', error);
    throw error;
  }
}

/**
 * Get estimated cost for transcription
 * AssemblyAI charges ~$0.00025/second ($0.90/hour)
 */
export function estimateCost(durationSeconds: number): number {
  const ratePerSecond = 0.00025;
  return durationSeconds * ratePerSecond;
}
