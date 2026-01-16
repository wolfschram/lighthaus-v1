// ============================================
// LIGHTHAUS V1 - LOCAL DATABASE SERVICE
// SQLite Offline Cache
// ============================================

import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { Item, Person, Tag, Recording, Digest, ListOptions } from '../../shared/types';

let db: Database.Database | null = null;

// ============================================
// INITIALIZATION
// ============================================

export async function initLocalDb(dataFolder: string): Promise<void> {
  const dbPath = path.join(dataFolder, 'lighthaus-local.db');
  
  // Ensure directory exists
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  
  db = new Database(dbPath);
  
  // Enable WAL mode for better concurrency
  db.pragma('journal_mode = WAL');
  
  // Create tables
  createTables();
  
  console.log('[local-db] Initialized at:', dbPath);
}

function createTables(): void {
  if (!db) throw new Error('Database not initialized');
  
  // Items table
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      content TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      source TEXT DEFAULT 'manual',
      confidence INTEGER,
      priority TEXT,
      person TEXT,
      deadline TEXT,
      review_needed INTEGER DEFAULT 0,
      mention_count INTEGER DEFAULT 1,
      last_mentioned TEXT,
      metadata TEXT DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      synced_at TEXT,
      is_dirty INTEGER DEFAULT 1
    )
  `);
  
  // Tags table
  db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      color TEXT DEFAULT '#6B7280',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, name)
    )
  `);
  
  // Item-Tags junction
  db.exec(`
    CREATE TABLE IF NOT EXISTS item_tags (
      item_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      PRIMARY KEY (item_id, tag_id),
      FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    )
  `);
  
  // People table
  db.exec(`
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      relationship TEXT,
      context TEXT,
      email TEXT,
      phone TEXT,
      metadata TEXT DEFAULT '{}',
      first_mentioned TEXT DEFAULT CURRENT_TIMESTAMP,
      last_mentioned TEXT DEFAULT CURRENT_TIMESTAMP,
      mention_count INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  // Recordings table
  db.exec(`
    CREATE TABLE IF NOT EXISTS recordings (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      file_path TEXT NOT NULL,
      file_size INTEGER,
      duration_seconds INTEGER,
      transcript TEXT,
      transcript_segments TEXT,
      has_tasks INTEGER DEFAULT 0,
      has_promises INTEGER DEFAULT 0,
      has_decisions INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending',
      error_message TEXT,
      recorded_at TEXT DEFAULT CURRENT_TIMESTAMP,
      transcribed_at TEXT,
      processed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  // Digests table
  db.exec(`
    CREATE TABLE IF NOT EXISTS digests (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      content TEXT NOT NULL,
      digest_date TEXT NOT NULL,
      items_included TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, digest_date)
    )
  `);
  
  // Sync queue table
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      operation TEXT NOT NULL,
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      synced_at TEXT
    )
  `);
  
  // Create indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
    CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
    CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_items_dirty ON items(is_dirty);
    CREATE INDEX IF NOT EXISTS idx_items_review ON items(review_needed);
    CREATE INDEX IF NOT EXISTS idx_people_name ON people(name);
    CREATE INDEX IF NOT EXISTS idx_recordings_date ON recordings(recorded_at DESC);
  `);
  
  console.log('[local-db] Tables created');
}

// ============================================
// ITEMS CRUD
// ============================================

