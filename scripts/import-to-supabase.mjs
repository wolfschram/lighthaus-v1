#!/usr/bin/env node
/**
 * Import Jenny transcripts into Supabase with embeddings
 *
 * Usage: node scripts/import-to-supabase.mjs
 */

import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env manually
const envPath = path.join(__dirname, '..', '.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const env = {};
envContent.split('\n').forEach(line => {
  const match = line.match(/^([^#=]+)=(.*)$/);
  if (match) {
    env[match[1].trim()] = match[2].trim();
  }
});

const SUPABASE_URL = env.SUPABASE_URL;
const SUPABASE_KEY = env.SUPABASE_ANON_KEY;
const OPENAI_KEY = env.OPENAI_API_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY || !OPENAI_KEY) {
  console.error('Missing env vars: SUPABASE_URL, SUPABASE_ANON_KEY, or OPENAI_API_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function generateEmbedding(text) {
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

    const data = await response.json();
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

function generateId() {
  return 'jenny_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

async function sleep(ms) {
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

  const data = JSON.parse(fs.readFileSync(importPath, 'utf8'));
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
      metadata: {
        source_file: t.source_file,
        has_speaker_labels: t.has_speaker_labels,
        imported_from: 'jenny-2.0'
      },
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

    // Rate limit: 250ms between requests
    await sleep(250);
  }

  console.log('\n=== Import Complete ===');
  console.log(`Imported: ${imported}`);
  console.log(`Skipped (existing): ${skipped}`);
  console.log(`Failed: ${failed}`);
}

main().catch(console.error);
