#!/usr/bin/env node
/**
 * Diagnostic script for Supabase/Lighthaus data flow
 *
 * Usage: node scripts/diagnose-supabase.mjs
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

console.log('=== Lighthaus Supabase Diagnostics ===\n');

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('❌ Missing SUPABASE_URL or SUPABASE_ANON_KEY in .env');
  process.exit(1);
}

console.log('✓ Environment variables loaded');
console.log(`  Supabase URL: ${SUPABASE_URL}`);
console.log(`  OpenAI Key: ${OPENAI_KEY ? 'Present' : 'MISSING'}\n`);

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function generateEmbedding(text) {
  if (!OPENAI_KEY) return null;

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

async function runDiagnostics() {
  // 1. Test basic connection
  console.log('--- Test 1: Basic Connection ---');
  const { data: testData, error: testError } = await supabase
    .from('items')
    .select('count')
    .limit(1);

  if (testError) {
    console.log(`❌ Connection failed: ${testError.message}`);
    console.log('   Make sure your Supabase URL and key are correct.\n');
  } else {
    console.log('✓ Basic connection works\n');
  }

  // 2. Count items in database
  console.log('--- Test 2: Items Count ---');
  const { count: totalCount } = await supabase
    .from('items')
    .select('*', { count: 'exact', head: true });

  console.log(`  Total items in database: ${totalCount || 0}`);

  // 3. Count items with embeddings
  console.log('\n--- Test 3: Items with Embeddings ---');
  const { data: allItems, error: itemsError } = await supabase
    .from('items')
    .select('id, content, type, embedding')
    .limit(100);

  if (itemsError) {
    console.log(`❌ Failed to fetch items: ${itemsError.message}`);
  } else {
    const withEmbeddings = allItems?.filter(i => i.embedding !== null).length || 0;
    const withoutEmbeddings = allItems?.filter(i => i.embedding === null).length || 0;

    console.log(`  Items fetched: ${allItems?.length || 0}`);
    console.log(`  With embeddings: ${withEmbeddings}`);
    console.log(`  Without embeddings: ${withoutEmbeddings}`);

    if (withoutEmbeddings > 0) {
      console.log('\n  ⚠️  Some items are missing embeddings - vector search won\'t find them!');
    }
  }

  // 4. Test match_items function directly
  console.log('\n--- Test 4: Vector Search (match_items) ---');
  const testQuery = 'What is my job title?';
  console.log(`  Test query: "${testQuery}"`);

  const embedding = await generateEmbedding(testQuery);
  if (!embedding) {
    console.log('❌ Failed to generate embedding for test query');
  } else {
    console.log('✓ Generated embedding');

    // Try the RPC call
    const { data: matchData, error: matchError } = await supabase.rpc('match_items', {
      query_embedding: embedding,
      match_count: 5,
      filter_type: null,
    });

    if (matchError) {
      console.log(`❌ match_items RPC failed: ${matchError.message}`);
      console.log('   This might be due to RLS (Row Level Security) requiring authentication.');
      console.log('   The function uses auth.uid() which is NULL with anon key.\n');
    } else {
      console.log(`✓ match_items returned ${matchData?.length || 0} results`);
      if (matchData && matchData.length > 0) {
        console.log('  Top results:');
        matchData.slice(0, 3).forEach((item, i) => {
          console.log(`    ${i+1}. [${item.type}] ${item.content?.substring(0, 50)}... (similarity: ${item.similarity?.toFixed(3)})`);
        });
      }
    }
  }

  // 5. Try direct vector search (bypassing the function)
  console.log('\n--- Test 5: Direct Vector Query (bypass RLS function) ---');
  if (embedding) {
    // This is a raw query that bypasses the function
    const { data: directData, error: directError } = await supabase
      .from('items')
      .select('id, content, type')
      .not('embedding', 'is', null)
      .limit(5);

    if (directError) {
      console.log(`❌ Direct query failed: ${directError.message}`);
    } else {
      console.log(`✓ Direct query returned ${directData?.length || 0} items with embeddings`);
    }
  }

  // 6. Check if transcripts are being saved
  console.log('\n--- Test 6: Recent Transcripts ---');
  const { data: transcripts, error: transcriptError } = await supabase
    .from('items')
    .select('id, content, embedding, created_at')
    .eq('type', 'transcript')
    .order('created_at', { ascending: false })
    .limit(5);

  if (transcriptError) {
    console.log(`❌ Failed to fetch transcripts: ${transcriptError.message}`);
  } else {
    console.log(`  Recent transcripts: ${transcripts?.length || 0}`);
    if (transcripts && transcripts.length > 0) {
      transcripts.forEach((t, i) => {
        const hasEmb = t.embedding !== null ? '✓' : '❌';
        console.log(`    ${i+1}. ${hasEmb} ${t.content?.substring(0, 40)}... (${t.created_at})`);
      });
    }
  }

  // Summary
  console.log('\n=== Summary ===');
  console.log('');

  const itemsWithEmbeddings = allItems?.filter(i => i.embedding !== null).length || 0;

  if (itemsWithEmbeddings === 0) {
    console.log('❌ PROBLEM: No items have embeddings!');
    console.log('   Vector search cannot work without embeddings.');
    console.log('   Solution: Run the import script or check that embeddings are being generated.');
  } else {
    console.log(`✓ ${itemsWithEmbeddings} items have embeddings`);
  }

  console.log('');
  console.log('⚠️  NOTE: The match_items function requires authentication (auth.uid()).');
  console.log('   For anonymous access, you need to modify the function or disable RLS.');
  console.log('');
  console.log('To fix, run this SQL in Supabase SQL Editor:');
  console.log('');
  console.log(`
-- Option 1: Create a public version of match_items that doesn't require auth
CREATE OR REPLACE FUNCTION match_items_public(
  query_embedding vector(1536),
  match_count INT DEFAULT 10,
  filter_type TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  content TEXT,
  type TEXT,
  status TEXT,
  person TEXT,
  deadline TIMESTAMPTZ,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    items.id,
    items.content,
    items.type,
    items.status,
    items.person,
    items.deadline,
    1 - (items.embedding <=> query_embedding) AS similarity
  FROM items
  WHERE
    items.embedding IS NOT NULL
    AND (filter_type IS NULL OR items.type = filter_type)
    AND items.status = 'active'
  ORDER BY items.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Option 2: Disable RLS on items table (less secure but simpler)
-- ALTER TABLE items DISABLE ROW LEVEL SECURITY;
`);
}

runDiagnostics().catch(console.error);
