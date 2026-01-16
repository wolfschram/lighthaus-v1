// ============================================
// LIGHTHAUS V1 - MAIN PROCESS
// ============================================

// CRITICAL: Load environment variables FIRST, before any other imports
// This ensures process.env is populated when config.ts initializes
import * as path from 'path';

// Debug: Log where we're looking for .env
const envPath = path.join(__dirname, '..', '..', '.env');
console.log('[lighthaus] Looking for .env at:', envPath);
console.log('[lighthaus] __dirname is:', __dirname);

const dotenvResult = require('dotenv').config({ path: envPath });
if (dotenvResult.error) {
  console.error('[lighthaus] dotenv error:', dotenvResult.error.message);
} else {
  console.log('[lighthaus] dotenv loaded successfully');
  console.log('[lighthaus] CLAUDE_API_KEY present:', !!process.env.CLAUDE_API_KEY);
  console.log('[lighthaus] OPENAI_API_KEY present:', !!process.env.OPENAI_API_KEY);
}

import { app, BrowserWindow, ipcMain, protocol, net } from 'electron';
import * as fs from 'fs';
import { createTray, setRecordingState } from './tray';
import { registerAllHandlers } from './ipc';
import { initLocalDb } from './services/local-db';
import { initSupabase, setOpenAIKey } from './services/supabase';
import { loadConfig, getDataFolder } from './services/config';

// Register custom protocol for serving local media files securely
// This MUST be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true
    }
  }
]);

let mainWindow: BrowserWindow | null = null;

async function createWindow(): Promise<void> {
  console.log('[lighthaus] Starting application...');

  // Register the media:// protocol handler for serving local audio files
  protocol.handle('media', (request) => {
    // Convert media://path to file path
    // URL format: media:///absolute/path/to/file.wav
    const url = new URL(request.url);
    const filePath = decodeURIComponent(url.pathname);

    console.log('[lighthaus] Media protocol request:', filePath);

    // Security check: only allow audio files from specific directories
    if (!filePath.includes('/recordings/') && !filePath.includes('/Lighthaus/')) {
      console.error('[lighthaus] Media protocol blocked:', filePath);
      return new Response('Forbidden', { status: 403 });
    }

    // Use net.fetch with file:// for proper streaming
    return net.fetch(`file://${filePath}`);
  });

  console.log('[lighthaus] Media protocol handler registered');

  // Load configuration
  const config = await loadConfig();
  const dataFolder = getDataFolder(config);
  
  // Ensure data folder exists
  if (!fs.existsSync(dataFolder)) {
    fs.mkdirSync(dataFolder, { recursive: true });
    console.log('[lighthaus] Created data folder:', dataFolder);
  }
  
  // Initialize local database (offline cache)
  try {
    await initLocalDb(dataFolder);
    console.log('[lighthaus] Local database initialized');
  } catch (err) {
    console.error('[lighthaus] Local database error:', err);
  }
  
  // Initialize Supabase (cloud sync)
  try {
    await initSupabase(config);
    // Set OpenAI key for embedding generation during sync
    if (config.openaiKey) {
      setOpenAIKey(config.openaiKey);
    }
    console.log('[lighthaus] Supabase initialized');
  } catch (err) {
    console.error('[lighthaus] Supabase error (continuing offline):', err);
  }
  
  // Create the browser window
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#0F172A', // Lighthaus dark slate
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 15, y: 15 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false // Required for some native modules
    },
    show: false // Show when ready
  });
  
  // Show window when ready (prevents flash)
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  
  // Load the app
  if (process.env.NODE_ENV === 'development') {
    // Development: load from Vite dev server
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    // Production: load from built files
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  
  // Create system tray
  createTray(mainWindow);
  
  // Register all IPC handlers
  registerAllHandlers(mainWindow, config, dataFolder);
  
  // Handle window close
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  
  // Keep app running when window closed (tray mode)
  mainWindow.on('close', (event) => {
    if (process.platform === 'darwin') {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  
  console.log('[lighthaus] Window created successfully');
}

// App lifecycle
app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  // On macOS, keep app running (tray mode)
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  // On macOS, re-create window when dock icon clicked
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  } else {
    mainWindow?.show();
  }
});

// Handle recording state changes from renderer
ipcMain.on('recording-state-changed', (_, isRecording: boolean) => {
  if (mainWindow) {
    setRecordingState(isRecording, mainWindow);
  }
});

// Handle errors
process.on('uncaughtException', (error) => {
  console.error('[lighthaus] Uncaught exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[lighthaus] Unhandled rejection at:', promise, 'reason:', reason);
});

// Export for testing
export { mainWindow };
