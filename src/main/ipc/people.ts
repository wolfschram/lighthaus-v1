// ============================================
// LIGHTHAUS V1 - PEOPLE HANDLER
// ============================================

import { ipcMain } from 'electron';
import { LighthausConfig } from '../../shared/types';

export function registerPeopleHandlers(config: LighthausConfig, dataFolder: string): void {
  ipcMain.handle('people-list', async () => {
    // TODO: Implement
    return { success: true, people: [] };
  });
  
  ipcMain.handle('people-get', async (_, id: string) => {
    return { success: true, person: null };
  });
  
  ipcMain.handle('people-get-by-name', async (_, name: string) => {
    return { success: true, person: null };
  });
  
  ipcMain.handle('people-get-related-items', async (_, personId: string) => {
    return { success: true, items: [] };
  });
}
