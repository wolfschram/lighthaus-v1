/**
 * embedding-service.ts - Generate embeddings for Lighthaus vector search
 * Uses OpenAI text-embedding-3-small (1536 dimensions)
 */

import * as fs from 'fs';
import * as path from 'path';
import { homedir } from 'os';

interface EmbeddingResult {
  embedding: number[];
  model: string;
  dimensions: number;
}

interface LighthausConfig {
  openaiKey?: string;
  claudeKey?: string;
  dataFolder?: string;
  [key: string]: any;
}

// Rate limiter
let lastRequestTime = 0;
const MIN_REQUEST_INTERVAL = 200; // 5 requests/second

/**
 * Get OpenAI API key from lighthaus config
 */
function getApiKey(): string {
  try {
    // Check environment first
    if (process.env.OPENAI_API_KEY) {
      return process.env.OPENAI_API_KEY;
    }

    // Config path depends on platform
    const configDir = process.platform === 'darwin'
      ? path.join(homedir(), 'Library', 'Application Support', 'lighthaus')
      : path.join(homedir(), '.lighthaus');

    const configPath = path.join(configDir, 'lighthaus-config.json');

    if (!fs.existsSync(configPath)) {
      // Try .env file in lighthaus data folder
      const envPath = path.join(homedir(), 'Lighthaus', 'lighthaus-v1', '.env');
      if (fs.existsSync(envPath)) {
        const envContent = fs.readFileSync(envPath, 'utf8');
        const match = envContent.match(/OPENAI_API_KEY=(.+)/);
        if (match) return match[1].trim();
      }
      throw new Error(`Config file not found at ${configPath}`);
    }

    const config: LighthausConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

    if (!config.openaiKey) {
      throw new Error('openaiKey not found in lighthaus-config.json');
    }

    return config.openaiKey;
  } catch (error) {
    console.error('[embedding] Error reading config:', error);
    throw error;
  }
}

/**
 * Rate limit requests
 */
async function rateLimit(): Promise<void> {
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;

  if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, MIN_REQUEST_INTERVAL - timeSinceLastRequest));
  }

  lastRequestTime = Date.now();
}

/**
 * Retry with exponential backoff
 */
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxAttempts: number = 3,
  baseDelay: number = 1000
): Promise<T> {
  let lastError: Error;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;
      console.error(`[embedding] Attempt ${attempt}/${maxAttempts} failed:`, error);

      if (attempt < maxAttempts) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError!;
}

/**
 * Generate embedding for text using OpenAI
 */
export async function generateEmbedding(text: string, apiKey?: string): Promise<EmbeddingResult> {
  if (!text || text.trim().length === 0) {
    throw new Error('Text cannot be empty');
  }

  const key = apiKey || getApiKey();

  // Truncate to reasonable length (~8000 chars = ~2000 tokens)
  const truncated = text.substring(0, 8000);

  return retryWithBackoff(async () => {
    await rateLimit();

    const response = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'text-embedding-3-small',
        input: truncated
      })
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;

    if (!data.data?.[0]?.embedding) {
      throw new Error('Invalid response from OpenAI API');
    }

    return {
      embedding: data.data[0].embedding,
      model: 'text-embedding-3-small',
      dimensions: 1536
    };
  });
}

/**
 * Batch generate embeddings
 */
export async function batchGenerateEmbeddings(texts: string[], apiKey?: string): Promise<EmbeddingResult[]> {
  if (texts.length === 0) return [];

  const key = apiKey || getApiKey();
  const batchSize = 100;
  const results: EmbeddingResult[] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize).map(text => text.substring(0, 8000));

    const batchResults = await retryWithBackoff(async () => {
      await rateLimit();

      const response = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'text-embedding-3-small',
          input: batch
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`OpenAI API error: ${response.status} - ${error}`);
      }

      const data = await response.json() as any;

      return data.data.map((item: any) => ({
        embedding: item.embedding,
        model: 'text-embedding-3-small',
        dimensions: 1536
      }));
    });

    results.push(...batchResults);

    if ((i + batchSize) % 100 === 0 || i + batchSize >= texts.length) {
      console.log(`[embedding] Progress: ${Math.min(i + batchSize, texts.length)}/${texts.length}`);
    }
  }

  return results;
}

/**
 * Cosine similarity between vectors
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error('Vectors must have same dimensions');
  }

  let dotProduct = 0;
  let magA = 0;
  let magB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }

  return dotProduct / (Math.sqrt(magA) * Math.sqrt(magB));
}
