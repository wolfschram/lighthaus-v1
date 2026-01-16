// Sync IPC Handler
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig } from '../../shared/types';
import { getSyncStatus, syncPendingChanges, setOnlineStatus } from '../services/supabase';

export function registerSyncHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig
): void {

  ipcMain.handle('sync-get-status', async () => {
    return getSyncStatus();
  });

  ipcMain.handle('sync-force', async () => {
    return syncPendingChanges();
  });

  ipcMain.on('sync-set-online', (_, online: boolean) => {
    setOnlineStatus(online);
  });
}
