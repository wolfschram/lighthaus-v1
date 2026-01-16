// Digest IPC Handler - Morning Digest
import { ipcMain, BrowserWindow } from 'electron';
import { LighthausConfig, Digest } from '../../shared/types';
import { getItemsByType, saveDigest, getLatestDigest, getDigestByDate } from '../services/local-db';

interface ClaudeResponse {
  content?: Array<{ text?: string }>;
}

const DIGEST_SYSTEM_PROMPT = `You are Lighthaus, generating a morning digest for someone with ADHD.
Be DIRECT. No fluff. Use bullet points. Maximum 3 items per section.

**🎯 TODAY'S FOCUS** (1-3 items max)
**⚠️ PROMISES DUE** (only if applicable)
**💡 PATTERN NOTICED** (optional)

Keep it under 300 words.`;

export function registerDigestHandlers(
  mainWindow: BrowserWindow,
  config: LighthausConfig,
  dataFolder: string
): void {

  ipcMain.handle('digest-generate', async () => {
    const apiKey = config.claudeKey;
    if (!apiKey) {
      return { success: false, error: 'Claude API key not configured' };
    }

    try {
      const tasksResult = await getItemsByType('task', 'active', 50);
      const promisesResult = await getItemsByType('promise', 'active', 50);
      
      const today = new Date().toISOString().split('T')[0];
      const openTasks = tasksResult.items || [];
      const openPromises = promisesResult.items || [];
      
      const overduePromises = openPromises.filter(p => p.deadline && p.deadline < today);
      const highPriorityTasks = openTasks.filter(t => t.priority === 'high');

      const digestContext = {
        date: new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
        stats: { openTasks: openTasks.length, openPromises: openPromises.length },
        highPriority: highPriorityTasks.slice(0, 5).map(t => ({ content: t.content, person: t.person })),
        overduePromises: overduePromises.map(p => ({ content: p.content, person: p.person, deadline: p.deadline })),
      };

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1000,
          system: DIGEST_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: `Generate my morning digest:\n${JSON.stringify(digestContext, null, 2)}` }]
        })
      });

      const data = await response.json() as ClaudeResponse;
      const digestContent = data.content?.[0]?.text || 'Unable to generate digest';

      await saveDigest({
        content: digestContent,
        digest_date: today,
        items_included: highPriorityTasks.map(t => t.id),
      });

      return { success: true, digest: digestContent };

    } catch (error: any) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('digest-get-latest', async () => {
    return getLatestDigest();
  });

  ipcMain.handle('digest-get-by-date', async (_, date: string) => {
    return getDigestByDate(date);
  });
}
