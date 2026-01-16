// ============================================
// LIGHTHAUS V1 - CALENDAR HANDLER
// Real Google Calendar API integration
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

interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  start: string;
  end: string;
  location?: string;
  attendees?: string[];
  isAllDay: boolean;
  calendarId: string;
  calendarName: string;
  color?: string;
  htmlLink?: string;
}

export function registerCalendarHandlers(config: LighthausConfig): void {
  // ============================================
  // GOOGLE CALENDAR API CALLS
  // ============================================

  // Get today's calendar events
  ipcMain.handle('calendar-today', async () => {
    try {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(start)}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime`
      );

      const events = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      console.error('[calendar] Error getting today events:', e);
      return { success: false, error: e.message, events: [] };
    }
  });

  // Get upcoming calendar events
  ipcMain.handle('calendar-upcoming', async (_, days?: number) => {
    try {
      const now = new Date();
      const end = new Date(now.getTime() + (days || 7) * 86400000).toISOString();

      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now.toISOString())}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime&maxResults=50`
      );

      const events = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      console.error('[calendar] Error getting upcoming events:', e);
      return { success: false, error: e.message, events: [] };
    }
  });

  // Get calendar events in a date range
  ipcMain.handle('calendar-range', async (_, startISO: string, endISO: string) => {
    try {
      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(startISO)}&timeMax=${encodeURIComponent(endISO)}&singleEvents=true&orderBy=startTime&maxResults=100`
      );

      const events = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      console.error('[calendar] Error getting range events:', e);
      return { success: false, error: e.message, events: [] };
    }
  });

  // Create a new calendar event
  ipcMain.handle('calendar-create-event', async (_, eventData: any) => {
    try {
      const token = await getGoogleAccessToken();

      const event = {
        summary: eventData.title,
        location: eventData.location || '',
        description: eventData.description || '',
        start: eventData.isAllDay
          ? { date: eventData.start.split('T')[0] }
          : { dateTime: eventData.start, timeZone: 'America/Los_Angeles' },
        end: eventData.isAllDay
          ? { date: eventData.end.split('T')[0] }
          : { dateTime: eventData.end, timeZone: 'America/Los_Angeles' },
        attendees: eventData.attendees?.map((email: string) => ({ email })),
      };

      const result = await new Promise<any>((resolve, reject) => {
        const postData = JSON.stringify(event);
        const req = https.request(
          {
            hostname: 'www.googleapis.com',
            path: '/calendar/v3/calendars/primary/events',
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
              const r = JSON.parse(data);
              if (r.error) {
                reject(new Error(r.error.message));
              } else {
                resolve(r);
              }
            });
          }
        );
        req.on('error', reject);
        req.write(postData);
        req.end();
      });

      return { success: true, event: formatCalendarEvent(result) };
    } catch (e: any) {
      console.error('[calendar] Error creating event:', e);
      return { success: false, error: e.message };
    }
  });

  // ============================================
  // NEW CALENDAR TAB HANDLERS
  // ============================================

  // Check if Google Calendar is connected
  ipcMain.handle('calendar-check-connection', async () => {
    try {
      await getGoogleAccessToken();
      return { connected: true };
    } catch (e) {
      return { connected: false };
    }
  });

  // Connect to Google Calendar (delegates to google-auth)
  ipcMain.handle('calendar-connect', async () => {
    try {
      await getGoogleAccessToken();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: 'Not connected. Use Google Sign In first.' };
    }
  });

  // List events for date range (new format)
  ipcMain.handle('calendar-list', async (_, options: { start: string; end: string }) => {
    try {
      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(options.start)}&timeMax=${encodeURIComponent(options.end)}&singleEvents=true&orderBy=startTime&maxResults=100`
      );

      const events: CalendarEvent[] = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      console.error('[calendar] Failed to list events:', e);
      return { success: false, error: e.message, events: [] };
    }
  });

  // Create new calendar event (new format)
  ipcMain.handle('calendar-create', async (_, event: any) => {
    try {
      const token = await getGoogleAccessToken();

      const calEvent = {
        summary: event.title,
        location: event.location || '',
        description: event.description || '',
        start: event.isAllDay
          ? { date: event.start.split('T')[0] }
          : { dateTime: event.start, timeZone: 'America/Los_Angeles' },
        end: event.isAllDay
          ? { date: event.end.split('T')[0] }
          : { dateTime: event.end, timeZone: 'America/Los_Angeles' },
        attendees: event.attendees?.map((email: string) => ({ email })),
      };

      const result = await new Promise<any>((resolve, reject) => {
        const postData = JSON.stringify(calEvent);
        const req = https.request(
          {
            hostname: 'www.googleapis.com',
            path: '/calendar/v3/calendars/primary/events',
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
              const r = JSON.parse(data);
              if (r.error) {
                reject(new Error(r.error.message));
              } else {
                resolve(r);
              }
            });
          }
        );
        req.on('error', reject);
        req.write(postData);
        req.end();
      });

      return { success: true, id: result.id };
    } catch (e: any) {
      console.error('[calendar] Failed to create event:', e);
      return { success: false, error: e.message };
    }
  });

  // Extract meeting notes and action items
  ipcMain.handle('calendar-extract-notes', async (_, eventId: string) => {
    try {
      // Get event details from Google Calendar
      const event = await googleApi(`/calendar/v3/calendars/primary/events/${eventId}`);

      const eventDetails = {
        title: event.summary || 'Unknown Meeting',
        description: event.description || '',
        attendees: event.attendees?.map((a: any) => a.email) || [],
      };

      // If no description/notes, return empty
      if (!eventDetails.description) {
        return {
          success: true,
          tasks: [],
          decisions: [],
          summary: 'No meeting notes found for this event.',
        };
      }

      // Use Claude to extract structured notes
      const notesPrompt = `Extract tasks and key decisions from these meeting notes. Return as JSON:
{
  "tasks": [{"content": "task description", "priority": "high|medium|low", "person": "assigned to"}],
  "decisions": ["decision 1", "decision 2"],
  "summary": "brief meeting summary"
}

Meeting: ${eventDetails.title}
Attendees: ${eventDetails.attendees.join(', ')}
Notes:
${eventDetails.description}`;

      const responseText = await callClaude(config.claudeKey || '', notesPrompt, 500);

      // Parse the response
      let extracted: any = { tasks: [], decisions: [], summary: '' };
      try {
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          extracted = JSON.parse(jsonMatch[0]);
        }
      } catch (e) {
        console.error('[calendar] Failed to parse extraction JSON:', e);
      }

      // Save tasks to brain
      for (const task of extracted.tasks || []) {
        await localDb.addItem({
          content: task.content,
          type: 'task',
          priority: task.priority || 'medium',
          person: task.person,
          source: 'calendar',
          confidence: 85,
          metadata: { meetingId: eventId, meetingTitle: eventDetails.title },
        });
      }

      // Save decisions as memories
      for (const decision of extracted.decisions || []) {
        await localDb.addItem({
          content: decision,
          type: 'memory',
          source: 'calendar',
          confidence: 90,
          metadata: { meetingId: eventId, meetingTitle: eventDetails.title },
        });
      }

      return {
        success: true,
        tasks: extracted.tasks,
        decisions: extracted.decisions,
        summary: extracted.summary,
      };
    } catch (e: any) {
      console.error('[calendar] Failed to extract notes:', e);
      return { success: false, error: e.message };
    }
  });

  // Get single event details
  ipcMain.handle('calendar-get-event', async (_, eventId: string) => {
    try {
      const event = await googleApi(`/calendar/v3/calendars/primary/events/${eventId}`);
      return { success: true, event: formatCalendarEvent(event) };
    } catch (e: any) {
      console.error('[calendar] Failed to get event:', e);
      return { success: false, error: e.message };
    }
  });

  // Delete calendar event
  ipcMain.handle('calendar-delete', async (_, eventId: string) => {
    try {
      const token = await getGoogleAccessToken();

      await new Promise<void>((resolve, reject) => {
        const req = https.request(
          {
            hostname: 'www.googleapis.com',
            path: `/calendar/v3/calendars/primary/events/${eventId}`,
            method: 'DELETE',
            headers: {
              Authorization: 'Bearer ' + token,
            },
          },
          (res) => {
            if (res.statusCode === 204 || res.statusCode === 200) {
              resolve();
            } else {
              let data = '';
              res.on('data', (c) => (data += c));
              res.on('end', () => reject(new Error(data)));
            }
          }
        );
        req.on('error', reject);
        req.end();
      });

      return { success: true };
    } catch (e: any) {
      console.error('[calendar] Failed to delete event:', e);
      return { success: false, error: e.message };
    }
  });

  // Legacy handler aliases
  ipcMain.handle('calendar-get-today', async () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

    try {
      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(start)}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime`
      );
      const events = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      return { success: false, error: e.message, events: [] };
    }
  });

  ipcMain.handle('calendar-get-upcoming', async (_, days?: number) => {
    const now = new Date();
    const end = new Date(now.getTime() + (days || 7) * 86400000).toISOString();

    try {
      const response = await googleApi(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now.toISOString())}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime&maxResults=50`
      );
      const events = (response.items || []).map((e: any) => formatCalendarEvent(e));
      return { success: true, events };
    } catch (e: any) {
      return { success: false, error: e.message, events: [] };
    }
  });
}

