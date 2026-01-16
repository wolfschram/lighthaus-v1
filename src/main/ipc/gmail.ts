// ============================================
// LIGHTHAUS V1 - GMAIL/EMAIL HANDLER
// Real Gmail API integration
// ============================================

import { ipcMain } from 'electron';
import * as https from 'https';
import { LighthausConfig } from '../../shared/types';
import { googleApi, getGoogleAccessToken } from './google-auth';
import * as localDb from '../services/local-db';

// Helper function to call Claude API
async function callClaude(apiKey: string, prompt: string, maxTokens: number = 500): Promise<string> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-3-haiku-20240307',
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  const data = await response.json() as any;
  return data.content?.[0]?.text || '';
}

interface EmailMessage {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  snippet: string;
  body?: string;
  date: string;
  isRead: boolean;
  labels: string[];
  hasAttachments: boolean;
}

export function registerGmailHandlers(config: LighthausConfig): void {
  // ============================================
  // GMAIL API CALLS
  // ============================================

  // List Gmail messages
  ipcMain.handle('gmail-messages', async (_, query?: string, maxResults?: number) => {
    try {
      const q = encodeURIComponent(query || '');
      const max = maxResults || 20;
      const list = await googleApi(`/gmail/v1/users/me/messages?q=${q}&maxResults=${max}`);

      if (!list.messages) {
        return { success: true, messages: [] };
      }

      // Fetch metadata for each message
      const messages = await Promise.all(
        list.messages.slice(0, max).map(async (m: any) => {
          const full = await googleApi(
            `/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To`
          );
          const headers = full.payload?.headers || [];
          const getHeader = (name: string) => headers.find((h: any) => h.name === name)?.value || '';

          return {
            id: full.id,
            threadId: full.threadId,
            from: getHeader('From'),
            to: getHeader('To'),
            subject: getHeader('Subject'),
            date: getHeader('Date'),
            snippet: full.snippet,
            isRead: !full.labelIds?.includes('UNREAD'),
            labels: full.labelIds || [],
            hasAttachments: full.payload?.parts?.some((p: any) => p.filename) || false,
          };
        })
      );

      return { success: true, messages };
    } catch (e: any) {
      console.error('[gmail] Error listing messages:', e);
      return { success: false, error: e.message, messages: [] };
    }
  });

  // Get messages that need response (unread, excluding promotions/social)
  ipcMain.handle('gmail-needs-response', async () => {
    try {
      const list = await googleApi(
        '/gmail/v1/users/me/messages?q=' +
          encodeURIComponent('is:unread -category:promotions -category:social -category:updates') +
          '&maxResults=15'
      );

      if (!list.messages) {
        return { success: true, messages: [] };
      }

      const messages = await Promise.all(
        list.messages.map(async (m: any) => {
          const full = await googleApi(
            `/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
          );
          const headers = full.payload?.headers || [];
          const getHeader = (name: string) => headers.find((h: any) => h.name === name)?.value || '';

          return {
            id: full.id,
            from: getHeader('From'),
            subject: getHeader('Subject'),
            date: getHeader('Date'),
            snippet: full.snippet,
          };
        })
      );

      return { success: true, messages };
    } catch (e: any) {
      console.error('[gmail] Error getting needs-response:', e);
      return { success: false, error: e.message, messages: [] };
    }
  });

  // Get full message details
  ipcMain.handle('gmail-get-full', async (_, messageId: string) => {
    try {
      const msg = await googleApi(`/gmail/v1/users/me/messages/${messageId}?format=full`);
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      // Extract body (HTML or plain text)
      let body = '';
      const extractBody = (part: any): string => {
        if (part.mimeType === 'text/html' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.parts) {
          for (const p of part.parts) {
            const b = extractBody(p);
            if (b) return b;
          }
        }
        return '';
      };

      if (msg.payload?.body?.data) {
        body = Buffer.from(msg.payload.body.data, 'base64').toString('utf8');
      } else if (msg.payload?.parts) {
        body = extractBody(msg.payload);
      }

      return {
        success: true,
        message: {
          id: msg.id,
          threadId: msg.threadId,
          from: getHeader('From'),
          to: getHeader('To'),
          subject: getHeader('Subject'),
          date: getHeader('Date'),
          body,
          snippet: msg.snippet,
        },
      };
    } catch (e: any) {
      console.error('[gmail] Error getting full message:', e);
      return { success: false, error: e.message };
    }
  });

  // Send Gmail message
  ipcMain.handle('gmail-send', async (_, data: { to: string; subject: string; body: string; threadId?: string; inReplyTo?: string }) => {
    try {
      const { to, subject, body, threadId, inReplyTo } = data;
      const token = await getGoogleAccessToken();

      let headers = [
        'Content-Type: text/plain; charset="UTF-8"',
        'MIME-Version: 1.0',
        `To: ${to}`,
        `Subject: ${subject}`,
      ];

      if (inReplyTo) {
        headers.push(`In-Reply-To: ${inReplyTo}`);
        headers.push(`References: ${inReplyTo}`);
      }

      const email = headers.join('\r\n') + '\r\n\r\n' + body;
      const encodedEmail = Buffer.from(email)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      const payload: any = { raw: encodedEmail };
      if (threadId) payload.threadId = threadId;

      const result = await new Promise<any>((resolve, reject) => {
        const postData = JSON.stringify(payload);
        const req = https.request(
          {
            hostname: 'gmail.googleapis.com',
            path: '/gmail/v1/users/me/messages/send',
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
            },
          },
          (res) => {
            let responseData = '';
            res.on('data', (c) => (responseData += c));
            res.on('end', () => {
              if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                resolve(JSON.parse(responseData));
              } else {
                reject(new Error(responseData));
              }
            });
          }
        );
        req.on('error', reject);
        req.write(postData);
        req.end();
      });

      return { success: true, messageId: result.id };
    } catch (e: any) {
      console.error('[gmail] Error sending message:', e);
      return { success: false, error: e.message };
    }
  });

  // ============================================
  // NEW EMAIL TAB HANDLERS
  // ============================================

  // Check if Gmail is connected
  ipcMain.handle('email-check-connection', async () => {
    try {
      await getGoogleAccessToken();
      return { connected: true };
    } catch (e) {
      return { connected: false };
    }
  });

  // Connect to Gmail (start OAuth flow) - delegates to google-auth
  ipcMain.handle('email-connect', async () => {
    // This just checks - actual OAuth is via google-auth-start
    try {
      await getGoogleAccessToken();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: 'Not connected. Use Google Sign In first.' };
    }
  });

  // List emails with filter
  ipcMain.handle('email-list', async (_, options: { filter?: string; limit?: number }) => {
    try {
      let query = '';
      if (options.filter === 'unread') {
        query = 'is:unread';
      } else if (options.filter === 'starred') {
        query = 'is:starred';
      }

      const list = await googleApi(
        `/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${options.limit || 20}`
      );

      if (!list.messages) {
        return { success: true, emails: [] };
      }

      const emails: EmailMessage[] = await Promise.all(
        list.messages.map(async (m: any) => {
          const full = await googleApi(
            `/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To`
          );
          const headers = full.payload?.headers || [];
          const getHeader = (name: string) => headers.find((h: any) => h.name === name)?.value || '';

          return {
            id: full.id,
            threadId: full.threadId,
            from: getHeader('From'),
            to: getHeader('To'),
            subject: getHeader('Subject'),
            snippet: full.snippet,
            date: getHeader('Date'),
            isRead: !full.labelIds?.includes('UNREAD'),
            labels: full.labelIds || [],
            hasAttachments: full.payload?.parts?.some((p: any) => p.filename) || false,
          };
        })
      );

      return { success: true, emails };
    } catch (e: any) {
      console.error('[email] Failed to list emails:', e);
      return { success: false, error: e.message, emails: [] };
    }
  });

  // Search emails
  ipcMain.handle('email-search', async (_, query: string) => {
    try {
      const list = await googleApi(
        `/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=20`
      );

      if (!list.messages) {
        return { success: true, emails: [] };
      }

      const emails = await Promise.all(
        list.messages.map(async (m: any) => {
          const full = await googleApi(
            `/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
          );
          const headers = full.payload?.headers || [];
          const getHeader = (name: string) => headers.find((h: any) => h.name === name)?.value || '';

          return {
            id: full.id,
            from: getHeader('From'),
            subject: getHeader('Subject'),
            date: getHeader('Date'),
            snippet: full.snippet,
          };
        })
      );

      return { success: true, emails };
    } catch (e: any) {
      console.error('[email] Search failed:', e);
      return { success: false, error: e.message, emails: [] };
    }
  });

  // Get single email
  ipcMain.handle('email-get', async (_, id: string) => {
    try {
      const msg = await googleApi(`/gmail/v1/users/me/messages/${id}?format=full`);
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      // Extract body
      let body = '';
      const extractBody = (part: any): string => {
        if (part.mimeType === 'text/html' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.parts) {
          for (const p of part.parts) {
            const b = extractBody(p);
            if (b) return b;
          }
        }
        return '';
      };

      if (msg.payload?.body?.data) {
        body = Buffer.from(msg.payload.body.data, 'base64').toString('utf8');
      } else if (msg.payload?.parts) {
        body = extractBody(msg.payload);
      }

      const email: EmailMessage = {
        id: msg.id,
        threadId: msg.threadId,
        from: getHeader('From'),
        to: getHeader('To'),
        subject: getHeader('Subject'),
        snippet: msg.snippet,
        body,
        date: getHeader('Date'),
        isRead: !msg.labelIds?.includes('UNREAD'),
        labels: msg.labelIds || [],
        hasAttachments: msg.payload?.parts?.some((p: any) => p.filename) || false,
      };

      return { success: true, email };
    } catch (e: any) {
      console.error('[email] Failed to get email:', e);
      return { success: false, error: e.message };
    }
  });

  // Mark email as read
  ipcMain.handle('email-mark-read', async (_, id: string) => {
    try {
      const token = await getGoogleAccessToken();

      await new Promise<void>((resolve, reject) => {
        const postData = JSON.stringify({ removeLabelIds: ['UNREAD'] });
        const req = https.request(
          {
            hostname: 'gmail.googleapis.com',
            path: `/gmail/v1/users/me/messages/${id}/modify`,
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
            },
          },
          (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => {
              if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                resolve();
              } else {
                reject(new Error(data));
              }
            });
          }
        );
        req.on('error', reject);
        req.write(postData);
        req.end();
      });

      return { success: true };
    } catch (e: any) {
      console.error('[email] Failed to mark read:', e);
      return { success: false, error: e.message };
    }
  });

  // Send email
  ipcMain.handle('email-send', async (_, data: { to: string; subject: string; body: string }) => {
    try {
      const token = await getGoogleAccessToken();

      const headers = [
        'Content-Type: text/plain; charset="UTF-8"',
        'MIME-Version: 1.0',
        `To: ${data.to}`,
        `Subject: ${data.subject}`,
      ];

      const email = headers.join('\r\n') + '\r\n\r\n' + data.body;
      const encodedEmail = Buffer.from(email)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      const result = await new Promise<any>((resolve, reject) => {
        const postData = JSON.stringify({ raw: encodedEmail });
        const req = https.request(
          {
            hostname: 'gmail.googleapis.com',
            path: '/gmail/v1/users/me/messages/send',
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
            },
          },
          (res) => {
            let responseData = '';
            res.on('data', (c) => (responseData += c));
            res.on('end', () => {
              if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                resolve(JSON.parse(responseData));
              } else {
                reject(new Error(responseData));
              }
            });
          }
        );
        req.on('error', reject);
        req.write(postData);
        req.end();
      });

      return { success: true, messageId: result.id };
    } catch (e: any) {
      console.error('[email] Failed to send email:', e);
      return { success: false, error: e.message };
    }
  });

  // AI Summarize email
  ipcMain.handle('email-summarize', async (_, id: string) => {
    try {
      // Get the email content
      const msg = await googleApi(`/gmail/v1/users/me/messages/${id}?format=full`);
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      // Extract body
      let body = '';
      const extractBody = (part: any): string => {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.mimeType === 'text/html' && part.body?.data) {
          // Strip HTML tags for summarization
          const html = Buffer.from(part.body.data, 'base64').toString('utf8');
          return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        }
        if (part.parts) {
          for (const p of part.parts) {
            const b = extractBody(p);
            if (b) return b;
          }
        }
        return '';
      };

      if (msg.payload?.body?.data) {
        body = Buffer.from(msg.payload.body.data, 'base64').toString('utf8');
      } else if (msg.payload?.parts) {
        body = extractBody(msg.payload);
      }

      // Use Claude to summarize
      const prompt = `Summarize this email in 2-3 bullet points. Focus on key information and action items:

From: ${getHeader('From')}
Subject: ${getHeader('Subject')}

${body.substring(0, 3000)}`;

      const summary = await callClaude(config.claudeKey || '', prompt, 300);

      return { success: true, summary };
    } catch (e: any) {
      console.error('[email] Failed to summarize:', e);
      return { success: false, error: e.message };
    }
  });

  // Extract tasks from email
  ipcMain.handle('email-extract-tasks', async (_, id: string) => {
    try {
      // Get the email content
      const msg = await googleApi(`/gmail/v1/users/me/messages/${id}?format=full`);
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      // Extract body
      let body = '';
      const extractBody = (part: any): string => {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf8');
        }
        if (part.parts) {
          for (const p of part.parts) {
            const b = extractBody(p);
            if (b) return b;
          }
        }
        return '';
      };

      if (msg.payload?.body?.data) {
        body = Buffer.from(msg.payload.body.data, 'base64').toString('utf8');
      } else if (msg.payload?.parts) {
        body = extractBody(msg.payload);
      }

      // Use Claude to extract tasks
      const taskPrompt = `Extract all tasks and action items from this email. Return as JSON array with format:
[{"content": "task description", "priority": "high|medium|low", "person": "name if mentioned"}]

From: ${getHeader('From')}
Subject: ${getHeader('Subject')}

${body.substring(0, 3000)}`;

      const responseText = await callClaude(config.claudeKey || '', taskPrompt, 500);

      // Parse tasks
      let tasks: any[] = [];
      try {
        const jsonMatch = responseText.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          tasks = JSON.parse(jsonMatch[0]);
        }
      } catch (e) {
        console.error('[email] Failed to parse tasks JSON:', e);
      }

      // Save tasks to brain
      for (const task of tasks) {
        await localDb.addItem({
          content: task.content,
          type: 'task',
          priority: task.priority || 'medium',
          person: task.person,
          source: 'email',
          confidence: 85,
        });
      }

      return { success: true, tasks };
    } catch (e: any) {
      console.error('[email] Failed to extract tasks:', e);
      return { success: false, error: e.message };
    }
  });

  // Delete email (move to trash)
  ipcMain.handle('email-delete', async (_, id: string) => {
    try {
      const token = await getGoogleAccessToken();

      await new Promise<void>((resolve, reject) => {
        const req = https.request(
          {
            hostname: 'gmail.googleapis.com',
            path: `/gmail/v1/users/me/messages/${id}/trash`,
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
            },
          },
          (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => {
              if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                resolve();
              } else {
                reject(new Error(data));
              }
            });
          }
        );
        req.on('error', reject);
        req.end();
      });

      console.log(`[email] Moved email ${id} to trash`);
      return { success: true };
    } catch (e: any) {
      console.error('[email] Failed to delete email:', e);
      return { success: false, error: e.message };
    }
  });

  // Legacy handlers for compatibility
  ipcMain.handle('gmail-get-messages', async (_, query?: string, maxResults?: number) => {
    return ipcMain.emit('gmail-messages', _, query, maxResults);
  });

  ipcMain.handle('gmail-get-message', async (_, id: string) => {
    return ipcMain.emit('gmail-get-full', _, id);
  });

  ipcMain.handle('gmail-mark-read', async (_, id: string) => {
    return ipcMain.emit('email-mark-read', _, id);
  });
}
