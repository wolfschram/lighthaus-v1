// ============================================
// LIGHTHAUS V1 - PRELOAD (Context Bridge)
// ============================================

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import type { 
  Item, Person, Tag, Recording, Digest,
  ListOptions, SearchOptions, ChatRequest, 
  SyncStatus, UserSettings, LighthausConfig
} from '../shared/types';

// Define the API that will be exposed to the renderer
const lighthausAPI = {
  // ============================================
  // CONFIGURATION
  // ============================================
  config: {
    get: (): Promise<LighthausConfig> => 
      ipcRenderer.invoke('config-get'),
    save: (config: Partial<LighthausConfig>): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('config-save', config),
    getDataFolder: (): Promise<string> => 
      ipcRenderer.invoke('config-get-data-folder'),
  },

  // ============================================
  // RECORDING
  // ============================================
  recording: {
    start: (outputPath?: string): Promise<{ success: boolean; path: string }> =>
      ipcRenderer.invoke('recording-start', outputPath),
    stop: (): Promise<{ success: boolean; path: string }> =>
      ipcRenderer.invoke('recording-stop'),
    getPath: (): Promise<string> =>
      ipcRenderer.invoke('recording-get-path'),
    getStatus: (): Promise<{ isRecording: boolean; path?: string; seconds: number }> =>
      ipcRenderer.invoke('recording-get-status'),
  },

  // ============================================
  // INFINITE LOOP MODE (Real-time transcription)
  // ============================================
  infiniteLoop: {
    start: (): Promise<{ success: boolean; sessionId?: string; error?: string }> =>
      ipcRenderer.invoke('infinite-loop-start'),
    stop: (): Promise<{ success: boolean; sessionId?: string; totalChunks?: number; totalDuration?: number }> =>
      ipcRenderer.invoke('infinite-loop-stop'),
    getStatus: (): Promise<{ isActive: boolean; sessionId?: string; chunkNumber: number; elapsedSeconds: number }> =>
      ipcRenderer.invoke('infinite-loop-status'),
  },

  // ============================================
  // TRANSCRIPTION
  // ============================================
  transcription: {
    transcribe: (audioPath: string): Promise<{ success: boolean; transcript?: string; segments?: any[] }> => 
      ipcRenderer.invoke('transcription-transcribe', audioPath),
    getProgress: (): Promise<{ progress: number; status: string }> => 
      ipcRenderer.invoke('transcription-progress'),
  },

  // ============================================
  // BRAIN (Unified Data Access)
  // ============================================
  brain: {
    // Create
    add: (item: Partial<Item>): Promise<{ success: boolean; id?: string; error?: string }> => 
      ipcRenderer.invoke('brain-add', item),
    
    // Read
    get: (id: string): Promise<{ success: boolean; item?: Item }> => 
      ipcRenderer.invoke('brain-get', id),
    list: (options?: ListOptions): Promise<{ success: boolean; items: Item[]; total: number }> => 
      ipcRenderer.invoke('brain-list', options),
    
    // Update
    update: (id: string, updates: Partial<Item>): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('brain-update', id, updates),
    updateStatus: (id: string, status: Item['status']): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('brain-update-status', id, status),
    
    // Delete
    delete: (id: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('brain-delete', id),
    
    // Search
    search: (query: string, options?: SearchOptions): Promise<{ success: boolean; results: Item[] }> => 
      ipcRenderer.invoke('brain-search', query, options),
    vectorSearch: (query: string, options?: { limit?: number; type?: string }): Promise<{ success: boolean; results: Item[] }> => 
      ipcRenderer.invoke('brain-vector-search', query, options),
    
    // Tags
    addTag: (itemId: string, tagName: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('brain-add-tag', itemId, tagName),
    removeTag: (itemId: string, tagId: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('brain-remove-tag', itemId, tagId),
    
    // Stats
    getStats: (): Promise<{ tasks: number; promises: number; ideas: number; memories: number; notes: number; done: number }> => 
      ipcRenderer.invoke('brain-get-stats'),
    
    // Review Queue (70-89% confidence items)
    getReviewQueue: (): Promise<{ success: boolean; items: Item[] }> =>
      ipcRenderer.invoke('brain-get-review-queue'),

    // Bulk import (for starter data and document imports)
    bulkImport: (items: Array<Partial<Item>>): Promise<{ success: boolean; success_count: number; failed: number }> =>
      ipcRenderer.invoke('brain-bulk-import', items),
  },

  // ============================================
  // EXTRACTION (AI)
  // ============================================
  extraction: {
    extract: (text: string): Promise<{ success: boolean; items?: any[]; people?: any[]; summary?: string }> =>
      ipcRenderer.invoke('extraction-extract', text),
    extractAndSave: (text: string, recordingId?: string): Promise<{ success: boolean; savedCount: number }> =>
      ipcRenderer.invoke('extraction-extract-and-save', text, recordingId),
    importDocument: (text: string, sourceName?: string): Promise<{ success: boolean; savedCount: number; summary?: string }> =>
      ipcRenderer.invoke('extraction-import-document', text, sourceName),
    importFile: (fileData: { data: string; mimeType: string; name: string }): Promise<{ success: boolean; savedCount: number; description?: string; text_found?: string }> =>
      ipcRenderer.invoke('extraction-import-file', fileData),
  },

  // ============================================
  // DIGEST
  // ============================================
  digest: {
    generate: (): Promise<{ success: boolean; digest?: string; error?: string }> => 
      ipcRenderer.invoke('digest-generate'),
    getLatest: (): Promise<{ success: boolean; digest?: Digest }> => 
      ipcRenderer.invoke('digest-get-latest'),
    getByDate: (date: string): Promise<{ success: boolean; digest?: Digest }> => 
      ipcRenderer.invoke('digest-get-by-date', date),
  },

  // ============================================
  // PEOPLE
  // ============================================
  people: {
    list: (): Promise<{ success: boolean; people: Person[] }> => 
      ipcRenderer.invoke('people-list'),
    get: (id: string): Promise<{ success: boolean; person?: Person }> => 
      ipcRenderer.invoke('people-get', id),
    getByName: (name: string): Promise<{ success: boolean; person?: Person }> => 
      ipcRenderer.invoke('people-get-by-name', name),
    getRelatedItems: (personId: string): Promise<{ success: boolean; items: Item[] }> => 
      ipcRenderer.invoke('people-get-related-items', personId),
  },

  // ============================================
  // TAGS
  // ============================================
  tags: {
    list: (): Promise<{ success: boolean; tags: Tag[] }> => 
      ipcRenderer.invoke('tags-list'),
    create: (name: string, color?: string): Promise<{ success: boolean; id?: string }> => 
      ipcRenderer.invoke('tags-create', name, color),
    delete: (id: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('tags-delete', id),
  },

  // ============================================
  // ARCHIVE (Recordings)
  // ============================================
  archive: {
    list: (options?: { limit?: number; offset?: number }): Promise<{ success: boolean; recordings: Recording[] }> => 
      ipcRenderer.invoke('archive-list', options),
    get: (id: string): Promise<{ success: boolean; recording?: Recording }> => 
      ipcRenderer.invoke('archive-get', id),
    delete: (id: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('archive-delete', id),
    retranscribe: (id: string): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('archive-retranscribe', id),
    getAudioPath: (id: string): Promise<string> => 
      ipcRenderer.invoke('archive-get-audio-path', id),
  },

  // ============================================
  // CLAUDE CHAT
  // ============================================
  chat: {
    send: (request: ChatRequest): Promise<{ success: boolean; response?: string; error?: string }> => 
      ipcRenderer.invoke('chat-send', request),
    askAboutData: (question: string): Promise<{ success: boolean; response?: string; sources?: Item[] }> => 
      ipcRenderer.invoke('chat-ask-about-data', question),
  },

  // ============================================
  // GOOGLE INTEGRATION
  // ============================================
  google: {
    startAuth: (): Promise<{ success: boolean; email?: string; error?: string }> =>
      ipcRenderer.invoke('google-auth-start'),
    getStatus: (): Promise<{ authenticated: boolean; email?: string; error?: string }> =>
      ipcRenderer.invoke('google-auth-status'),
    logout: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('google-auth-logout'),
    isAuthenticated: (): Promise<boolean> =>
      ipcRenderer.invoke('google-is-authenticated'),
  },

  gmail: {
    getMessages: (query?: string, maxResults?: number): Promise<{ success: boolean; messages: any[] }> =>
      ipcRenderer.invoke('gmail-get-messages', query, maxResults),
    getMessage: (id: string): Promise<{ success: boolean; message?: any }> =>
      ipcRenderer.invoke('gmail-get-message', id),
    markRead: (id: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('gmail-mark-read', id),
  },

  // ============================================
  // EMAIL TAB API (Gmail Integration)
  // ============================================
  email: {
    checkConnection: (): Promise<{ connected: boolean }> =>
      ipcRenderer.invoke('email-check-connection'),
    connect: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('email-connect'),
    list: (options: { filter?: string; limit?: number }): Promise<{ success: boolean; emails: any[] }> =>
      ipcRenderer.invoke('email-list', options),
    search: (query: string): Promise<{ success: boolean; emails: any[] }> =>
      ipcRenderer.invoke('email-search', query),
    get: (id: string): Promise<{ success: boolean; email?: any }> =>
      ipcRenderer.invoke('email-get', id),
    markRead: (id: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('email-mark-read', id),
    send: (data: { to: string; subject: string; body: string }): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('email-send', data),
    summarize: (id: string): Promise<{ success: boolean; summary?: string }> =>
      ipcRenderer.invoke('email-summarize', id),
    extractTasks: (id: string): Promise<{ success: boolean; tasks?: any[] }> =>
      ipcRenderer.invoke('email-extract-tasks', id),
    delete: (id: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('email-delete', id),
  },

  // ============================================
  // CALENDAR TAB API (Google Calendar Integration)
  // ============================================
  calendar: {
    checkConnection: (): Promise<{ connected: boolean }> =>
      ipcRenderer.invoke('calendar-check-connection'),
    connect: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('calendar-connect'),
    list: (options: { start: string; end: string }): Promise<{ success: boolean; events: any[] }> =>
      ipcRenderer.invoke('calendar-list', options),
    create: (event: any): Promise<{ success: boolean; id?: string }> =>
      ipcRenderer.invoke('calendar-create', event),
    extractNotes: (eventId: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('calendar-extract-notes', eventId),
    // Legacy methods
    getToday: (): Promise<{ success: boolean; events: any[] }> =>
      ipcRenderer.invoke('calendar-get-today'),
    getUpcoming: (days?: number): Promise<{ success: boolean; events: any[] }> =>
      ipcRenderer.invoke('calendar-get-upcoming', days),
    createEvent: (event: any): Promise<{ success: boolean; id?: string }> =>
      ipcRenderer.invoke('calendar-create-event', event),
  },

  // ============================================
  // SYNC
  // ============================================
  sync: {
    getStatus: (): Promise<SyncStatus> => 
      ipcRenderer.invoke('sync-get-status'),
    forceSync: (): Promise<{ success: boolean }> => 
      ipcRenderer.invoke('sync-force'),
    setOnline: (online: boolean): void => 
      ipcRenderer.send('sync-set-online', online),
  },

  // ============================================
  // SETTINGS
  // ============================================
  settings: {
    get: (): Promise<UserSettings> =>
      ipcRenderer.invoke('settings-get'),
    save: (settings: Partial<UserSettings>): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('settings-save', settings),
  },

  // ============================================
  // FOLDER WATCHER (Auto-Import)
  // ============================================
  folderWatcher: {
    getStatus: (): Promise<{ watching: boolean; folder: string | null }> =>
      ipcRenderer.invoke('folder-watcher-status'),
    start: (folderPath?: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('folder-watcher-start', folderPath),
    stop: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('folder-watcher-stop'),
  },

  // ============================================
  // ASSEMBLYAI (Speaker Diarization)
  // ============================================
  assemblyai: {
    isAvailable: (): Promise<{ available: boolean }> =>
      ipcRenderer.invoke('assemblyai-available'),
    transcribe: (audioPath: string, options?: { speakersExpected?: number; languageCode?: string }): Promise<{
      success: boolean;
      transcript?: string;
      utterances?: Array<{ speaker: string; text: string; start: number; end: number; confidence: number }>;
      speakers?: string[];
      duration?: number;
      cost?: number;
      error?: string;
    }> => ipcRenderer.invoke('assemblyai-transcribe', audioPath, options),
    transcribeUrl: (audioUrl: string, options?: { speakersExpected?: number; languageCode?: string }): Promise<{
      success: boolean;
      transcript?: string;
      utterances?: Array<{ speaker: string; text: string; start: number; end: number; confidence: number }>;
      speakers?: string[];
      duration?: number;
      cost?: number;
      error?: string;
    }> => ipcRenderer.invoke('assemblyai-transcribe-url', audioUrl, options),
    estimateCost: (durationSeconds: number): Promise<{ cost: number; formatted: string }> =>
      ipcRenderer.invoke('assemblyai-estimate-cost', durationSeconds),
  },

  // ============================================
  // EVENTS (Main → Renderer)
  // ============================================
  on: (channel: string, callback: (...args: any[]) => void): (() => void) => {
    const validChannels = [
      'toggle-recording',
      'recording-started',
      'recording-stopped',
      'recording-transcribing',
      'recording-extracting',
      'recording-processed',
      'recording-process-failed',
      'show-digest',
      'navigate',
      'sync-update',
      'extraction-complete',
      'transcription-progress',
      'emotional-alert',
      'context-update',
      'brain-updated',
      // Infinite loop events
      'infinite-loop-started',
      'infinite-loop-stopped',
      'infinite-loop-error',
      'transcript-chunk',
      // Context retrieval (Phase 2)
      'context-answer',
      // Folder watcher events
      'folder-watcher-status',
      'folder-import-complete',
      // Cost tracking events
      'usage-claude-sonnet',
      'usage-claude-haiku',
      'usage-whisper',
      'usage-embedding',
    ];

    if (validChannels.includes(channel)) {
      const subscription = (_event: IpcRendererEvent, ...args: any[]) => callback(...args);
      ipcRenderer.on(channel, subscription);
      // Return unsubscribe function
      return () => ipcRenderer.removeListener(channel, subscription);
    }
    return () => {}; // No-op if invalid channel
  },

  off: (channel: string, _callback: (...args: any[]) => void): void => {
    // Deprecated - use the return value from on() instead
    ipcRenderer.removeAllListeners(channel);
  },

  // Send event to main process
  send: (channel: string, ...args: any[]): void => {
    const validChannels = [
      'recording-state-changed',
      'window-minimize',
      'window-maximize',
      'window-close',
    ];
    
    if (validChannels.includes(channel)) {
      ipcRenderer.send(channel, ...args);
    }
  },

  // ============================================
  // UTILITIES
  // ============================================
  utils: {
    openExternal: (url: string): Promise<void> => 
      ipcRenderer.invoke('utils-open-external', url),
    showInFolder: (path: string): Promise<void> => 
      ipcRenderer.invoke('utils-show-in-folder', path),
    getAppVersion: (): Promise<string> => 
      ipcRenderer.invoke('utils-get-app-version'),
    getPlatform: (): string => process.platform,
  },
};

// Expose the API to the renderer process
contextBridge.exposeInMainWorld('lighthaus', lighthausAPI);

// Type export for renderer to use
export type LighthausAPI = typeof lighthausAPI;

// Declare global type for TypeScript
declare global {
  interface Window {
    lighthaus: LighthausAPI;
  }
}