export async function addItem(item: Partial<Item>): Promise<{ success: boolean; id?: string; error?: string }> {
  if (!db) return { success: false, error: 'Database not initialized' };
  
  try {
    const id = item.id || uuidv4();
    const now = new Date().toISOString();
    
    const stmt = db.prepare(`
      INSERT INTO items (id, content, type, status, source, confidence, priority, person, deadline, review_needed, metadata, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    stmt.run(
      id,
      item.content,
      item.type || 'note',
      item.status || 'active',
      item.source || 'manual',
      item.confidence || null,
      item.priority || 'medium',
      item.person || null,
      item.deadline || null,
      item.review_needed ? 1 : 0,
      JSON.stringify(item.metadata || {}),
      now,
      now
    );
    
    // Add to sync queue
    addToSyncQueue('insert', 'items', id, item);
    
    console.log(`[local-db] Added item: ${id}`);
    return { success: true, id };
    
  } catch (error: any) {
    console.error('[local-db] Error adding item:', error);
    return { success: false, error: error.message };
  }
}

export async function getItem(id: string): Promise<{ success: boolean; item?: Item; error?: string }> {
  if (!db) return { success: false, error: 'Database not initialized' };
  
  try {
    const stmt = db.prepare('SELECT * FROM items WHERE id = ?');
    const row = stmt.get(id) as any;
    
    if (!row) {
      return { success: false, error: 'Item not found' };
    }
    
    const item = rowToItem(row);
    return { success: true, item };
    
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function listItems(options?: ListOptions): Promise<{ success: boolean; items: Item[]; total: number }> {
  if (!db) return { success: false, items: [], total: 0 };

  try {
    const limit = options?.limit || 100;
    const offset = options?.offset || 0;
    const type = options?.type;
    const status = options?.status;
    const includeOld = options?.includeOld || false; // New option to include items older than 1 week

    // Calculate 1 week ago date
    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
    const oneWeekAgoISO = oneWeekAgo.toISOString();

    let sql = 'SELECT * FROM items WHERE 1=1';
    const params: any[] = [];

    // Filter to last 7 days by default (unless includeOld is true)
    if (!includeOld) {
      sql += ' AND created_at >= ?';
      params.push(oneWeekAgoISO);
    }

    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }

    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }

    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const stmt = db.prepare(sql);
    const rows = stmt.all(...params) as any[];

    const items = rows.map(rowToItem);

    // Get total count (with same filters)
    let countSql = 'SELECT COUNT(*) as count FROM items WHERE 1=1';
    const countParams: any[] = [];

    if (!includeOld) {
      countSql += ' AND created_at >= ?';
      countParams.push(oneWeekAgoISO);
    }

    if (type) {
      countSql += ' AND type = ?';
      countParams.push(type);
    }
    if (status) {
      countSql += ' AND status = ?';
      countParams.push(status);
    }

    const countStmt = db.prepare(countSql);
    const countRow = countStmt.get(...countParams) as any;

    return { success: true, items, total: countRow.count };

  } catch (error: any) {
    console.error('[local-db] Error listing items:', error);
    return { success: false, items: [], total: 0 };
  }
}

export async function getItemsByType(
  type: string, 
  status?: string, 
  limit?: number
): Promise<{ success: boolean; items: Item[] }> {
  return listItems({ type: type as any, status: status as any, limit });
}

export async function updateItem(id: string, updates: Partial<Item>): Promise<{ success: boolean; error?: string }> {
  if (!db) return { success: false, error: 'Database not initialized' };
  
  try {
    const now = new Date().toISOString();
    const fields: string[] = [];
    const values: any[] = [];
    
    if (updates.content !== undefined) { fields.push('content = ?'); values.push(updates.content); }
    if (updates.type !== undefined) { fields.push('type = ?'); values.push(updates.type); }
    if (updates.status !== undefined) { fields.push('status = ?'); values.push(updates.status); }
    if (updates.priority !== undefined) { fields.push('priority = ?'); values.push(updates.priority); }
    if (updates.person !== undefined) { fields.push('person = ?'); values.push(updates.person); }
    if (updates.deadline !== undefined) { fields.push('deadline = ?'); values.push(updates.deadline); }
    if (updates.review_needed !== undefined) { fields.push('review_needed = ?'); values.push(updates.review_needed ? 1 : 0); }
    if (updates.metadata !== undefined) { fields.push('metadata = ?'); values.push(JSON.stringify(updates.metadata)); }
    
    fields.push('updated_at = ?');
    values.push(now);
    fields.push('is_dirty = ?');
    values.push(1);
    
    values.push(id);
    
    const sql = `UPDATE items SET ${fields.join(', ')} WHERE id = ?`;
    const stmt = db.prepare(sql);
    stmt.run(...values);
    
    // Add to sync queue
    addToSyncQueue('update', 'items', id, updates);
    
    return { success: true };
    
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function deleteItem(id: string): Promise<{ success: boolean; error?: string }> {
  if (!db) return { success: false, error: 'Database not initialized' };
  
  try {
    const stmt = db.prepare('DELETE FROM items WHERE id = ?');
    stmt.run(id);
    
    // Add to sync queue
    addToSyncQueue('delete', 'items', id, { id });
    
    return { success: true };
    
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function searchItems(query: string, options?: ListOptions): Promise<{ success: boolean; results: Item[] }> {
  if (!db) return { success: false, results: [] };
  
  try {
    const limit = options?.limit || 50;
    const type = options?.type;
    
    let sql = 'SELECT * FROM items WHERE content LIKE ?';
    const params: any[] = [`%${query}%`];
    
    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }
    
    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(limit);
    
    const stmt = db.prepare(sql);
    const rows = stmt.all(...params) as any[];
    
    return { success: true, results: rows.map(rowToItem) };
    
  } catch (error: any) {
    return { success: false, results: [] };
  }
}

export async function getReviewQueue(): Promise<{ success: boolean; items: Item[] }> {
  if (!db) return { success: false, items: [] };
  
  try {
    const stmt = db.prepare(`
      SELECT * FROM items 
      WHERE review_needed = 1 AND status = 'active'
      ORDER BY created_at DESC
      LIMIT 50
    `);
    const rows = stmt.all() as any[];
    
    return { success: true, items: rows.map(rowToItem) };
    
  } catch (error: any) {
    return { success: false, items: [] };
  }
}

// ============================================
// PEOPLE
// ============================================

export async function addPerson(person: Partial<Person>): Promise<{ success: boolean; id?: string }> {
  if (!db) return { success: false };
  
  try {
    // Check if person already exists
    const existing = db.prepare('SELECT id FROM people WHERE name = ?').get(person.name) as any;
    if (existing) {
      // Update mention count
      db.prepare('UPDATE people SET mention_count = mention_count + 1, last_mentioned = ? WHERE id = ?')
        .run(new Date().toISOString(), existing.id);
      return { success: true, id: existing.id };
    }
    
    const id = uuidv4();
    const now = new Date().toISOString();
    
    db.prepare(`
      INSERT INTO people (id, name, relationship, context, metadata, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, person.name, person.relationship || null, person.context || null, '{}', now);
    
    return { success: true, id };
    
  } catch (error: any) {
    console.error('[local-db] Error adding person:', error);
    return { success: false };
  }
}

// ============================================
// DIGESTS
// ============================================

export async function saveDigest(digest: Partial<Digest>): Promise<{ success: boolean; id?: string }> {
  if (!db) return { success: false };
  
  try {
    const id = uuidv4();
    
    db.prepare(`
      INSERT OR REPLACE INTO digests (id, content, digest_date, items_included, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      id, 
      digest.content, 
      digest.digest_date, 
      JSON.stringify(digest.items_included || []),
      new Date().toISOString()
    );
    
    return { success: true, id };
    
  } catch (error: any) {
    return { success: false };
  }
}

export async function getLatestDigest(): Promise<{ success: boolean; digest?: Digest }> {
  if (!db) return { success: false };
  
  try {
    const row = db.prepare('SELECT * FROM digests ORDER BY created_at DESC LIMIT 1').get() as any;
    if (!row) return { success: true };
    
    return { 
      success: true, 
      digest: {
        ...row,
        items_included: JSON.parse(row.items_included || '[]')
      }
    };
    
  } catch (error: any) {
    return { success: false };
  }
}

export async function getDigestByDate(date: string): Promise<{ success: boolean; digest?: Digest }> {
  if (!db) return { success: false };
  
  try {
    const row = db.prepare('SELECT * FROM digests WHERE digest_date = ?').get(date) as any;
    if (!row) return { success: true };
    
    return { 
      success: true, 
      digest: {
        ...row,
        items_included: JSON.parse(row.items_included || '[]')
      }
    };
    
  } catch (error: any) {
    return { success: false };
  }
}

// ============================================
// SYNC QUEUE
// ============================================

function addToSyncQueue(operation: string, tableName: string, recordId: string, payload: any): void {
  if (!db) return;
  
  try {
    db.prepare(`
      INSERT INTO sync_queue (id, operation, table_name, record_id, payload, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(uuidv4(), operation, tableName, recordId, JSON.stringify(payload), new Date().toISOString());
  } catch (error) {
    console.error('[local-db] Error adding to sync queue:', error);
  }
}

export async function getSyncQueue(): Promise<any[]> {
  if (!db) return [];
  
  try {
    return db.prepare('SELECT * FROM sync_queue WHERE synced_at IS NULL ORDER BY created_at').all() as any[];
  } catch (error) {
    return [];
  }
}

export async function markSynced(ids: string[]): Promise<void> {
  if (!db || ids.length === 0) return;
  
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(`UPDATE sync_queue SET synced_at = ? WHERE id IN (${placeholders})`)
    .run(new Date().toISOString(), ...ids);
}

// ============================================
// HELPERS
// ============================================

function rowToItem(row: any): Item {
  return {
    id: row.id,
    user_id: row.user_id,
    content: row.content,
    type: row.type,
    status: row.status,
    source: row.source,
    confidence: row.confidence,
    priority: row.priority,
    person: row.person,
    deadline: row.deadline,
    review_needed: Boolean(row.review_needed),
    mention_count: row.mention_count || 1,
    last_mentioned: row.last_mentioned,
    metadata: JSON.parse(row.metadata || '{}'),
    created_at: row.created_at,
    updated_at: row.updated_at,
    synced_at: row.synced_at,
    is_dirty: Boolean(row.is_dirty),
  };
}

// ============================================
// CLOSE
// ============================================

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
    console.log('[local-db] Database closed');
  }
}
