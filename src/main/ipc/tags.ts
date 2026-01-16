// ============================================
// LIGHTHAUS V1 - TAGS HANDLER
// ============================================

import { ipcMain } from 'electron';
import { LighthausConfig } from '../../shared/types';

export function registerTagsHandlers(config: LighthausConfig, dataFolder: string): void {
  ipcMain.handle('tags-list', async () => {
    return { success: true, tags: [] };
  });
  
  ipcMain.handle('tags-create', async (_, name: string, color?: string) => {
    return { success: true, id: 'new-tag-id' };
  });
  
  ipcMain.handle('tags-delete', async (_, id: string) => {
    return { success: true };
  });
}
