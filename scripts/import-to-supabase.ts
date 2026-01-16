#!/usr/bin/env npx ts-node
/**
 * Import Jenny transcripts into Supabase with embeddings
 *
 * Usage: npx ts-node scripts/import-to-supabase.ts
 */

import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

// Load .env from project root
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY!;
const OPENAI_KEY = process.env.OPENAI_API_KEY!;

if (!SUPABASE_URL || !SUPABASE_KEY || !OPENAI_KEY) {
  console.error('Missing env vars: SUPABASE_URL, SUPABASE_ANON_KEY, or OPENAI_API_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

interface TranscriptImport {
  metadata: {
    source: string;
    total_transcripts: number;
  };
  transcripts: Array<{
    recorded_at: string;
    content: string;
    source_file: string;
    has_speaker_labels: boolean;
  }>;
}

async function generateEmbedding(text: string): Promise<number[] | null> {
  try {
    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENAI_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'text-embedding-3-small',
        input: text.substring(0, 8000),
      }),
    });

    const data = await response.json() as any;
    if (!response.ok) {
      console.error('Embedding error:', data);
      return null;
    }
    return data.data?.[0]?.embedding || null;
  } catch (error) {
    console.error('Embedding failed:', error);
    return null;
  }
}

function generateId(): string {
  return 'jenny_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  console.log('=== Supabase Transcript Import ===\n');

  // Load consolidated transcripts
  const importPath = path.join(__dirname, '..', 'jenny-transcripts-import.json');
  if (!fs.existsSync(importPath)) {
    console.error('jenny-transcripts-import.json not found. Run consolidation first.');
    process.exit(1);
  }

  const data: TranscriptImport = JSON.parse(fs.readFileSync(importPath, 'utf8'));
  console.log(`Found ${data.transcripts.length} transcripts to import\n`);

  // Test Supabase connection
  const { error: testError } = await supabase.from('items').select('count').limit(1);
  if (testError) {
    console.error('Supabase connection failed:', testError);
    process.exit(1);
  }
  console.log('✓ Supabase connected\n');

  let imported = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < data.transcripts.length; i++) {
    const t = data.transcripts[i];
    const progress = `[${i + 1}/${data.transcripts.length}]`;

    // Check if already exists (by source_file in metadata)
    const { data: existing } = await supabase
      .from('items')
      .select('id')
      .eq('type', 'transcript')
      .ilike('content', `%${t.source_file.split('/').pop()?.replace('.diarized.txt', '')}%`)
      .limit(1);

    if (existing && existing.length > 0) {
      console.log(`${progress} Skipping (exists): ${t.source_file}`);
      skipped++;
      continue;
    }

    // Generate embedding
    console.log(`${progress} Generating embedding for ${t.source_file}...`);
    const embedding = await generateEmbedding(t.content);

    if (!embedding) {
      console.log(`${progress} ✗ Embedding failed, skipping`);
      failed++;
      continue;
    }

    // Insert into Supabase
    const item = {
      id: generateId(),
      content: t.content,
      type: 'transcript',
      status: 'active',
      source: 'import',
      confidence: 100,
      review_needed: false,
      mention_count: 0,
      metadata: JSON.stringify({
        source_file: t.source_file,
        has_speaker_labels: t.has_speaker_labels,
        imported_from: 'jenny-2.0'
      }),
      embedding: embedding,
      created_at: t.recorded_at,
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase.from('items').insert(item);

    if (error) {
      console.log(`${progress} ✗ Insert failed: ${error.message}`);
      failed++;
    } else {
      console.log(`${progress} ✓ Imported: ${t.source_file}`);
      imported++;
    }

    // Rate limit: 200ms between requests
    await sleep(200);
  }

  console.log('\n=== Import Complete ===');
  console.log(`Imported: ${imported}`);
  console.log(`Skipped (existing): ${skipped}`);
  console.log(`Failed: ${failed}`);
}

main().catch(console.error);
