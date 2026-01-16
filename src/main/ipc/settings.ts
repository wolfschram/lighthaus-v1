// ============================================
// LIGHTHAUS V1 - SETTINGS HANDLER
// ============================================

import { ipcMain } from 'electron';
import { LighthausConfig, UserSettings } from '../../shared/types';
import { saveConfig, loadConfig } from '../services/config';

export function registerSettingsHandlers(config: LighthausConfig): void {
  ipcMain.handle('settings-get', async () => {
    const cfg = await loadConfig();
    return {
      user_id: 'local',
      digest_time: '07:00',
      digest_enabled: true,
      weekly_review_enabled: false,
      weekly_review_day: 0,
      notification_style: 'gentle',
      audio_retention_days: 5,
      auto_transcribe: cfg.autoExtractMemory,
      auto_extract: cfg.autoExtractMemory,
      emotional_monitoring: false,
      emotional_sensitivity: 'medium',
      theme: 'dark',
      font_size: 'medium',
      updated_at: new Date().toISOString(),
    } as UserSettings;
  });
  
  ipcMain.handle('settings-save', async (_, settings: Partial<UserSettings>) => {
    // Map user settings to config
    const updates: any = {};
    if (settings.auto_extract !== undefined) updates.autoExtractMemory = settings.auto_extract;
    if (settings.claude_key) updates.claudeKey = settings.claude_key;
    if (settings.openai_key) updates.openaiKey = settings.openai_key;
    
    return saveConfig(updates);
  });
}
