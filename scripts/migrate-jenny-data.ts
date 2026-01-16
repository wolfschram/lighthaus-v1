#!/usr/bin/env ts-node
// ============================================
// LIGHTHAUS V1 - JENNY DATA MIGRATION
// Migrates data from Jenny to Lighthaus
// ============================================

import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

// ============================================
// CONFIGURATION
// ============================================

const JENNY_APP_PATH = path.join(process.env.HOME || '', 'jenny-app');
const JENNY_PYTHON_PATH = path.join(JENNY_APP_PATH, 'python');
const JENNY_DATA_PATH = path.join(process.env.HOME || '', 'Jenny');
const LIGHTHAUS_DATA_PATH = path.join(process.env.HOME || '', 'Lighthaus');

// ============================================
// MIGRATION FUNCTIONS
// ============================================

async function migrateData(): Promise<void> {
  console.log('🚀 Starting Jenny → Lighthaus migration...\n');
  
  // Ensure Lighthaus folder exists
  if (!fs.existsSync(LIGHTHAUS_DATA_PATH)) {
    fs.mkdirSync(LIGHTHAUS_DATA_PATH, { recursive: true });
  }
  
  // Initialize Lighthaus database
  const dbPath = path.join(LIGHTHAUS_DATA_PATH, 'lighthaus-local.db');
  const db = new Database(dbPath);
  
  // Create tables if needed
  createTables(db);
  
  let totalMigrated = 0;
  
  // Migrate from Jenny's brain.db if it exists
  const jennyBrainPath = path.join(JENNY_DATA_PATH, 'brain.db');
  if (fs.existsSync(jennyBrainPath)) {
    console.log('📦 Found Jenny brain.db, migrating...');
    totalMigrated += migrateFromBrainDb(db, jennyBrainPath);
  }
  
  // Migrate from legacy JSON files
  totalMigrated += migrateJsonFile(db, 'tasks_enhanced.json', 'task');
  totalMigrated += migrateJsonFile(db, 'commitments.json', 'promise');
  totalMigrated += migrateJsonFile(db, 'memory_enhanced.json', 'memory');
  totalMigrated += migrateJsonFile(db, 'notes.json', 'note');
  
  // Copy recordings folder
  copyRecordings();
  
  // Migrate config
  migrateConfig();
  
  db.close();
  
  console.log(`\n✅ Migration complete! Migrated ${totalMigrated} items.`);
  console.log(`📁 Lighthaus data folder: ${LIGHTHAUS_DATA_PATH}`);
}

function createTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      content TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      source TEXT DEFAULT 'migration',
      confidence INTEGER,
      priority TEXT DEFAULT 'medium',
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
    );
    
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      relationship TEXT,
      context TEXT,
      metadata TEXT DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    
    CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
    CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
  `);
}

function migrateFromBrainDb(lighthausDb: Database.Database, jennyBrainPath: string): number {
  try {
    const jennyDb = new Database(jennyBrainPath, { readonly: true });
    
    // Get all items from Jenny's brain.db
    const items = jennyDb.prepare('SELECT * FROM items').all() as any[];
    
    const insertStmt = lighthausDb.prepare(`
      INSERT OR IGNORE INTO items (id, content, type, status, source, metadata, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'migration', ?, ?, ?)
    `);
    
    let count = 0;
    for (const item of items) {
      try {
        insertStmt.run(
          item.id || uuidv4(),
          item.content,
          mapType(item.type),
          item.status || 'active',
          item.metadata || '{}',
          item.created_at || new Date().toISOString(),
          item.updated_at || new Date().toISOString()
        );
        count++;
      } catch (err) {
        // Item may already exist, skip
      }
    }
    
    jennyDb.close();
    console.log(`   ✓ Migrated ${count} items from brain.db`);
    return count;
    
  } catch (error) {
    console.error('   ✗ Error migrating brain.db:', error);
    return 0;
  }
}

function migrateJsonFile(db: Database.Database, filename: string, type: string): number {
  const filePath = path.join(JENNY_PYTHON_PATH, filename);
  
  if (!fs.existsSync(filePath)) {
    console.log(`   - Skipping ${filename} (not found)`);
    return 0;
  }
  
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const items = Array.isArray(data) ? data : (data.items || data.tasks || data.commitments || data.memories || data.notes || []);
    
    const insertStmt = db.prepare(`
      INSERT OR IGNORE INTO items (id, content, type, status, source, priority, person, deadline, metadata, created_at)
      VALUES (?, ?, ?, ?, 'migration', ?, ?, ?, ?, ?)
    `);
    
    let count = 0;
    for (const item of items) {
      const content = item.content || item.text || item.description || item.task || item.commitment || item.memory || item.note || JSON.stringify(item);
      
      if (!content || content.length < 3) continue;
      
      try {
        insertStmt.run(
          item.id || uuidv4(),
          content,
          type,
          item.status || item.done ? 'done' : 'active',
          item.priority || 'medium',
          item.person || item.who || null,
          item.deadline || item.dueDate || item.due || null,
          JSON.stringify(item.metadata || {}),
          item.created_at || item.createdAt || item.timestamp || new Date().toISOString()
        );
        count++;
      } catch (err) {
        // Skip duplicates
      }
    }
    
    console.log(`   ✓ Migrated ${count} items from ${filename}`);
    return count;
    
  } catch (error) {
    console.error(`   ✗ Error migrating ${filename}:`, error);
    return 0;
  }
}

function copyRecordings(): void {
  const jennyRecordings = path.join(JENNY_DATA_PATH, 'recordings');
  const lighthausRecordings = path.join(LIGHTHAUS_DATA_PATH, 'recordings');
  
  if (!fs.existsSync(jennyRecordings)) {
    console.log('   - No recordings folder to migrate');
    return;
  }
  
  try {
    // Create symlink instead of copying (saves space)
    if (!fs.existsSync(lighthausRecordings)) {
      fs.symlinkSync(jennyRecordings, lighthausRecordings);
      console.log('   ✓ Linked recordings folder');
    } else {
      console.log('   - Recordings folder already exists');
    }
  } catch (error) {
    console.error('   ✗ Error linking recordings:', error);
  }
}

function migrateConfig(): void {
  const jennyConfigPath = path.join(
    process.env.HOME || '',
    'Library', 'Application Support', 'jenny', 'jenny-config.json'
  );
  
  if (!fs.existsSync(jennyConfigPath)) {
    console.log('   - No Jenny config to migrate');
    return;
  }
  
  try {
    const jennyConfig = JSON.parse(fs.readFileSync(jennyConfigPath, 'utf-8'));
    
    const lighthausConfigPath = path.join(
      process.env.HOME || '',
      'Library', 'Application Support', 'lighthaus', 'lighthaus-config.json'
    );
    
    const lighthausConfigDir = path.dirname(lighthausConfigPath);
    if (!fs.existsSync(lighthausConfigDir)) {
      fs.mkdirSync(lighthausConfigDir, { recursive: true });
    }
    
    const lighthausConfig = {
      dataFolder: LIGHTHAUS_DATA_PATH,
      claudeKey: jennyConfig.claudeKey,
      openaiKey: jennyConfig.openaiKey,
      googleCredentials: jennyConfig.googleCredentials,
      googleTokens: jennyConfig.googleTokens,
      transcriptionMethod: jennyConfig.transcriptionMethod || 'whisper',
      enableDiarization: jennyConfig.enableDiarization || false,
      includeMemoryInAI: jennyConfig.includeMemoryInAI !== false,
      autoExtractMemory: jennyConfig.autoExtractMemory !== false,
    };
    
    fs.writeFileSync(lighthausConfigPath, JSON.stringify(lighthausConfig, null, 2));
    console.log('   ✓ Migrated config file');
    
  } catch (error) {
    console.error('   ✗ Error migrating config:', error);
  }
}

function mapType(jennyType: string): string {
  const typeMap: Record<string, string> = {
    'task': 'task',
    'commitment': 'promise',
    'promise': 'promise',
    'memory': 'memory',
    'note': 'note',
    'decision': 'note',
    'transcript': 'transcript',
  };
  return typeMap[jennyType?.toLowerCase()] || 'note';
}

// ============================================
// RUN MIGRATION
// ============================================

migrateData().catch(console.error);
