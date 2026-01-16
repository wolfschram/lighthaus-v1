// ============================================
// LIGHTHAUS V1 - UTILS HANDLER
// ============================================

import { ipcMain, shell, app } from 'electron';

export function registerUtilsHandlers(): void {
  ipcMain.handle('utils-open-external', async (_, url: string) => {
    await shell.openExternal(url);
  });
  
  ipcMain.handle('utils-show-in-folder', async (_, path: string) => {
    shell.showItemInFolder(path);
  });
  
  ipcMain.handle('utils-get-app-version', async () => {
    return app.getVersion();
  });
}