// ============================================
// HELPER FUNCTIONS
// ============================================

function formatCalendarEvent(e: any): CalendarEvent {
  const isAllDay = !!e.start?.date;

  return {
    id: e.id,
    title: e.summary || 'No Title',
    description: e.description || '',
    start: isAllDay ? e.start.date : e.start?.dateTime || '',
    end: isAllDay ? e.end.date : e.end?.dateTime || '',
    location: e.location || '',
    attendees: e.attendees?.map((a: any) => a.email) || [],
    isAllDay,
    calendarId: 'primary',
    calendarName: 'Primary',
    color: e.colorId ? getColorForId(e.colorId) : '#4a9eff',
    htmlLink: e.htmlLink,
  };
}

function getColorForId(colorId: string): string {
  // Google Calendar color IDs
  const colors: Record<string, string> = {
    '1': '#a4bdfc', // Lavender
    '2': '#7ae7bf', // Sage
    '3': '#dbadff', // Grape
    '4': '#ff887c', // Flamingo
    '5': '#fbd75b', // Banana
    '6': '#ffb878', // Tangerine
    '7': '#46d6db', // Peacock
    '8': '#e1e1e1', // Graphite
    '9': '#5484ed', // Blueberry
    '10': '#51b749', // Basil
    '11': '#dc2127', // Tomato
  };
  return colors[colorId] || '#4a9eff';
}
