export type ItemType = 'task' | 'promise' | 'idea' | 'memory' | 'note' | 'transcript';
export type ItemStatus = 'active' | 'done' | 'archived' | 'deleted';
export type ItemSource = 'manual' | 'recording' | 'email' | 'calendar' | 'import' | 'auto-import' | 'voice_command';
export type Priority = 'high' | 'medium' | 'low';
export interface Item {
    id: string;
    user_id?: string;
    content: string;
    type: ItemType;
    status: ItemStatus;
    source: ItemSource;
    confidence?: number;
    priority?: Priority;
    person?: string;
    deadline?: string;
    review_needed: boolean;
    mention_count: number;
    last_mentioned?: string;
    metadata: Record<string, any>;
    tags?: string[];
    created_at: string;
    updated_at: string;
    synced_at?: string;
    is_dirty?: boolean;
}
export interface Person {
    id: string;
    user_id?: string;
    name: string;
    relationship?: string;
    context?: string;
    email?: string;
    phone?: string;
    metadata: Record<string, any>;
    first_mentioned: string;
    last_mentioned: string;
    mention_count: number;
    created_at: string;
    updated_at: string;
}
export interface Tag {
    id: string;
    user_id?: string;
    name: string;
    color: string;
    created_at: string;
}
export interface Recording {
    id: string;
    user_id?: string;
    file_path: string;
    file_size?: number;
    duration_seconds?: number;
    transcript?: string;
    transcript_segments?: TranscriptSegment[];
    has_tasks: boolean;
    has_promises: boolean;
    has_decisions: boolean;
    status: 'pending' | 'transcribing' | 'processing' | 'done' | 'error';
    error_message?: string;
    recorded_at: string;
    transcribed_at?: string;
    processed_at?: string;
    created_at: string;
}
export interface TranscriptSegment {
    start: number;
    end: number;
    text: string;
    speaker?: string;
}
export interface Digest {
    id: string;
    user_id?: string;
    content: string;
    digest_date: string;
    items_included: string[];
    created_at: string;
}
export interface ExtractionResult {
    items: ExtractedItem[];
    people: ExtractedPerson[];
    summary: string;
}
export interface ExtractedItem {
    type: ItemType;
    content: string;
    confidence: number;
    person?: string;
    deadline?: string;
    priority?: Priority;
}
export interface ExtractedPerson {
    name: string;
    context?: string;
    relationship?: string;
}
export interface UserSettings {
    user_id: string;
    digest_time: string;
    digest_enabled: boolean;
    weekly_review_enabled: boolean;
    weekly_review_day: number;
    notification_style: 'silent' | 'gentle' | 'urgent';
    audio_retention_days: number;
    auto_transcribe: boolean;
    auto_extract: boolean;
    emotional_monitoring: boolean;
    emotional_sensitivity: 'early' | 'medium' | 'late';
    theme: 'light' | 'dark';
    font_size: 'small' | 'medium' | 'large';
    claude_key?: string;
    openai_key?: string;
    hume_key?: string;
    google_tokens?: GoogleTokens;
    updated_at: string;
}
export interface GoogleTokens {
    access_token: string;
    refresh_token: string;
    expiry_date: number;
}
export interface LighthausConfig {
    dataFolder: string;
    supabaseUrl: string;
    supabaseAnonKey: string;
    claudeKey?: string;
    openaiKey?: string;
    humeKey?: string;
    googleCredentials?: any;
    googleTokens?: GoogleTokens;
    transcriptionMethod: 'whisper' | 'apple';
    enableDiarization: boolean;
    includeMemoryInAI: boolean;
    autoExtractMemory: boolean;
}
export interface SyncQueueItem {
    id: string;
    operation: 'insert' | 'update' | 'delete';
    table_name: string;
    record_id: string;
    payload: Record<string, any>;
    created_at: string;
    synced_at?: string;
}
export interface SyncStatus {
    isOnline: boolean;
    pendingCount: number;
    lastSyncAt?: string;
    isSyncing: boolean;
}
export interface ApiResponse<T> {
    success: boolean;
    data?: T;
    error?: string;
}
export interface ListOptions {
    limit?: number;
    offset?: number;
    type?: ItemType;
    status?: ItemStatus;
    orderBy?: string;
    order?: 'asc' | 'desc';
}
export interface SearchOptions extends ListOptions {
    query: string;
}
export interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
}
export interface ChatRequest {
    messages: ChatMessage[];
    system?: string;
}
export interface ChatResponse {
    success: boolean;
    response?: string;
    usage?: {
        input_tokens: number;
        output_tokens: number;
    };
    error?: string;
}
export interface EmotionalState {
    level: 'calm' | 'elevated' | 'high';
    confidence: number;
    indicators: {
        pace: number;
        pitch: number;
        volume: number;
    };
    alert?: string;
}
export interface ContextCard {
    id: string;
    type: 'person' | 'decision' | 'commitment' | 'related';
    title: string;
    content: string;
    relevance: number;
    source_id?: string;
}
export interface TriggerMatch {
    phrase: string;
    matched_text: string;
    context_cards: ContextCard[];
}
//# sourceMappingURL=types.d.ts.map