// ============================================
// LIGHTHAUS V1 - IPC HANDLERS INDEX
// ============================================

import { BrowserWindow } from 'electron';
import { LighthausConfig } from '../../shared/types';
import { loadConfig } from '../services/config';

// Import all handler modules
import { registerConfigHandlers } from './config';
import { registerRecordingHandlers } from './recording';
import { registerTranscriptionHandlers } from './transcription';
import { registerBrainHandlers } from './brain';
import { registerExtractionHandlers } from './extraction';
import { registerDigestHandlers } from './digest';
import { registerPeopleHandlers } from './people';
import { registerTagsHandlers } from './tags';
import { registerArchiveHandlers } from './archive';
import { registerChatHandlers } from './chat';
import { registerGoogleAuthHandlers } from './google-auth';
import { registerGmailHandlers } from './gmail';
import { registerCalendarHandlers } from './calendar';
import { registerSyncHandlers } from './sync';
import { registerSettingsHandlers } from './settings';
import { registerUtilsHandlers } from './utils';
import { registerInfiniteLoopHandlers } from './infinite-loop';
import { registerFolderWatcherHandlers } from './folder-watcher';
import { registerAssemblyAIHandlers } from './assemblyai';

/**
 * Register all IPC handlers
 * Called once during app initialization
 */
export function registerAllHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {
  console.log('[ipc] Registering all handlers...');
  
  // Core handlers
  registerConfigHandlers(config);
  registerRecordingHandlers(mainWindow, dataFolder, config);
  registerTranscriptionHandlers(mainWindow, config, dataFolder);
  
  // Brain (data) handlers
  registerBrainHandlers(mainWindow, config, dataFolder);
  registerPeopleHandlers(config, dataFolder);
  registerTagsHandlers(config, dataFolder);
  registerArchiveHandlers(mainWindow, config, dataFolder);
  
  // AI handlers
  registerExtractionHandlers(mainWindow, config);
  registerDigestHandlers(mainWindow, config, dataFolder);
  registerChatHandlers(config);
  
  // Integration handlers
  // Pass a config getter function to Google auth (needed for token refresh)
  registerGoogleAuthHandlers(mainWindow, loadConfig);
  registerGmailHandlers(config);
  registerCalendarHandlers(config);
  
  // Sync handlers
  registerSyncHandlers(mainWindow, config);
  
  // Settings & utilities
  registerSettingsHandlers(config);
  registerUtilsHandlers();

  // Infinite loop mode
  registerInfiniteLoopHandlers(mainWindow, dataFolder, config);

  // Folder watcher for auto-import
  registerFolderWatcherHandlers(mainWindow, config);

  // AssemblyAI for speaker diarization
  registerAssemblyAIHandlers(mainWindow, config);

  console.log('[ipc] All handlers registered');
}

// Export individual handlers for testing
export {
  registerConfigHandlers,
  registerRecordingHandlers,
  registerTranscriptionHandlers,
  registerBrainHandlers,
  registerExtractionHandlers,
  registerDigestHandlers,
  registerPeopleHandlers,
  registerTagsHandlers,
  registerArchiveHandlers,
  registerChatHandlers,
  registerGoogleAuthHandlers,
  registerGmailHandlers,
  registerCalendarHandlers,
  registerSyncHandlers,
  registerSettingsHandlers,
  registerUtilsHandlers,
  registerInfiniteLoopHandlers,
  registerFolderWatcherHandlers,
  registerAssemblyAIHandlers,
};
