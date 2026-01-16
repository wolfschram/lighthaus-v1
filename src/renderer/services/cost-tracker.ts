// ============================================
// LIGHTHAUS V1 - COST TRACKER SERVICE
// Tracks API usage and costs for Claude, Whisper, Embeddings
// ============================================

// Pricing (per 1M tokens or per minute)
const PRICING = {
  claude_sonnet_input: 3.00,      // $3 per 1M input tokens
  claude_sonnet_output: 15.00,   // $15 per 1M output tokens
  claude_haiku_input: 0.25,      // $0.25 per 1M input tokens
  claude_haiku_output: 1.25,     // $1.25 per 1M output tokens
  whisper: 0.006,                 // $0.006 per minute
  embedding_small: 0.02,          // $0.02 per 1M tokens
};

export interface UsageData {
  today: UsageBucket;
  thisMonth: UsageBucket;
  allTime: UsageBucket;
  lastDate: string;
  lastMonth: string;
  monthlyHistory: Array<{ month: string } & UsageBucket>;
}

interface UsageBucket {
  claudeInputTokens: number;
  claudeOutputTokens: number;
  claudeHaikuInputTokens: number;
  claudeHaikuOutputTokens: number;
  whisperMinutes: number;
  embeddingTokens: number;
  requests: number;
}

const STORAGE_KEY = 'lighthaus-usage-v1';

function createEmptyBucket(): UsageBucket {
  return {
    claudeInputTokens: 0,
    claudeOutputTokens: 0,
    claudeHaikuInputTokens: 0,
    claudeHaikuOutputTokens: 0,
    whisperMinutes: 0,
    embeddingTokens: 0,
    requests: 0,
  };
}

function getDefaultUsageData(): UsageData {
  const now = new Date();
  return {
    today: createEmptyBucket(),
    thisMonth: createEmptyBucket(),
    allTime: createEmptyBucket(),
    lastDate: now.toDateString(),
    lastMonth: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    monthlyHistory: [],
  };
}

// Load from localStorage
export function loadUsageData(): UsageData {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return getDefaultUsageData();

    const data: UsageData = JSON.parse(saved);
    const now = new Date();
    const todayStr = now.toDateString();
    const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    // Day rollover - reset today's counts
    if (data.lastDate !== todayStr) {
      data.today = createEmptyBucket();
      data.lastDate = todayStr;
    }

    // Month rollover - archive last month and reset
    if (data.lastMonth !== monthStr) {
      if (data.thisMonth.requests > 0) {
        data.monthlyHistory.push({ month: data.lastMonth, ...data.thisMonth });
        if (data.monthlyHistory.length > 12) data.monthlyHistory.shift();
      }
      data.thisMonth = createEmptyBucket();
      data.lastMonth = monthStr;
    }

    return data;
  } catch (e) {
    console.error('[cost-tracker] Failed to load usage data:', e);
    return getDefaultUsageData();
  }
}

// Save to localStorage
export function saveUsageData(data: UsageData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    console.error('[cost-tracker] Failed to save usage data:', e);
  }
}

// Track Claude API usage (Sonnet)
export function trackClaudeSonnet(inputTokens: number, outputTokens: number): void {
  const data = loadUsageData();
  data.today.claudeInputTokens += inputTokens;
  data.today.claudeOutputTokens += outputTokens;
  data.today.requests += 1;
  data.thisMonth.claudeInputTokens += inputTokens;
  data.thisMonth.claudeOutputTokens += outputTokens;
  data.thisMonth.requests += 1;
  data.allTime.claudeInputTokens += inputTokens;
  data.allTime.claudeOutputTokens += outputTokens;
  data.allTime.requests += 1;
  saveUsageData(data);
}

// Track Claude Haiku API usage
export function trackClaudeHaiku(inputTokens: number, outputTokens: number): void {
  const data = loadUsageData();
  data.today.claudeHaikuInputTokens += inputTokens;
  data.today.claudeHaikuOutputTokens += outputTokens;
  data.today.requests += 1;
  data.thisMonth.claudeHaikuInputTokens += inputTokens;
  data.thisMonth.claudeHaikuOutputTokens += outputTokens;
  data.thisMonth.requests += 1;
  data.allTime.claudeHaikuInputTokens += inputTokens;
  data.allTime.claudeHaikuOutputTokens += outputTokens;
  data.allTime.requests += 1;
  saveUsageData(data);
}

// Track Whisper API usage
export function trackWhisper(durationSeconds: number): void {
  const minutes = durationSeconds / 60;
  const data = loadUsageData();
  data.today.whisperMinutes += minutes;
  data.today.requests += 1;
  data.thisMonth.whisperMinutes += minutes;
  data.thisMonth.requests += 1;
  data.allTime.whisperMinutes += minutes;
  data.allTime.requests += 1;
  saveUsageData(data);
}

// Track Embedding API usage
export function trackEmbedding(tokens: number): void {
  const data = loadUsageData();
  data.today.embeddingTokens += tokens;
  data.today.requests += 1;
  data.thisMonth.embeddingTokens += tokens;
  data.thisMonth.requests += 1;
  data.allTime.embeddingTokens += tokens;
  data.allTime.requests += 1;
  saveUsageData(data);
}

// Calculate cost for a bucket
export function calculateCost(bucket: UsageBucket): number {
  return (
    (bucket.claudeInputTokens * PRICING.claude_sonnet_input / 1_000_000) +
    (bucket.claudeOutputTokens * PRICING.claude_sonnet_output / 1_000_000) +
    (bucket.claudeHaikuInputTokens * PRICING.claude_haiku_input / 1_000_000) +
    (bucket.claudeHaikuOutputTokens * PRICING.claude_haiku_output / 1_000_000) +
    (bucket.whisperMinutes * PRICING.whisper) +
    (bucket.embeddingTokens * PRICING.embedding_small / 1_000_000)
  );
}

// Get formatted display data
export function getUsageDisplay(): {
  todayCost: string;
  todayRequests: number;
  monthCost: string;
  monthRequests: number;
  allTimeCost: string;
  allTimeRequests: number;
  todayDetails: string;
  monthDetails: string;
} {
  const data = loadUsageData();

  const formatDetails = (b: UsageBucket): string => {
    const parts: string[] = [];
    const claudeTokens = b.claudeInputTokens + b.claudeOutputTokens + b.claudeHaikuInputTokens + b.claudeHaikuOutputTokens;
    if (claudeTokens > 0) parts.push(`${(claudeTokens / 1000).toFixed(1)}k tokens`);
    if (b.whisperMinutes > 0) parts.push(`${b.whisperMinutes.toFixed(1)}m audio`);
    if (b.embeddingTokens > 0) parts.push(`${(b.embeddingTokens / 1000).toFixed(1)}k embed`);
    return parts.join(' · ') || 'No usage';
  };

  return {
    todayCost: `$${calculateCost(data.today).toFixed(4)}`,
    todayRequests: data.today.requests,
    monthCost: `$${calculateCost(data.thisMonth).toFixed(2)}`,
    monthRequests: data.thisMonth.requests,
    allTimeCost: `$${calculateCost(data.allTime).toFixed(2)}`,
    allTimeRequests: data.allTime.requests,
    todayDetails: formatDetails(data.today),
    monthDetails: formatDetails(data.thisMonth),
  };
}

// Export for use in preload/IPC
export const CostTracker = {
  loadUsageData,
  saveUsageData,
  trackClaudeSonnet,
  trackClaudeHaiku,
  trackWhisper,
  trackEmbedding,
  calculateCost,
  getUsageDisplay,
};
