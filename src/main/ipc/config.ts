// Config IPC Handler
import { ipcMain } from 'electron';
import { loadConfig, saveConfig, getDataFolder } from '../services/config';
import { LighthausConfig } from '../../shared/types';

export function registerConfigHandlers(config: LighthausConfig): void {
  ipcMain.handle('config-get', async () => {
    return loadConfig();
  });

  ipcMain.handle('config-save', async (_, updates: Partial<LighthausConfig>) => {
    return saveConfig(updates);
  });

  ipcMain.handle('config-get-data-folder', async () => {
    const cfg = await loadConfig();
    return getDataFolder(cfg);
  });
}
