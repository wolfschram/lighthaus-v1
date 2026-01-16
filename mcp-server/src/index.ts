import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import * as https from "https";
import { homedir } from "os";
import Database from "better-sqlite3";

// ═══════════════════════════════════════════════════════════════════
// LIGHTHAUS MCP SERVER
// Provides Claude access to Lighthaus brain, calendar, email, and more
// ═══════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────
// DATA PATHS
// ─────────────────────────────────────────────────────
const LIGHTHAUS_DIR = path.join(homedir(), "Lighthaus");
const DB_PATH = path.join(LIGHTHAUS_DIR, "lighthaus-local.db");
const CONFIG_DIR = process.platform === "darwin"
  ? path.join(homedir(), "Library", "Application Support", "lighthaus")
  : path.join(homedir(), ".lighthaus");
const TOKENS_PATH = path.join(CONFIG_DIR, "google-tokens.json");

// ─────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────
function readJsonFile<T>(filepath: string, defaultValue: T): T {
  try {
    if (fs.existsSync(filepath)) {
      return JSON.parse(fs.readFileSync(filepath, "utf8")) as T;
    }
  } catch (e) {
    console.error(`Error reading ${filepath}:`, e);
  }
  return defaultValue;
}

interface GoogleTokens {
  access_token: string;
  refresh_token: string;
  expiry_date: number;
}

async function getGoogleAccessToken(): Promise<string> {
  const tokens = readJsonFile<GoogleTokens | null>(TOKENS_PATH, null);
  if (!tokens?.access_token) {
    throw new Error("Not authenticated with Google. Connect Google in Lighthaus settings first.");
  }
  return tokens.access_token;
}

