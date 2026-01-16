// ============================================
// LIGHTHAUS V1 - ARCHIVE HANDLER
// Recording History Management
// ============================================

import { ipcMain, BrowserWindow } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { LighthausConfig } from '../../shared/types';

export function registerArchiveHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  ipcMain.handle('archive-list', async (_, options?: { limit?: number; offset?: number }) => {
    const recordingsDir = path.join(dataFolder, 'recordings');
    
    if (!fs.existsSync(recordingsDir)) {
      return { success: true, recordings: [] };
    }
    
    try {
      const recordings: any[] = [];
      
      // Walk through year/month/day structure
      const years = fs.readdirSync(recordingsDir).filter(f => /^\d{4}$/.test(f));
      
      for (const year of years.sort().reverse()) {
        const yearPath = path.join(recordingsDir, year);
        const months = fs.readdirSync(yearPath).filter(f => /^\d{2}$/.test(f));
        
        for (const month of months.sort().reverse()) {
          const monthPath = path.join(yearPath, month);
          const days = fs.readdirSync(monthPath).filter(f => /^\d{2}$/.test(f));
          
          for (const day of days.sort().reverse()) {
            const dayPath = path.join(monthPath, day);
            const files = fs.readdirSync(dayPath).filter(f => f.endsWith('.wav'));
            
            for (const file of files.sort().reverse()) {
              const filePath = path.join(dayPath, file);
              const stats = fs.statSync(filePath);
              
              recordings.push({
                id: `${year}-${month}-${day}-${file.replace('.wav', '')}`,
                file_path: filePath,
                file_size: stats.size,
                recorded_at: `${year}-${month}-${day}T${file.replace('.wav', '').replace(/-/g, ':')}`,
                status: 'done',
              });
            }
          }
        }
      }
      
      // Apply pagination
      const limit = options?.limit || 50;
      const offset = options?.offset || 0;
      const paginated = recordings.slice(offset, offset + limit);
      
      return { success: true, recordings: paginated };
      
    } catch (error: any) {
      console.error('[archive] Error listing recordings:', error);
      return { success: false, recordings: [] };
    }
  });

  ipcMain.handle('archive-get', async (_, id: string) => {
    return { success: true, recording: null };
  });

  ipcMain.handle('archive-delete', async (_, id: string) => {
    // TODO: Delete recording file
    return { success: true };
  });

  ipcMain.handle('archive-retranscribe', async (_, id: string) => {
    // TODO: Re-run transcription
    return { success: true };
  });

  ipcMain.handle('archive-get-audio-path', async (_, id: string) => {
    // Parse ID to get file path
    const parts = id.split('-');
    if (parts.length >= 6) {
      const [year, month, day, hour, minute, second] = parts;
      return path.join(dataFolder, 'recordings', year, month, day, `${hour}-${minute}-${second}.wav`);
    }
    return '';
  });
}
