#!/usr/bin/env npx ts-node
/**
 * Import Jenny transcripts into Lighthaus brain
 *
 * This script reads the consolidated transcripts and:
 * 1. Adds each transcript as a 'transcript' type item in the brain
 * 2. Optionally runs AI extraction to pull out tasks/promises/ideas
 *
 * Usage:
 *   npx ts-node scripts/import-jenny-transcripts.ts
 *   npx ts-node scripts/import-jenny-transcripts.ts --extract  # Also extract items
 */

import * as fs from 'fs';
import * as path from 'path';

// Since we can't use the IPC handlers directly from a script,
// we'll generate SQL statements that can be run against the database

const INPUT_FILE = path.join(__dirname, '..', 'jenny-transcripts-import.json');
const OUTPUT_SQL = path.join(__dirname, '..', 'jenny-transcripts-import.sql');
const OUTPUT_ITEMS = path.join(__dirname, '..', 'jenny-transcripts-items.json');

interface TranscriptImport {
  metadata: {
    source: string;
    exported_at: string;
    total_transcripts: number;
    date_range: { start: string; end: string };
  };
  transcripts: Array<{
    recorded_at: string;
    content: string;
    source_file: string;
    has_speaker_labels: boolean;
    type: string;
  }>;
}

function generateId(): string {
  return 'jenny_' + Math.random().toString(36).substring(2, 15);
}

function escapeSQL(str: string): string {
  return str.replace(/'/g, "''");
}

function main() {
  console.log('Reading consolidated transcripts...');
  const data: TranscriptImport = JSON.parse(fs.readFileSync(INPUT_FILE, 'utf-8'));

  console.log(`Found ${data.transcripts.length} transcripts`);

  // Generate items for bulk import via the UI
  const items: any[] = [];

  for (const transcript of data.transcripts) {
    items.push({
      id: generateId(),
      content: transcript.content,
      type: 'transcript',
      status: 'active',
      source: 'import',
      confidence: 100,
      review_needed: false,
      mention_count: 0,
      metadata: {
        source_file: transcript.source_file,
        has_speaker_labels: transcript.has_speaker_labels,
        imported_from: 'jenny-2.0'
      },
      created_at: transcript.recorded_at,
      updated_at: new Date().toISOString()
    });
  }

  // Write items JSON for app import
  fs.writeFileSync(OUTPUT_ITEMS, JSON.stringify(items, null, 2));
  console.log(`Generated ${items.length} items at ${OUTPUT_ITEMS}`);

  // Generate SQL for direct database import
  const sqlLines: string[] = [
    '-- Jenny Transcripts Import',
    `-- Generated: ${new Date().toISOString()}`,
    `-- Total items: ${items.length}`,
    ''
  ];

  for (const item of items) {
    sqlLines.push(`INSERT OR REPLACE INTO items (id, content, type, status, source, confidence, review_needed, mention_count, metadata, created_at, updated_at) VALUES (
  '${item.id}',
  '${escapeSQL(item.content)}',
  '${item.type}',
  '${item.status}',
  '${item.source}',
  ${item.confidence},
  0,
  0,
  '${escapeSQL(JSON.stringify(item.metadata))}',
  '${item.created_at}',
  '${item.updated_at}'
);`);
  }

  fs.writeFileSync(OUTPUT_SQL, sqlLines.join('\n'));
  console.log(`Generated SQL at ${OUTPUT_SQL}`);

  console.log('\n=== Import Instructions ===');
  console.log('Option 1: Use the Lighthaus Settings UI');
  console.log('  - Go to Settings > Import Starter Data');
  console.log('  - The app will process these transcripts');
  console.log('');
  console.log('Option 2: Direct SQL import');
  console.log(`  sqlite3 ~/Lighthaus/lighthaus-local.db < ${OUTPUT_SQL}`);
  console.log('');
  console.log('Option 3: Use brain.bulkImport() API');
  console.log(`  const items = require('${OUTPUT_ITEMS}');`);
  console.log('  await window.lighthaus.brain.bulkImport(items);');
}

main();
