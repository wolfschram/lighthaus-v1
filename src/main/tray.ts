// ============================================
// LIGHTHAUS V1 - SYSTEM TRAY
// ============================================

import { Tray, Menu, nativeImage, app, BrowserWindow } from 'electron';
import * as path from 'path';

let tray: Tray | null = null;
let isRecording = false;
let recordingSeconds = 0;
let recordingInterval: NodeJS.Timeout | null = null;

/**
 * Create the system tray icon and menu
 */
export function createTray(mainWindow: BrowserWindow): void {
  const iconPath = getIconPath();
  const icon = nativeImage.createFromPath(iconPath);
  
  tray = new Tray(icon.resize({ width: 18, height: 18 }));
  tray.setToolTip('Lighthaus - Your Second Brain');
  
  updateTrayMenu(mainWindow);
  
  // Click to toggle window
  tray.on('click', () => {
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  
  // Right-click for menu (already set via setContextMenu)
  console.log('[tray] System tray created');
}

/**
 * Update the tray menu based on current state
 */
function updateTrayMenu(mainWindow: BrowserWindow): void {
  if (!tray) return;
  
  const contextMenu = Menu.buildFromTemplate([
    {
      label: isRecording 
        ? `🔴 Recording (${formatTime(recordingSeconds)})` 
        : '⚫ Stopped',
      enabled: false
    },
    { type: 'separator' },
    {
      label: isRecording ? '⏹ Stop Recording' : '⏺ Start Recording',
      accelerator: 'CmdOrCtrl+Shift+R',
      click: () => {
        mainWindow.webContents.send('toggle-recording');
      }
    },
    { type: 'separator' },
    {
      label: '☀️ Morning Digest',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('show-digest');
      }
    },
    {
      label: '🧠 Open Brain',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('navigate', 'brain');
      }
    },
    { type: 'separator' },
    {
      label: '⚙️ Settings',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('navigate', 'settings');
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Lighthaus',
      accelerator: 'CmdOrCtrl+Q',
      click: () => {
        app.quit();
      }
    }
  ]);
  
  tray.setContextMenu(contextMenu);
}

/**
 * Update recording state and tray appearance
 */
export function setRecordingState(recording: boolean, mainWindow: BrowserWindow): void {
  isRecording = recording;
  
  // Update icon
  const iconPath = getIconPath();
  const icon = nativeImage.createFromPath(iconPath);
  tray?.setImage(icon.resize({ width: 18, height: 18 }));
  
  // Update tooltip
  tray?.setToolTip(isRecording ? 'Lighthaus - Recording...' : 'Lighthaus - Your Second Brain');
  
  // Manage recording timer
  if (recording) {
    recordingSeconds = 0;
    recordingInterval = setInterval(() => {
      recordingSeconds++;
      updateTrayMenu(mainWindow);
    }, 1000);
  } else {
    if (recordingInterval) {
      clearInterval(recordingInterval);
      recordingInterval = null;
    }
    recordingSeconds = 0;
  }
  
  // Update menu
  updateTrayMenu(mainWindow);
  
  console.log('[tray] Recording state:', recording);
}

/**
 * Get the appropriate icon path based on recording state
 */
function getIconPath(): string {
  const isDev = process.env.NODE_ENV === 'development';
  const basePath = isDev 
    ? path.join(__dirname, '..', '..', 'assets')
    : path.join(process.resourcesPath, 'assets');
  
  const iconName = isRecording ? 'icon-on.png' : 'icon-off.png';
  const iconPath = path.join(basePath, iconName);
  
  // Fallback to default icon if specific one doesn't exist
  const fs = require('fs');
  if (!fs.existsSync(iconPath)) {
    // Create a simple colored circle as fallback
    return createFallbackIcon();
  }
  
  return iconPath;
}

/**
 * Create a fallback icon programmatically
 */
function createFallbackIcon(): string {
  // Return empty for now - the nativeImage will handle the fallback
  // In production, we'd have actual icon files
  return '';
}

/**
 * Format seconds as MM:SS
 */
function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Destroy the tray on app quit
 */
export function destroyTray(): void {
  if (recordingInterval) {
    clearInterval(recordingInterval);
  }
  tray?.destroy();
  tray = null;
}

// Clean up on app quit
app.on('will-quit', destroyTray);
