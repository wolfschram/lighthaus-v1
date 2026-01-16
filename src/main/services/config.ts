// Config Service
import { ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { LighthausConfig } from '../../shared/types';

const DEFAULT_CONFIG: LighthausConfig = {
  dataFolder: path.join(os.homedir(), 'Lighthaus'),
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  claudeKey: process.env.CLAUDE_API_KEY || '',
  openaiKey: process.env.OPENAI_API_KEY || '',
  humeKey: process.env.HUME_API_KEY || '',
  transcriptionMethod: 'whisper',
  enableDiarization: false,
  includeMemoryInAI: true,
  autoExtractMemory: true,
  // Stereo capture: LEFT=mic, RIGHT=system audio (ideal for calls)
  stereoCapture: true,  // Default to true for call recording
  userName: 'Wolf',     // User's display name in diarized transcripts
};

const CONFIG_FILENAME = 'lighthaus-config.json';
let cachedConfig: LighthausConfig = { ...DEFAULT_CONFIG };

function getConfigPath(): string {
  const userDataPath = process.platform === 'darwin' 
    ? path.join(os.homedir(), 'Library', 'Application Support', 'lighthaus')
    : path.join(os.homedir(), '.lighthaus');
  
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }
  
  return path.join(userDataPath, CONFIG_FILENAME);
}

export async function loadConfig(): Promise<LighthausConfig> {
  const configPath = getConfigPath();

  // Re-read env vars at load time (in case dotenv loaded after module init)
  const envConfig: Partial<LighthausConfig> = {
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    claudeKey: process.env.CLAUDE_API_KEY || '',
    openaiKey: process.env.OPENAI_API_KEY || '',
    humeKey: process.env.HUME_API_KEY || '',
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    dataFolder: process.env.DATA_FOLDER || DEFAULT_CONFIG.dataFolder,
  };

  // Log what we found
  console.log('[config] Environment keys found:', {
    supabase: !!envConfig.supabaseUrl,
    claude: !!envConfig.claudeKey,
    openai: !!envConfig.openaiKey,
    google: !!envConfig.googleClientId,
    dataFolder: envConfig.dataFolder,
  });

  try {
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, 'utf-8');
      const fileConfig = JSON.parse(data);
      // Merge: defaults < file config < env vars (env vars WIN for API keys)
      // This ensures .env always takes precedence over saved config
      cachedConfig = { ...DEFAULT_CONFIG, ...fileConfig, ...envConfig };
    } else {
      cachedConfig = { ...DEFAULT_CONFIG, ...envConfig };
      await saveConfig(cachedConfig);
    }
  } catch (error) {
    console.error('[config] Error loading:', error);
    cachedConfig = { ...DEFAULT_CONFIG, ...envConfig };
  }

  // Log final config (masked)
  console.log('[config] Final config:', {
    claudeKey: cachedConfig.claudeKey ? `${cachedConfig.claudeKey.substring(0, 10)}...` : 'NOT SET',
    openaiKey: cachedConfig.openaiKey ? `${cachedConfig.openaiKey.substring(0, 10)}...` : 'NOT SET',
    dataFolder: cachedConfig.dataFolder,
  });

  return cachedConfig;
}

export async function saveConfig(config: Partial<LighthausConfig>): Promise<{ success: boolean }> {
  const configPath = getConfigPath();
  
  try {
    const newConfig = { ...cachedConfig, ...config };
    fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
    cachedConfig = newConfig;
    return { success: true };
  } catch (error) {
    console.error('[config] Error saving:', error);
    return { success: false };
  }
}

export function getDataFolder(config?: LighthausConfig): string {
  const cfg = config || cachedConfig;
  return cfg.dataFolder || DEFAULT_CONFIG.dataFolder;
}

export function clearConfigCache(): void {
  cachedConfig = { ...DEFAULT_CONFIG };
}
