// Folder Watcher IPC Handler
import { ipcMain, dialog, BrowserWindow } from 'electron';
import { LighthausConfig } from '../../shared/types';
import {
  initFolderWatcher,
  startWatching,
  stopWatching,
  getWatcherStatus,
  closeFolderWatcher
} from '../services/folder-watcher';

export function registerFolderWatcherHandlers(mainWindow: BrowserWindow, config: LighthausConfig): void {
  // Initialize the folder watcher service
  initFolderWatcher(mainWindow, config);

  // Get current watcher status
  ipcMain.handle('folder-watcher-status', async () => {
    return getWatcherStatus();
  });

  // Start watching a folder
  ipcMain.handle('folder-watcher-start', async (_, folderPath?: string) => {
    // If no path provided, open folder picker
    if (!folderPath) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Select folder to watch for auto-import',
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: 'Watch This Folder'
      });

      if (result.canceled || !result.filePaths.length) {
        return { success: false, error: 'No folder selected' };
      }

      folderPath = result.filePaths[0];
    }

    return startWatching(folderPath);
  });

  // Stop watching
  ipcMain.handle('folder-watcher-stop', async () => {
    stopWatching();
    return { success: true };
  });
}

// Cleanup on app exit
export function cleanupFolderWatcher(): void {
  closeFolderWatcher();
}
