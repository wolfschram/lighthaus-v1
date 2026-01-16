// Transcription IPC Handler
import { ipcMain, BrowserWindow } from 'electron';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { LighthausConfig } from '../../shared/types';

interface WhisperResponse {
  text?: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  duration?: number;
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

export interface TranscriptionResult {
  success: boolean;
  transcript?: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  duration?: number;
  error?: string;
}

async function transcribeWithWhisper(audioPath: string, apiKey: string): Promise<TranscriptionResult> {
  if (!apiKey) {
    return { success: false, error: 'OpenAI API key not configured' };
  }

  const formData = new FormData();
  const audioBuffer = fs.readFileSync(audioPath);
  const blob = new Blob([audioBuffer], { type: 'audio/wav' });
  formData.append('file', blob, path.basename(audioPath));
  formData.append('model', 'whisper-1');
  formData.append('response_format', 'verbose_json');
  formData.append('timestamp_granularities[]', 'word');
  formData.append('timestamp_granularities[]', 'segment');
  // Support bilingual English/German transcription
  // Note: Whisper auto-detects language, but we hint with prompt for mixed content
  formData.append('prompt', 'This audio may contain both English and German speech. Transcribe accurately in the original language spoken.');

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
    segments: data.segments || [],
    duration: data.duration || 0
  };
}

async function transcribeWithApple(audioPath: string): Promise<TranscriptionResult> {
  // Placeholder - would use native macOS Speech framework
  return { success: false, error: 'Apple transcription not implemented' };
}

export { transcribeWithWhisper, transcribeWithApple };
