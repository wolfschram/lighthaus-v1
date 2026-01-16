// AssemblyAI IPC Handlers - Speaker Diarization
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig } from '../../shared/types';
import {
  initAssemblyAI,
  isAssemblyAIAvailable,
  transcribeWithDiarization,
  transcribeUrlWithDiarization,
  estimateCost,
  DiarizedTranscript
} from '../services/assemblyai';

export function registerAssemblyAIHandlers(mainWindow: BrowserWindow, config: LighthausConfig): void {
  // Initialize AssemblyAI if key is configured
  if (config.assemblyaiKey) {
    initAssemblyAI(config.assemblyaiKey);
  }

  // Check if AssemblyAI is available
  ipcMain.handle('assemblyai-available', async () => {
    return { available: isAssemblyAIAvailable() };
  });

  // Transcribe a local audio file with speaker diarization
  ipcMain.handle('assemblyai-transcribe', async (_, audioPath: string, options?: {
    speakersExpected?: number;
    languageCode?: string;
  }) => {
    if (!isAssemblyAIAvailable()) {
      return {
        success: false,
        error: 'AssemblyAI not configured. Add ASSEMBLYAI_API_KEY to settings.'
      };
    }

    try {
      mainWindow.webContents.send('transcription-progress', {
        status: 'uploading',
        message: 'Uploading audio to AssemblyAI...'
      });

      const result = await transcribeWithDiarization(audioPath, options || {});

      mainWindow.webContents.send('transcription-progress', {
        status: 'complete',
        message: `Transcription complete: ${result.speakers.length} speakers detected`
      });

      return {
        success: true,
        transcript: result.text,
        utterances: result.utterances,
        speakers: result.speakers,
        duration: result.audio_duration,
        cost: estimateCost(result.audio_duration)
      };

    } catch (error: any) {
      mainWindow.webContents.send('transcription-progress', {
        status: 'error',
        message: error.message
      });

      return {
        success: false,
        error: error.message
      };
    }
  });

  // Transcribe from URL
  ipcMain.handle('assemblyai-transcribe-url', async (_, audioUrl: string, options?: {
    speakersExpected?: number;
    languageCode?: string;
  }) => {
    if (!isAssemblyAIAvailable()) {
      return {
        success: false,
        error: 'AssemblyAI not configured. Add ASSEMBLYAI_API_KEY to settings.'
      };
    }

    try {
      const result = await transcribeUrlWithDiarization(audioUrl, options || {});

      return {
        success: true,
        transcript: result.text,
        utterances: result.utterances,
        speakers: result.speakers,
        duration: result.audio_duration,
        cost: estimateCost(result.audio_duration)
      };

    } catch (error: any) {
      return {
        success: false,
        error: error.message
      };
    }
  });

  // Estimate cost before transcription
  ipcMain.handle('assemblyai-estimate-cost', async (_, durationSeconds: number) => {
    return {
      cost: estimateCost(durationSeconds),
      formatted: `$${estimateCost(durationSeconds).toFixed(4)}`
    };
  });
}