async function googleApi<T>(endpoint: string): Promise<T> {
  const token = await getGoogleAccessToken();
  const url = endpoint.startsWith("http") ? endpoint : `https://www.googleapis.com${endpoint}`;

  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = https.request({
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    }, res => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(data));
        } else {
          reject(new Error(`API error ${res.statusCode}: ${data}`));
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function getDb(): Database.Database {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Lighthaus database not found at ${DB_PATH}. Start Lighthaus app first.`);
  }
  return new Database(DB_PATH, { readonly: true });
}

// ─────────────────────────────────────────────────────
// MCP SERVER SETUP
// ─────────────────────────────────────────────────────
const server = new McpServer({
  name: "lighthaus",
  version: "1.0.0"
});

// ═══════════════════════════════════════════════════════════════════
// BRAIN TOOLS - Search, list, and manage knowledge
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_search_brain",
  "Search Lighthaus brain (tasks, promises, ideas, memories, notes, transcripts) by keyword",
  {
    query: z.string().min(2).describe("Search query"),
    type: z.enum(["task", "promise", "idea", "memory", "note", "transcript"]).optional().describe("Filter by item type"),
    status: z.enum(["active", "done", "archived"]).optional().describe("Filter by status"),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum results")
  },
  async ({ query, type, status, limit }) => {
    const db = getDb();
    try {
      let sql = `SELECT id, content, type, status, source, confidence, priority, person, deadline,
                        tags, created_at, updated_at
                 FROM items WHERE content LIKE ?`;
      const params: any[] = [`%${query}%`];

      if (type) {
        sql += ` AND type = ?`;
        params.push(type);
      }
      if (status) {
        sql += ` AND status = ?`;
        params.push(status);
      }

      sql += ` ORDER BY updated_at DESC LIMIT ?`;
      params.push(limit);

      const results = db.prepare(sql).all(...params) as any[];

      if (results.length === 0) {
        return { content: [{ type: "text", text: `No items found matching "${query}"` }] };
      }

      const formatted = results.map(r => ({
        id: r.id,
        type: r.type,
        content: r.content.substring(0, 200) + (r.content.length > 200 ? "..." : ""),
        status: r.status,
        priority: r.priority,
        person: r.person,
        deadline: r.deadline,
        created: r.created_at
      }));

      return {
        content: [{ type: "text", text: `Found ${results.length} items:\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_list_tasks",
  "List active tasks from Lighthaus brain",
  {
    include_done: z.boolean().default(false).describe("Include completed tasks"),
    priority: z.enum(["high", "medium", "low"]).optional().describe("Filter by priority"),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum results")
  },
  async ({ include_done, priority, limit }) => {
    const db = getDb();
    try {
      let sql = `SELECT id, content, status, priority, person, deadline, created_at
                 FROM items WHERE type = 'task'`;
      const params: any[] = [];

      if (!include_done) {
        sql += ` AND status = 'active'`;
      }
      if (priority) {
        sql += ` AND priority = ?`;
        params.push(priority);
      }

      sql += ` ORDER BY
               CASE priority
                 WHEN 'high' THEN 1
                 WHEN 'medium' THEN 2
                 ELSE 3
               END,
               deadline ASC NULLS LAST,
               created_at DESC
               LIMIT ?`;
      params.push(limit);

      const tasks = db.prepare(sql).all(...params) as any[];

      if (tasks.length === 0) {
        return { content: [{ type: "text", text: "No tasks found" }] };
      }

      const formatted = tasks.map(t => ({
        id: t.id,
        task: t.content,
        priority: t.priority || "medium",
        status: t.status,
        person: t.person,
        deadline: t.deadline,
        created: t.created_at
      }));

      return {
        content: [{ type: "text", text: `${tasks.length} tasks:\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_list_promises",
  "List promises (commitments made to/from others) from Lighthaus brain",
  {
    include_done: z.boolean().default(false).describe("Include fulfilled promises"),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum results")
  },
  async ({ include_done, limit }) => {
    const db = getDb();
    try {
      let sql = `SELECT id, content, status, person, deadline, created_at
                 FROM items WHERE type = 'promise'`;

      if (!include_done) {
        sql += ` AND status = 'active'`;
      }

      sql += ` ORDER BY deadline ASC NULLS LAST, created_at DESC LIMIT ?`;

      const promises = db.prepare(sql).all(limit) as any[];

      if (promises.length === 0) {
        return { content: [{ type: "text", text: "No promises found" }] };
      }

      const formatted = promises.map(p => ({
        id: p.id,
        promise: p.content,
        person: p.person,
        deadline: p.deadline,
        status: p.status,
        created: p.created_at
      }));

      return {
        content: [{ type: "text", text: `${promises.length} promises:\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_get_memories_about",
  "Get memories and notes about a specific person or topic",
  {
    topic: z.string().min(2).describe("Person name or topic to search for")
  },
  async ({ topic }) => {
    const db = getDb();
    try {
      const sql = `SELECT id, content, type, created_at
                   FROM items
                   WHERE (type IN ('memory', 'note') OR person LIKE ?)
                   AND (content LIKE ? OR person LIKE ?)
                   ORDER BY created_at DESC LIMIT 30`;

      const results = db.prepare(sql).all(`%${topic}%`, `%${topic}%`, `%${topic}%`) as any[];

      if (results.length === 0) {
        return { content: [{ type: "text", text: `No memories found about "${topic}"` }] };
      }

      const formatted = results.map(r => ({
        type: r.type,
        content: r.content,
        date: r.created_at
      }));

      return {
        content: [{ type: "text", text: `Found ${results.length} items about "${topic}":\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_get_brain_stats",
  "Get statistics about the Lighthaus brain",
  {},
  async () => {
    const db = getDb();
    try {
      const stats = db.prepare(`
        SELECT
          type,
          status,
          COUNT(*) as count
        FROM items
        GROUP BY type, status
      `).all() as any[];

      const totals: Record<string, Record<string, number>> = {};
      stats.forEach(s => {
        if (!totals[s.type]) totals[s.type] = {};
        totals[s.type][s.status] = s.count;
      });

      const people = db.prepare(`SELECT COUNT(*) as count FROM people`).get() as any;
      const recordings = db.prepare(`SELECT COUNT(*) as count FROM recordings`).get() as any;

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            items_by_type_and_status: totals,
            total_people: people?.count || 0,
            total_recordings: recordings?.count || 0
          }, null, 2)
        }]
      };
    } finally {
      db.close();
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// PEOPLE TOOLS
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_list_people",
  "List all people mentioned in Lighthaus",
  {
    limit: z.number().int().min(1).max(100).default(50).describe("Maximum results")
  },
  async ({ limit }) => {
    const db = getDb();
    try {
      const people = db.prepare(`
        SELECT id, name, relationship, context, email, phone, mention_count,
               first_mentioned, last_mentioned
        FROM people
        ORDER BY mention_count DESC, last_mentioned DESC
        LIMIT ?
      `).all(limit) as any[];

      if (people.length === 0) {
        return { content: [{ type: "text", text: "No people found in brain" }] };
      }

      const formatted = people.map(p => ({
        name: p.name,
        relationship: p.relationship,
        context: p.context,
        mentions: p.mention_count,
        last_mentioned: p.last_mentioned
      }));

      return {
        content: [{ type: "text", text: `${people.length} people:\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_get_person_context",
  "Get full context about a person including all related items",
  {
    name: z.string().describe("Person's name to look up")
  },
  async ({ name }) => {
    const db = getDb();
    try {
      // Find person
      const person = db.prepare(`
        SELECT * FROM people WHERE name LIKE ? LIMIT 1
      `).get(`%${name}%`) as any;

      if (!person) {
        return { content: [{ type: "text", text: `No person found matching "${name}"` }] };
      }

      // Find related items
      const items = db.prepare(`
        SELECT type, content, status, created_at
        FROM items
        WHERE person LIKE ? OR content LIKE ?
        ORDER BY created_at DESC
        LIMIT 20
      `).all(`%${name}%`, `%${name}%`) as any[];

      const context = {
        person: {
          name: person.name,
          relationship: person.relationship,
          context: person.context,
          email: person.email,
          phone: person.phone,
          mentions: person.mention_count,
          first_mentioned: person.first_mentioned,
          last_mentioned: person.last_mentioned
        },
        related_items: items.map(i => ({
          type: i.type,
          content: i.content.substring(0, 150),
          status: i.status,
          date: i.created_at
        }))
      };

      return {
        content: [{ type: "text", text: JSON.stringify(context, null, 2) }]
      };
    } finally {
      db.close();
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// CALENDAR TOOLS (Google Calendar)
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_calendar_today",
  "Get today's calendar events",
  {},
  async () => {
    try {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

      const response = await googleApi<{ items: any[] }>(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(start)}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime`
      );

      const events = (response.items || []).map(e => ({
        title: e.summary || "No Title",
        start: e.start?.dateTime || e.start?.date,
        end: e.end?.dateTime || e.end?.date,
        location: e.location,
        attendees: e.attendees?.map((a: any) => a.email).slice(0, 5)
      }));

      if (events.length === 0) {
        return { content: [{ type: "text", text: "No events scheduled for today" }] };
      }

      return {
        content: [{ type: "text", text: `${events.length} events today:\n\n${JSON.stringify(events, null, 2)}` }]
      };
    } catch (e: any) {
      return { content: [{ type: "text", text: `Calendar error: ${e.message}` }] };
    }
  }
);

server.tool(
  "lighthaus_calendar_upcoming",
  "Get upcoming calendar events",
  {
    days: z.number().int().min(1).max(30).default(7).describe("Number of days to look ahead")
  },
  async ({ days }) => {
    try {
      const now = new Date();
      const end = new Date(now.getTime() + days * 86400000).toISOString();

      const response = await googleApi<{ items: any[] }>(
        `/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now.toISOString())}&timeMax=${encodeURIComponent(end)}&singleEvents=true&orderBy=startTime&maxResults=50`
      );

      const events = (response.items || []).map(e => ({
        title: e.summary || "No Title",
        start: e.start?.dateTime || e.start?.date,
        end: e.end?.dateTime || e.end?.date,
        location: e.location
      }));

      if (events.length === 0) {
        return { content: [{ type: "text", text: `No events in the next ${days} days` }] };
      }

      return {
        content: [{ type: "text", text: `${events.length} upcoming events:\n\n${JSON.stringify(events, null, 2)}` }]
      };
    } catch (e: any) {
      return { content: [{ type: "text", text: `Calendar error: ${e.message}` }] };
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// EMAIL TOOLS (Gmail)
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_email_recent",
  "Get recent emails from Gmail",
  {
    limit: z.number().int().min(1).max(20).default(10).describe("Number of emails to fetch"),
    query: z.string().optional().describe("Optional Gmail search query (e.g., 'from:boss@company.com')")
  },
  async ({ limit, query }) => {
    try {
      let url = `/gmail/v1/users/me/messages?maxResults=${limit}`;
      if (query) {
        url += `&q=${encodeURIComponent(query)}`;
      }

      const response = await googleApi<{ messages: { id: string }[] }>(url);

      if (!response.messages || response.messages.length === 0) {
        return { content: [{ type: "text", text: "No emails found" }] };
      }

      // Fetch details for each email
      const emails = await Promise.all(
        response.messages.slice(0, limit).map(async (m: { id: string }) => {
          const msg = await googleApi<any>(`/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
          const headers = msg.payload?.headers || [];
          return {
            id: m.id,
            from: headers.find((h: any) => h.name === "From")?.value || "",
            subject: headers.find((h: any) => h.name === "Subject")?.value || "",
            date: headers.find((h: any) => h.name === "Date")?.value || "",
            snippet: msg.snippet?.substring(0, 100)
          };
        })
      );

      return {
        content: [{ type: "text", text: `${emails.length} emails:\n\n${JSON.stringify(emails, null, 2)}` }]
      };
    } catch (e: any) {
      return { content: [{ type: "text", text: `Email error: ${e.message}` }] };
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// RECORDING/TRANSCRIPT TOOLS
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_list_recordings",
  "List recent voice recordings from Lighthaus",
  {
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum results")
  },
  async ({ limit }) => {
    const db = getDb();
    try {
      const recordings = db.prepare(`
        SELECT id, file_path, duration_seconds, has_tasks, has_promises,
               has_decisions, status, recorded_at
        FROM recordings
        ORDER BY recorded_at DESC
        LIMIT ?
      `).all(limit) as any[];

      if (recordings.length === 0) {
        return { content: [{ type: "text", text: "No recordings found" }] };
      }

      const formatted = recordings.map(r => ({
        id: r.id,
        date: r.recorded_at,
        duration: `${Math.floor(r.duration_seconds / 60)}:${(r.duration_seconds % 60).toString().padStart(2, '0')}`,
        has_tasks: r.has_tasks === 1,
        has_promises: r.has_promises === 1,
        has_decisions: r.has_decisions === 1,
        status: r.status
      }));

      return {
        content: [{ type: "text", text: `${recordings.length} recordings:\n\n${JSON.stringify(formatted, null, 2)}` }]
      };
    } finally {
      db.close();
    }
  }
);

server.tool(
  "lighthaus_get_transcript",
  "Get full transcript of a recording",
  {
    recording_id: z.string().describe("Recording ID to fetch transcript for")
  },
  async ({ recording_id }) => {
    const db = getDb();
    try {
      const recording = db.prepare(`
        SELECT transcript, recorded_at, duration_seconds
        FROM recordings
        WHERE id = ?
      `).get(recording_id) as any;

      if (!recording) {
        return { content: [{ type: "text", text: `Recording ${recording_id} not found` }] };
      }

      if (!recording.transcript) {
        return { content: [{ type: "text", text: "No transcript available for this recording" }] };
      }

      return {
        content: [{
          type: "text",
          text: `Recording from ${recording.recorded_at} (${Math.floor(recording.duration_seconds / 60)} minutes):\n\n${recording.transcript}`
        }]
      };
    } finally {
      db.close();
    }
  }
);

// ═══════════════════════════════════════════════════════════════════
// DIGEST TOOL
// ═══════════════════════════════════════════════════════════════════

server.tool(
  "lighthaus_get_latest_digest",
  "Get the most recent morning digest",
  {},
  async () => {
    const db = getDb();
    try {
      const digest = db.prepare(`
        SELECT content, digest_date, created_at
        FROM digests
        ORDER BY created_at DESC
        LIMIT 1
      `).get() as any;

      if (!digest) {
        return { content: [{ type: "text", text: "No digest found. Generate one in Lighthaus app." }] };
      }

      return {
        content: [{
          type: "text",
          text: `Digest for ${digest.digest_date}:\n\n${digest.content}`
        }]
      };
    } finally {
      db.close();
    }
  }
);

// ─────────────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────────────
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Lighthaus MCP server running on stdio");
}

main().catch(console.error);
