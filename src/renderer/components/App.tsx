// ============================================
// LIGHTHAUS V1 - MAIN APP COMPONENT
// ============================================

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  trackClaudeSonnet, trackClaudeHaiku, trackWhisper, trackEmbedding,
  getUsageDisplay, loadUsageData
} from '../services/cost-tracker';

// Tab types - Review tab removed (not needed)
type TabId = 'dashboard' | 'brain' | 'recording' | 'email' | 'calendar' | 'archive' | 'settings';

interface Tab {
  id: TabId;
  label: string;
  icon: string;
}

const TABS: Tab[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '🏠' },
  { id: 'brain', label: 'Brain', icon: '🧠' },
  { id: 'recording', label: 'Recording', icon: '🎙️' },
  { id: 'email', label: 'Email', icon: '📧' },
  { id: 'calendar', label: 'Calendar', icon: '📅' },
  { id: 'archive', label: 'Archive', icon: '📁' },
  { id: 'settings', label: 'Settings', icon: '⚙️' },
];

// Recording status types
type RecordingStatus = 'idle' | 'recording' | 'transcribing' | 'extracting' | 'done' | 'error';

// Cost display state
interface CostDisplay {
  todayCost: string;
  todayRequests: number;
  monthCost: string;
  todayDetails: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [brainFilter, setBrainFilter] = useState<string>('all');
  const [stats, setStats] = useState({ tasks: 0, promises: 0, ideas: 0, memories: 0, done: 0 });
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingStatus, setRecordingStatus] = useState<RecordingStatus>('idle');
  const [processingResult, setProcessingResult] = useState<{ itemCount: number; transcriptLength: number } | null>(null);
  const [processingError, setProcessingError] = useState<string | null>(null);

  // Recording tab persistent state (lifted up to preserve across tab switches)
  const [transcriptFeed, setTranscriptFeed] = useState<Array<{ time: string; text: string; type?: string }>>([]);
  const [sessionTranscripts, setSessionTranscripts] = useState<Array<{ time: string; text: string }>>([]);
  const [showExportModal, setShowExportModal] = useState(false);

  // Dashboard "Ask Lighthaus" persistent state (lifted up to preserve across tab switches)
  const [dashboardChatQuery, setDashboardChatQuery] = useState('');
  const [dashboardChatResponse, setDashboardChatResponse] = useState('');
  const [dashboardChatSources, setDashboardChatSources] = useState<any[]>([]);

  // Morning Digest persistent state (persisted to localStorage to survive app restarts)
  const [morningDigest, setMorningDigest] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('lighthaus_morning_digest');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Only restore if it's from today
        const savedDate = new Date(parsed.date).toDateString();
        const today = new Date().toDateString();
        if (savedDate === today) {
          return parsed.content;
        }
      }
    } catch (e) {
      console.error('Failed to load saved digest:', e);
    }
    return '';
  });

  // Save digest to localStorage when it changes
  useEffect(() => {
    if (morningDigest) {
      localStorage.setItem('lighthaus_morning_digest', JSON.stringify({
        content: morningDigest,
        date: new Date().toISOString()
      }));
    }
  }, [morningDigest]);

  // Clear digest from localStorage when cleared
  const clearMorningDigest = () => {
    setMorningDigest('');
    localStorage.removeItem('lighthaus_morning_digest');
  };

  // API connection status
  const [apiStatus, setApiStatus] = useState<{ claude: boolean; openai: boolean; supabase: boolean }>({
    claude: false, openai: false, supabase: false
  });

  // Cost tracking (from localStorage)
  const [costDisplay, setCostDisplay] = useState<CostDisplay>(() => {
    const initial = getUsageDisplay();
    return {
      todayCost: initial.todayCost,
      todayRequests: initial.todayRequests,
      monthCost: initial.monthCost,
      todayDetails: initial.todayDetails,
    };
  });

  // Load initial stats and check API connections
  useEffect(() => {
    loadStats();
    checkApiConnections();

    // Listen for navigation events from tray - use unsubscribe pattern
    const unsubNavigate = window.lighthaus?.on('navigate', (tab: TabId) => {
      setActiveTab(tab);
    });

    const unsubToggle = window.lighthaus?.on('toggle-recording', () => {
      toggleRecording();
    });

    // Listen for recording pipeline events
    const unsubStarted = window.lighthaus?.on('recording-started', () => {
      setRecordingStatus('recording');
      setProcessingResult(null);
      setProcessingError(null);
    });

    const unsubStopped = window.lighthaus?.on('recording-stopped', () => {
      setRecordingStatus('transcribing');
    });

    const unsubTranscribing = window.lighthaus?.on('recording-transcribing', () => {
      setRecordingStatus('transcribing');
    });

    const unsubExtracting = window.lighthaus?.on('recording-extracting', () => {
      setRecordingStatus('extracting');
    });

    const unsubProcessed = window.lighthaus?.on('recording-processed', (data: { itemCount: number; transcriptLength: number }) => {
      setRecordingStatus('done');
      setProcessingResult(data);
      loadStats();
    });

    const unsubFailed = window.lighthaus?.on('recording-process-failed', (data: { error: string }) => {
      setRecordingStatus('error');
      setProcessingError(data.error);
    });

    // Cost tracking events from main process
    const refreshCostDisplay = () => {
      const display = getUsageDisplay();
      setCostDisplay({
        todayCost: display.todayCost,
        todayRequests: display.todayRequests,
        monthCost: display.monthCost,
        todayDetails: display.todayDetails,
      });
    };

    const unsubWhisper = window.lighthaus?.on('usage-whisper', (data: { durationSeconds: number }) => {
      trackWhisper(data.durationSeconds);
      refreshCostDisplay();
    });

    const unsubHaiku = window.lighthaus?.on('usage-claude-haiku', (data: { inputTokens: number; outputTokens: number }) => {
      trackClaudeHaiku(data.inputTokens, data.outputTokens);
      refreshCostDisplay();
    });

    const unsubSonnet = window.lighthaus?.on('usage-claude-sonnet', (data: { inputTokens: number; outputTokens: number }) => {
      trackClaudeSonnet(data.inputTokens, data.outputTokens);
      refreshCostDisplay();
    });

    const unsubEmbedding = window.lighthaus?.on('usage-embedding', (data: { tokens: number }) => {
      trackEmbedding(data.tokens);
      refreshCostDisplay();
    });

    // Listen for brain updates to refresh stats in real-time
    const unsubBrainUpdated = window.lighthaus?.on('brain-updated', () => {
      loadStats(); // Refresh dashboard stats when items are added
    });

    // Cleanup all subscriptions
    return () => {
      unsubNavigate?.();
      unsubToggle?.();
      unsubStarted?.();
      unsubStopped?.();
      unsubTranscribing?.();
      unsubExtracting?.();
      unsubProcessed?.();
      unsubFailed?.();
      unsubBrainUpdated?.();
      unsubWhisper?.();
      unsubHaiku?.();
      unsubSonnet?.();
      unsubEmbedding?.();
    };
  }, []);

  // Recording timer
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isRecording) {
      interval = setInterval(() => {
        setRecordingSeconds(s => s + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isRecording]);

  async function loadStats() {
    try {
      const result = await window.lighthaus?.brain.getStats();
      if (result) {
        setStats(result);
      }
    } catch (err) {
      console.error('Failed to load stats:', err);
    }
  }

  async function checkApiConnections() {
    try {
      const config = await window.lighthaus?.config.get();
      const syncStatus = await window.lighthaus?.sync.getStatus();

      setApiStatus({
        claude: !!config?.claudeKey,
        openai: !!config?.openaiKey,
        supabase: syncStatus?.isOnline || false
      });
    } catch (err) {
      console.error('Failed to check API connections:', err);
    }
  }

  async function toggleRecording() {
    if (isRecording) {
      // Stop infinite loop mode
      await window.lighthaus?.infiniteLoop.stop();
      setIsRecording(false);
      setRecordingSeconds(0);
      window.lighthaus?.send('recording-state-changed', false);
    } else {
      // Start infinite loop mode (real-time chunked transcription)
      const result = await window.lighthaus?.infiniteLoop.start();
      if (result?.success) {
        setIsRecording(true);
        window.lighthaus?.send('recording-state-changed', true);
      } else {
        console.error('Failed to start infinite loop:', result?.error);
      }
    }
  }

  function formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  return (
    <div className="app">
      {/* Top Navigation Bar - Jenny style */}
      <header className="top-nav">
        <div className="nav-logo">
          <span className="logo-text">LIGHTHAUS</span>
        </div>

        <nav className="nav-tabs">
          {TABS.map(tab => (
            <button
              key={tab.id}
              className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <span className="tab-icon">{tab.icon}</span>
              <span className="tab-label">{tab.label}</span>
            </button>
          ))}
        </nav>

        {/* Status indicators */}
        <div className="nav-status">
          {/* API Connection Status */}
          <div className="connection-indicators" title="API Connections">
            <span className={`conn-dot ${apiStatus.claude ? 'connected' : 'disconnected'}`} title="Claude API">C</span>
            <span className={`conn-dot ${apiStatus.openai ? 'connected' : 'disconnected'}`} title="OpenAI/Whisper">W</span>
            <span className={`conn-dot ${apiStatus.supabase ? 'connected' : 'disconnected'}`} title="Supabase Sync">S</span>
          </div>

          {/* Today's Cost */}
          <div className="cost-display" title={`Today: ${costDisplay.todayCost} (${costDisplay.todayRequests} requests)\nMonth: ${costDisplay.monthCost}\n${costDisplay.todayDetails}`}>
            <span className="cost-icon">💰</span>
            <span className="cost-value">{costDisplay.todayCost}</span>
          </div>
        </div>

        {/* Recording indicator in top bar */}
        <div className="nav-recording">
          <button
            className={`recording-toggle ${isRecording ? 'recording' : ''}`}
            onClick={toggleRecording}
          >
            <span className="recording-dot"></span>
            <span>{isRecording ? formatTime(recordingSeconds) : 'Record'}</span>
          </button>
        </div>
      </header>

      {/* Main Content - Full Width */}
      <main className="main-content">
        {activeTab === 'dashboard' && (
          <DashboardTab
            stats={stats}
            onNavigateToBrain={(filter: string) => {
              setBrainFilter(filter);
              setActiveTab('brain');
            }}
            chatQuery={dashboardChatQuery}
            setChatQuery={setDashboardChatQuery}
            chatResponse={dashboardChatResponse}
            setChatResponse={setDashboardChatResponse}
            chatSources={dashboardChatSources}
            setChatSources={setDashboardChatSources}
            digest={morningDigest}
            setDigest={setMorningDigest}
            clearDigest={clearMorningDigest}
          />
        )}
        {activeTab === 'brain' && <BrainTab initialFilter={brainFilter} onFilterChange={setBrainFilter} />}
        {activeTab === 'recording' && (
          <RecordingTab
            isRecording={isRecording}
            seconds={recordingSeconds}
            onToggle={toggleRecording}
            status={recordingStatus}
            result={processingResult}
            error={processingError}
            transcriptFeed={transcriptFeed}
            setTranscriptFeed={setTranscriptFeed}
            sessionTranscripts={sessionTranscripts}
            setSessionTranscripts={setSessionTranscripts}
            showExportModal={showExportModal}
            setShowExportModal={setShowExportModal}
          />
        )}
        {activeTab === 'email' && <EmailTab />}
        {activeTab === 'calendar' && <CalendarTab />}
        {activeTab === 'archive' && <ArchiveTab />}
        {activeTab === 'settings' && <SettingsTab />}
      </main>
    </div>
  );
}

// ============================================
// TAB COMPONENTS
// ============================================

interface DashboardTabProps {
  stats: any;
  onNavigateToBrain: (filter: string) => void;
  chatQuery: string;
  setChatQuery: (query: string) => void;
  chatResponse: string;
  setChatResponse: (response: string) => void;
  chatSources: any[];
  setChatSources: (sources: any[]) => void;
  // Morning Digest (persisted to localStorage)
  digest: string;
  setDigest: (digest: string) => void;
  clearDigest: () => void;
}

function DashboardTab({
  stats,
  onNavigateToBrain,
  chatQuery,
  setChatQuery,
  chatResponse,
  setChatResponse,
  chatSources,
  setChatSources,
  digest,
  setDigest,
  clearDigest
}: DashboardTabProps) {
  const [loading, setLoading] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);

  async function generateDigest() {
    setLoading(true);
    try {
      const result = await window.lighthaus?.digest.generate();
      if (result?.success) {
        setDigest(result.digest || '');
      }
    } catch (err) {
      console.error('Failed to generate digest:', err);
    }
    setLoading(false);
  }

  async function askLighthaus() {
    if (!chatQuery.trim()) return;

    setChatLoading(true);
    setChatResponse('');
    setChatSources([]);

    try {
      const result = await window.lighthaus?.chat.askAboutData(chatQuery);
      if (result?.success) {
        setChatResponse(result.response || '');
        setChatSources(result.sources || []);
      } else {
        setChatResponse(`Error: ${result?.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      console.error('Ask Lighthaus failed:', err);
      setChatResponse(`Error: ${err.message}`);
    }
    setChatLoading(false);
  }

  function clearChat() {
    setChatQuery('');
    setChatResponse('');
    setChatSources([]);
  }

  return (
    <div className="tab-content dashboard">
      <header className="tab-header">
        <h1>Good {getTimeOfDay()}</h1>
        <p className="subtitle">{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      </header>

      {/* Stats Grid - Clickable to navigate to Brain tab */}
      <div className="stats-grid">
        <StatCard icon="📋" label="Active Tasks" value={stats.tasks} color="blue" onClick={() => onNavigateToBrain('task')} />
        <StatCard icon="🤝" label="Open Promises" value={stats.promises} color="amber" onClick={() => onNavigateToBrain('promise')} />
        <StatCard icon="💡" label="Ideas" value={stats.ideas} color="green" onClick={() => onNavigateToBrain('idea')} />
        <StatCard icon="🧠" label="Memories" value={stats.memories} color="purple" onClick={() => onNavigateToBrain('memory')} />
        <StatCard icon="✅" label="Completed" value={stats.done} color="gray" onClick={() => onNavigateToBrain('done')} />
      </div>

      {/* Ask Lighthaus */}
      <section className="ask-lighthaus-section">
        <div className="section-header">
          <h2>💬 Ask Lighthaus</h2>
          {(chatQuery || chatResponse) && (
            <button className="btn-clear" onClick={clearChat} title="Clear question and response">
              Clear
            </button>
          )}
        </div>
        <div className="ask-lighthaus-input">
          <input
            type="text"
            placeholder="Ask about your tasks, promises, or anything in your brain..."
            value={chatQuery}
            onChange={(e) => setChatQuery(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && !chatLoading && askLighthaus()}
            disabled={chatLoading}
          />
          <button onClick={askLighthaus} disabled={chatLoading || !chatQuery.trim()}>
            {chatLoading ? '...' : 'Ask'}
          </button>
        </div>
        {chatResponse && (
          <div className="ask-lighthaus-response">
            <div className="response-content" dangerouslySetInnerHTML={{ __html: formatMarkdown(chatResponse) }} />
            {chatSources.length > 0 && (
              <div className="response-sources">
                <small>Sources: {chatSources.map(s => s.type).join(', ')}</small>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Morning Digest */}
      <section className="digest-section">
        <div className="section-header">
          <h2>☀️ Morning Digest</h2>
          <div className="section-actions">
            <button className="btn-secondary" onClick={generateDigest} disabled={loading}>
              {loading ? 'Generating...' : 'Generate'}
            </button>
            {digest && (
              <button className="btn-clear" onClick={clearDigest} title="Clear digest">
                Clear
              </button>
            )}
          </div>
        </div>
        {digest ? (
          <div className="digest-content" dangerouslySetInnerHTML={{ __html: formatMarkdown(digest) }} />
        ) : (
          <p className="empty-state">Click "Generate" to create your morning briefing</p>
        )}
      </section>
    </div>
  );
}

function BrainTab({ initialFilter = 'all', onFilterChange }: { initialFilter?: string; onFilterChange?: (filter: string) => void }) {
  const [items, setItems] = useState<any[]>([]);
  const [filter, setFilter] = useState<string>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');

  // Sync with parent filter when navigating from dashboard
  useEffect(() => {
    if (initialFilter !== filter) {
      setFilter(initialFilter);
    }
  }, [initialFilter]);

  useEffect(() => {
    loadItems();
    onFilterChange?.(filter);
  }, [filter]);

  async function loadItems() {
    try {
      // Handle 'done' as a status filter, others as type filters
      let options: any = { limit: 100 };
      if (filter === 'done') {
        options.status = 'done';
      } else if (filter !== 'all') {
        options.type = filter;
      }
      const result = await window.lighthaus?.brain.list(options);
      if (result?.success) {
        // Filter to only show items from the last 7 days (except for search results)
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const filteredItems = (result.items || []).filter((item: any) => {
          const itemDate = new Date(item.created_at);
          return itemDate >= sevenDaysAgo;
        });
        setItems(filteredItems);
      }
    } catch (err) {
      console.error('Failed to load items:', err);
    }
  }

  async function search() {
    if (!searchQuery.trim()) {
      loadItems();
      return;
    }
    try {
      const result = await window.lighthaus?.brain.search(searchQuery);
      if (result?.success) {
        // Don't filter search results - show all matches regardless of age
        setItems(result.results || []);
      }
    } catch (err) {
      console.error('Search failed:', err);
    }
  }

  async function markDone(id: string, currentStatus: string) {
    // Toggle between active and done
    const newStatus = currentStatus === 'done' ? 'active' : 'done';
    await window.lighthaus?.brain.updateStatus(id, newStatus);
    loadItems();
  }

  async function deleteItem(id: string) {
    if (!confirm('Delete this item?')) return;
    try {
      const result = await window.lighthaus?.brain.delete(id);
      if (result?.success) {
        loadItems();
      }
    } catch (err) {
      console.error('Failed to delete item:', err);
    }
  }

  return (
    <div className="tab-content brain">
      <header className="tab-header">
        <h1>🧠 Brain</h1>
        <div className="search-bar">
          <input
            type="text"
            placeholder="Search your brain..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && search()}
          />
          <button onClick={search}>🔍</button>
        </div>
      </header>

      {/* Filters */}
      <div className="filter-bar">
        {['all', 'task', 'promise', 'idea', 'memory', 'note'].map(type => (
          <button
            key={type}
            className={`filter-btn ${filter === type ? 'active' : ''}`}
            onClick={() => setFilter(type)}
          >
            {type === 'all' ? 'All' : type.charAt(0).toUpperCase() + type.slice(1) + 's'}
          </button>
        ))}
      </div>

      {/* Items List */}
      <div className="items-list compact">
        {items.length === 0 ? (
          <p className="empty-state">No items from the last 7 days</p>
        ) : (
          items.map(item => (
            <div key={item.id} className={`item-card compact ${item.type} ${item.status === 'done' ? 'done' : ''}`}>
              <div className="item-header">
                <span className="item-type-badge">{item.type}</span>
                <span className="item-date">{new Date(item.created_at).toLocaleDateString()}</span>
              </div>
              <div className="item-content">{item.content}</div>
              {(item.person || item.priority === 'high') && (
                <div className="item-meta">
                  {item.person && <span className="item-person">👤 {item.person}</span>}
                  {item.priority === 'high' && <span className="item-priority">🔴</span>}
                </div>
              )}
              <div className="item-actions">
                <button
                  className={`btn-done ${item.status === 'done' ? 'completed' : ''}`}
                  onClick={() => markDone(item.id, item.status)}
                  title={item.status === 'done' ? 'Mark as active' : 'Mark as done'}
                >
                  ✓
                </button>
                <button
                  className="btn-delete"
                  onClick={() => deleteItem(item.id)}
                  title="Delete item"
                >
                  🗑️
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

interface RecordingTabProps {
  isRecording: boolean;
  seconds: number;
  onToggle: () => void;
  status: RecordingStatus;
  result: { itemCount: number; transcriptLength: number } | null;
  error: string | null;
  // Lifted state for persistence across tab switches
  transcriptFeed: Array<{ time: string; text: string; type?: string }>;
  setTranscriptFeed: React.Dispatch<React.SetStateAction<Array<{ time: string; text: string; type?: string }>>>;
  sessionTranscripts: Array<{ time: string; text: string }>;
  setSessionTranscripts: React.Dispatch<React.SetStateAction<Array<{ time: string; text: string }>>>;
  showExportModal: boolean;
  setShowExportModal: React.Dispatch<React.SetStateAction<boolean>>;
}

function RecordingTab({
  isRecording, seconds, onToggle, status, result, error,
  transcriptFeed, setTranscriptFeed,
  sessionTranscripts, setSessionTranscripts,
  showExportModal, setShowExportModal
}: RecordingTabProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationIdRef = useRef<number>(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [chatQuery, setChatQuery] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const feedEndRef = useRef<HTMLDivElement>(null);

  // Export UI state (local since it's just UI)
  const [exportCopied, setExportCopied] = useState(false);
  const wasRecordingRef = useRef(false);

  // Status debouncing - 3 minute delay before showing "Quiet"
  const [debouncedStatus, setDebouncedStatus] = useState<'recording' | 'quiet'>('recording');
  const lastSoundTimeRef = useRef<number>(Date.now());
  const QUIET_DEBOUNCE_MS = 3 * 60 * 1000; // 3 minutes

  // Detect when recording stops and show export modal
  useEffect(() => {
    if (wasRecordingRef.current && !isRecording && sessionTranscripts.length > 0) {
      // Recording just stopped and we have transcripts
      setShowExportModal(true);
    }
    wasRecordingRef.current = isRecording;

    // Clear session transcripts when starting new recording
    if (isRecording && sessionTranscripts.length === 0) {
      setSessionTranscripts([]);
    }
  }, [isRecording]);

  // VU Meter setup
  useEffect(() => {
    let stream: MediaStream | null = null;

    async function setupAudio() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        analyserRef.current = audioContextRef.current.createAnalyser();
        audioContextRef.current.createMediaStreamSource(stream).connect(analyserRef.current);
        analyserRef.current.fftSize = 256;

        const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount);

        function draw() {
          if (!analyserRef.current || !canvasRef.current) return;
          animationIdRef.current = requestAnimationFrame(draw);

          analyserRef.current.getByteFrequencyData(dataArray);
          const level = dataArray.reduce((a, b) => a + b) / dataArray.length / 255;
          setAudioLevel(level);

          // Update debounced status with 3-minute quiet threshold
          if (level > 0.02) {
            // Sound detected - update last sound time and set to recording
            lastSoundTimeRef.current = Date.now();
            setDebouncedStatus('recording');
          } else {
            // No sound - only switch to quiet after 3 minutes
            const timeSinceSound = Date.now() - lastSoundTimeRef.current;
            if (timeSinceSound >= QUIET_DEBOUNCE_MS) {
              setDebouncedStatus('quiet');
            }
          }

          // Draw VU meter
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          ctx.clearRect(0, 0, canvas.width, canvas.height);

          // Background
          ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
          ctx.roundRect(0, 0, canvas.width, canvas.height, 6);
          ctx.fill();

          // Level bar with gradient
          const scaledLevel = Math.min(level * 3, 1);
          const barWidth = canvas.width * scaledLevel;

          if (barWidth > 0) {
            const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
            grad.addColorStop(0, '#22c55e');      // Green
            grad.addColorStop(0.6, '#eab308');    // Yellow
            grad.addColorStop(0.85, '#f97316');   // Orange
            grad.addColorStop(1, '#ef4444');      // Red
            ctx.fillStyle = grad;
            ctx.roundRect(0, 0, barWidth, canvas.height, 6);
            ctx.fill();
          }
        }

        draw();
      } catch (e) {
        console.log('VU meter error:', e);
      }
    }

    setupAudio();

    return () => {
      if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
      if (audioContextRef.current) audioContextRef.current.close();
      if (stream) stream.getTracks().forEach(t => t.stop());
    };
  }, []);

  // Listen for transcript chunk updates (from infinite loop)
  useEffect(() => {
    // Handle raw transcript chunks
    const handleChunk = (data: { text: string; timestamp: string; duration: number }) => {
      console.log('[RecordingTab] Received transcript-chunk:', data.text?.substring(0, 50));
      const time = new Date(data.timestamp).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setTranscriptFeed(prev => {
        const updated = [...prev.slice(-100), { time, text: data.text, type: 'transcript' }];
        console.log('[RecordingTab] Updated transcriptFeed, now has', updated.length, 'items');
        return updated;
      });
      // Also save to session transcripts for export
      setSessionTranscripts(prev => [...prev, { time, text: data.text }]);
    };

    // Handle extracted items - show compact inline
    const handleExtraction = (data: { text: string; items?: any[]; timestamp: string }) => {
      if (data.items && data.items.length > 0) {
        const time = new Date(data.timestamp).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
        // Combine all items into one compact line
        const summary = data.items.map(item =>
          `${item.type === 'task' ? '📋' : item.type === 'promise' ? '🤝' : item.type === 'question' ? '❓' : '💡'} ${item.content.substring(0, 50)}${item.content.length > 50 ? '...' : ''}`
        ).join(' | ');
        setTranscriptFeed(prev => [...prev.slice(-100), {
          time,
          text: summary,
          type: 'extracted'
        }]);
      }
    };

    // Handle errors
    const handleError = (data: { error: string }) => {
      const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setTranscriptFeed(prev => [...prev.slice(-100), { time, text: `⚠️ ${data.error}`, type: 'error' }]);
    };

    // Handle context answers (Phase 2 - automatic responses to questions)
    const handleContextAnswer = (data: { question: string; answer: string; sources: any[]; timestamp: string }) => {
      const time = new Date(data.timestamp).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setTranscriptFeed(prev => [...prev.slice(-100), {
        time,
        text: `💡 ${data.answer}`,
        type: 'answer'
      }]);
    };

    // Use returned unsubscribe functions
    console.log('[RecordingTab] Setting up event listeners for transcript-chunk...');
    const unsubChunk = window.lighthaus?.on('transcript-chunk', handleChunk);
    const unsubExtraction = window.lighthaus?.on('extraction-complete', handleExtraction);
    const unsubError = window.lighthaus?.on('infinite-loop-error', handleError);
    const unsubContextAnswer = window.lighthaus?.on('context-answer', handleContextAnswer);
    console.log('[RecordingTab] Event listeners set up, unsubChunk:', !!unsubChunk);

    return () => {
      unsubChunk?.();
      unsubExtraction?.();
      unsubError?.();
      unsubContextAnswer?.();
    };
  }, []);

  // Auto-scroll feed
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcriptFeed]);

  // Ask Lighthaus
  async function askLighthaus() {
    if (!chatQuery.trim() || chatLoading) return;
    setChatLoading(true);

    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setTranscriptFeed(prev => [...prev, { time, text: `You: ${chatQuery}`, type: 'user' }]);

    try {
      const result = await window.lighthaus?.chat.askAboutData(chatQuery);
      if (result?.response) {
        setTranscriptFeed(prev => [...prev, { time, text: `Lighthaus: ${result.response}`, type: 'assistant' }]);
      }
    } catch (err) {
      console.error('Chat error:', err);
    }

    setChatQuery('');
    setChatLoading(false);
  }

  // Get audio level indicator (uses debounced status for Quiet)
  const getAudioIndicator = () => {
    if (!isRecording) return { label: 'Ready', class: 'idle' };
    if (audioLevel > 0.3) return { label: '🔊 Loud', class: 'high' };
    if (audioLevel > 0.02) return { label: '🎙️ Recording', class: 'normal' };
    // Use debounced status - only shows "Quiet" after 3 minutes of silence
    if (debouncedStatus === 'quiet') return { label: '🔇 Quiet', class: 'silent' };
    // Still in "grace period" - show as recording even though currently quiet
    return { label: '🎙️ Recording', class: 'normal' };
  };

  const audioIndicator = getAudioIndicator();
  const isProcessing = status === 'transcribing' || status === 'extracting';

  // Filter answers only for main display
  const answersOnly = transcriptFeed.filter(item => item.type === 'answer');
  // Recent transcript items for ticker (last 3)
  const recentTranscripts = transcriptFeed
    .filter(item => item.type === 'transcript')
    .slice(-3);

  return (
    <div className="tab-content recording-new">
      {/* Top bar with controls */}
      <header className="recording-header">
        <div className="recording-status-bar">
          <div className={`status-indicator ${audioIndicator.class}`}>
            {isRecording && <span className="pulse-dot"></span>}
            <span>{audioIndicator.label}</span>
            {isRecording && <span className="time">{formatTimeDisplay(seconds)}</span>}
          </div>
          <canvas ref={canvasRef} className="vu-meter" width="200" height="16"></canvas>
        </div>

        <button
          className={`recording-btn ${isRecording ? 'stop' : 'start'}`}
          onClick={onToggle}
          disabled={isProcessing}
        >
          {isRecording ? '⏹ Stop' : '⏺ Start'}
        </button>
      </header>

      {/* Ticker bar - scrolling transcript preview */}
      {isRecording && (
        <div className="transcript-ticker">
          <span className="ticker-label">📝</span>
          <div className="ticker-content">
            {recentTranscripts.length > 0 ? (
              recentTranscripts.map((item, i) => (
                <span key={i} className="ticker-item">{item.text}</span>
              ))
            ) : (
              <span className="ticker-item ticker-waiting">Waiting for transcript... ({transcriptFeed.length} items)</span>
            )}
          </div>
        </div>
      )}

      {/* Main content area - ANSWERS ONLY */}
      <div className="recording-main">
        <div className="feed-container answers-only">
          <div className="feed-scroll">
            {answersOnly.length === 0 ? (
              <div className="feed-empty">
                <p>🎙️ <strong>Listening...</strong></p>
                <p>Ask questions out loud and answers will appear here.</p>
                <p>Try: "Who am I?" or "What are my tasks?"</p>
              </div>
            ) : (
              answersOnly.map((item, i) => (
                <div key={i} className="answer-card">
                  <span className="answer-text">{item.text.replace(/^💡\s*/, '')}</span>
                  <span className="answer-time">{item.time}</span>
                </div>
              ))
            )}
            <div ref={feedEndRef} />
          </div>
        </div>

        {/* Chat input */}
        <div className="chat-input-bar">
          <input
            type="text"
            placeholder="Ask Lighthaus anything..."
            value={chatQuery}
            onChange={(e) => setChatQuery(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && askLighthaus()}
            disabled={chatLoading}
          />
          <button onClick={askLighthaus} disabled={chatLoading || !chatQuery.trim()}>
            {chatLoading ? '...' : 'Send'}
          </button>
        </div>
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="processing-overlay">
          <div className="spinner"></div>
          <span>{status === 'transcribing' ? 'Transcribing...' : 'Extracting items...'}</span>
        </div>
      )}

      {/* Success toast */}
      {status === 'done' && result && (
        <div className="toast success">
          ✅ Processed: {result.transcriptLength} chars → {result.itemCount} items
        </div>
      )}

      {/* Error toast */}
      {status === 'error' && error && (
        <div className="toast error">❌ {error}</div>
      )}

      {/* Export Modal */}
      {showExportModal && sessionTranscripts.length > 0 && (
        <div className="export-modal-overlay" onClick={() => setShowExportModal(false)}>
          <div className="export-modal" onClick={e => e.stopPropagation()}>
            <header className="export-modal-header">
              <h2>📄 Session Transcript</h2>
              <button className="export-close-btn" onClick={() => setShowExportModal(false)}>×</button>
            </header>

            <div className="export-modal-body">
              <div className="export-stats">
                <span className="export-stat">📝 <span className="export-stat-value">{sessionTranscripts.length}</span> chunks</span>
                <span className="export-stat">⏱️ <span className="export-stat-value">{formatTimeDisplay(seconds)}</span> duration</span>
                <span className="export-stat">📊 <span className="export-stat-value">{sessionTranscripts.reduce((acc, t) => acc + t.text.length, 0).toLocaleString()}</span> characters</span>
              </div>

              <div className="export-preview">
                <div className="export-preview-label">Preview</div>
                <div className="export-preview-content">
                  {sessionTranscripts.slice(0, 5).map((t, i) => (
                    <div key={i} className="export-preview-item">
                      <div className="export-preview-time">{t.time}</div>
                      <div className="export-preview-text">{t.text}</div>
                    </div>
                  ))}
                  {sessionTranscripts.length > 5 && (
                    <div className="export-preview-item" style={{ color: 'var(--text-tertiary)', fontStyle: 'italic' }}>
                      ... and {sessionTranscripts.length - 5} more chunks
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="export-modal-footer">
              <button
                className={`export-btn primary ${exportCopied ? 'success' : ''}`}
                onClick={() => {
                  const fullText = sessionTranscripts.map(t => `[${t.time}] ${t.text}`).join('\n\n');
                  navigator.clipboard.writeText(fullText);
                  setExportCopied(true);
                  setTimeout(() => setExportCopied(false), 2000);
                }}
              >
                {exportCopied ? '✓ Copied!' : '📋 Copy to Clipboard'}
              </button>

              <button
                className="export-btn secondary"
                onClick={() => {
                  const fullText = sessionTranscripts.map(t => `[${t.time}] ${t.text}`).join('\n\n');
                  const blob = new Blob([fullText], { type: 'text/plain' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `lighthaus-transcript-${new Date().toISOString().split('T')[0]}.txt`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                💾 Download .txt
              </button>

              <button
                className="export-btn tertiary"
                onClick={() => {
                  setShowExportModal(false);
                  setSessionTranscripts([]);
                  setTranscriptFeed([]);
                }}
              >
                🎙️ New Recording
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ArchiveTab() {
  const [recordings, setRecordings] = useState<any[]>([]);

  useEffect(() => {
    loadRecordings();
  }, []);

  async function loadRecordings() {
    try {
      const result = await window.lighthaus?.archive.list({ limit: 50 });
      if (result?.success) {
        setRecordings(result.recordings || []);
      }
    } catch (err) {
      console.error('Failed to load recordings:', err);
    }
  }

  async function deleteRecording(id: string) {
    if (!confirm('Delete this recording? (Transcripts and extracted items will be kept)')) return;
    try {
      const result = await window.lighthaus?.archive.delete(id);
      if (result?.success) {
        loadRecordings();
      }
    } catch (err) {
      console.error('Failed to delete recording:', err);
    }
  }

  // Audio playback state
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  async function playRecording(id: string) {
    try {
      // If already playing this recording, pause it
      if (playingId === id && audioRef.current) {
        audioRef.current.pause();
        setPlayingId(null);
        return;
      }

      // Stop any currently playing audio
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }

      // Get the audio file path
      const audioPath = await window.lighthaus?.archive.getAudioPath(id);
      if (!audioPath) {
        console.error('No audio path returned for recording:', id);
        alert('Audio file not found');
        return;
      }

      console.log('[Archive] Playing audio:', audioPath);

      // Create and play audio element using custom media:// protocol
      // The media:// protocol is registered in main process to securely serve local files
      const audio = new Audio(`media://${audioPath}`);
      audioRef.current = audio;

      audio.onended = () => {
        setPlayingId(null);
        audioRef.current = null;
      };

      audio.onerror = (e) => {
        console.error('[Archive] Audio playback error:', e);
        alert('Failed to play audio file');
        setPlayingId(null);
        audioRef.current = null;
      };

      await audio.play();
      setPlayingId(id);
    } catch (err) {
      console.error('Failed to play recording:', err);
      alert('Failed to play recording');
    }
  }

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  return (
    <div className="tab-content archive">
      <header className="tab-header">
        <h1>📁 Archive</h1>
        <p className="subtitle">Audio recordings (transcripts are preserved when deleted)</p>
      </header>

      <div className="recordings-list">
        {recordings.length === 0 ? (
          <p className="empty-state">No recordings yet</p>
        ) : (
          recordings.map(rec => (
            <div key={rec.id} className="recording-item">
              <span className="recording-date">{new Date(rec.recorded_at).toLocaleString()}</span>
              <span className="recording-size">{formatBytes(rec.file_size)}</span>
              <div className="recording-actions">
                <button
                  className={`btn-play ${playingId === rec.id ? 'playing' : ''}`}
                  onClick={() => playRecording(rec.id)}
                >
                  {playingId === rec.id ? '⏸️ Pause' : '▶️ Play'}
                </button>
                <button className="btn-delete" onClick={() => deleteRecording(rec.id)}>🗑️</button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================
// EMAIL TAB - Gmail Integration
// ============================================

interface EmailMessage {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  snippet: string;
  body?: string;
  date: string;
  isRead: boolean;
  labels: string[];
  hasAttachments: boolean;
}

function EmailTab() {
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [emails, setEmails] = useState<EmailMessage[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<EmailMessage | null>(null);
  const [filter, setFilter] = useState<'inbox' | 'unread' | 'sent' | 'starred'>('inbox');
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeData, setComposeData] = useState({ to: '', subject: '', body: '' });
  const [searchQuery, setSearchQuery] = useState('');
  const [aiSummary, setAiSummary] = useState<string>('');
  const [summarizing, setSummarizing] = useState(false);

  useEffect(() => {
    checkGmailConnection();
  }, []);

  useEffect(() => {
    if (isConnected) {
      loadEmails();
    }
  }, [isConnected, filter]);

  async function checkGmailConnection() {
    setIsLoading(true);
    try {
      const result = await window.lighthaus?.email?.checkConnection();
      setIsConnected(result?.connected || false);
    } catch (err) {
      console.error('Failed to check Gmail connection:', err);
      setIsConnected(false);
    }
    setIsLoading(false);
  }

  async function connectGmail() {
    try {
      const result = await window.lighthaus?.email?.connect();
      if (result?.success) {
        setIsConnected(true);
        loadEmails();
      }
    } catch (err) {
      console.error('Failed to connect Gmail:', err);
    }
  }

  async function loadEmails() {
    try {
      const result = await window.lighthaus?.email?.list({ filter, limit: 50 });
      if (result?.success) {
        setEmails(result.emails || []);
      }
    } catch (err) {
      console.error('Failed to load emails:', err);
    }
  }

  async function searchEmails() {
    if (!searchQuery.trim()) {
      loadEmails();
      return;
    }
    try {
      const result = await window.lighthaus?.email?.search(searchQuery);
      if (result?.success) {
        setEmails(result.emails || []);
      }
    } catch (err) {
      console.error('Failed to search emails:', err);
    }
  }

  async function openEmail(email: EmailMessage) {
    try {
      const result = await window.lighthaus?.email?.get(email.id);
      if (result?.success) {
        setSelectedEmail(result.email);
        // Mark as read
        if (!email.isRead) {
          await window.lighthaus?.email?.markRead(email.id);
          loadEmails();
        }
      }
    } catch (err) {
      console.error('Failed to get email:', err);
      setSelectedEmail(email);
    }
  }

  async function sendEmail() {
    if (!composeData.to || !composeData.subject) return;
    try {
      const result = await window.lighthaus?.email?.send(composeData);
      if (result?.success) {
        setComposeOpen(false);
        setComposeData({ to: '', subject: '', body: '' });
        loadEmails();
      }
    } catch (err) {
      console.error('Failed to send email:', err);
    }
  }

  async function summarizeEmail(email: EmailMessage) {
    setSummarizing(true);
    try {
      const result = await window.lighthaus?.email?.summarize(email.id);
      if (result?.success) {
        setAiSummary(result.summary || '');
      }
    } catch (err) {
      console.error('Failed to summarize email:', err);
    }
    setSummarizing(false);
  }

  async function extractTasks(email: EmailMessage) {
    try {
      const result = await window.lighthaus?.email?.extractTasks(email.id);
      if (result?.success && result.tasks?.length > 0) {
        // Tasks are auto-saved to brain
        alert(`Extracted ${result.tasks.length} tasks from email!`);
      }
    } catch (err) {
      console.error('Failed to extract tasks:', err);
    }
  }

  async function deleteEmail(email: EmailMessage) {
    if (!confirm('Move this email to trash?')) return;
    try {
      const result = await window.lighthaus?.email?.delete(email.id);
      if (result?.success) {
        setSelectedEmail(null);
        loadEmails();
      }
    } catch (err) {
      console.error('Failed to delete email:', err);
    }
  }

  if (isLoading) {
    return (
      <div className="tab-content email">
        <div className="loading-state">
          <div className="spinner"></div>
          <p>Checking Gmail connection...</p>
        </div>
      </div>
    );
  }

  if (!isConnected) {
    return (
      <div className="tab-content email">
        <header className="tab-header">
          <h1>📧 Email</h1>
          <p className="subtitle">Connect your Gmail to view and manage emails</p>
        </header>

        <div className="connect-prompt">
          <div className="connect-icon">📬</div>
          <h2>Connect Gmail</h2>
          <p>Link your Gmail account to:</p>
          <ul>
            <li>📥 View and manage your inbox</li>
            <li>🤖 AI-powered email summaries</li>
            <li>📋 Extract tasks and action items</li>
            <li>✉️ Send emails directly from Lighthaus</li>
          </ul>
          <button className="btn-primary" onClick={connectGmail}>
            🔗 Connect Gmail Account
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="tab-content email">
      <header className="tab-header">
        <h1>📧 Email</h1>
        <div className="email-actions">
          <button className="btn-primary" onClick={() => setComposeOpen(true)}>
            ✏️ Compose
          </button>
          <button className="btn-secondary" onClick={loadEmails}>
            🔄 Refresh
          </button>
        </div>
      </header>

      {/* Search bar */}
      <div className="search-bar email-search">
        <input
          type="text"
          placeholder="Search emails..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyPress={(e) => e.key === 'Enter' && searchEmails()}
        />
        <button onClick={searchEmails}>🔍</button>
      </div>

      {/* Filter tabs */}
      <div className="filter-bar">
        {(['inbox', 'unread', 'sent', 'starred'] as const).map(f => (
          <button
            key={f}
            className={`filter-btn ${filter === f ? 'active' : ''}`}
            onClick={() => setFilter(f)}
          >
            {f === 'inbox' && '📥'} {f === 'unread' && '🔵'} {f === 'sent' && '📤'} {f === 'starred' && '⭐'}
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      {/* Email list + detail view */}
      <div className="email-layout">
        <div className="email-list">
          {emails.length === 0 ? (
            <p className="empty-state">No emails found</p>
          ) : (
            emails.map(email => (
              <div
                key={email.id}
                className={`email-item ${!email.isRead ? 'unread' : ''} ${selectedEmail?.id === email.id ? 'selected' : ''}`}
                onClick={() => openEmail(email)}
              >
                <div className="email-sender">{email.from}</div>
                <div className="email-subject">{email.subject}</div>
                <div className="email-snippet">{email.snippet}</div>
                <div className="email-meta">
                  <span className="email-date">{formatEmailDate(email.date)}</span>
                  {email.hasAttachments && <span className="email-attachment">📎</span>}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Email detail panel */}
        {selectedEmail && (
          <div className="email-detail">
            <div className="email-detail-header">
              <h2>{selectedEmail.subject}</h2>
              <div className="email-detail-meta">
                <span>From: {selectedEmail.from}</span>
                <span>To: {selectedEmail.to}</span>
                <span>{formatEmailDate(selectedEmail.date)}</span>
              </div>
              <div className="email-detail-actions">
                <button className="btn-secondary" onClick={() => summarizeEmail(selectedEmail)}>
                  {summarizing ? '...' : '🤖 AI Summary'}
                </button>
                <button className="btn-secondary" onClick={() => extractTasks(selectedEmail)}>
                  📋 Extract Tasks
                </button>
                <button className="btn-secondary" onClick={() => {
                  setComposeData({ to: selectedEmail.from, subject: `Re: ${selectedEmail.subject}`, body: '' });
                  setComposeOpen(true);
                }}>
                  ↩️ Reply
                </button>
                <button className="btn-danger" onClick={() => deleteEmail(selectedEmail)}>
                  🗑️ Delete
                </button>
              </div>
            </div>

            {aiSummary && (
              <div className="email-ai-summary">
                <strong>🤖 AI Summary:</strong>
                <p>{aiSummary}</p>
              </div>
            )}

            <div className="email-body" dangerouslySetInnerHTML={{ __html: selectedEmail.body || selectedEmail.snippet }} />
          </div>
        )}
      </div>

      {/* Compose modal */}
      {composeOpen && (
        <div className="modal-overlay" onClick={() => setComposeOpen(false)}>
          <div className="compose-modal" onClick={e => e.stopPropagation()}>
            <header className="compose-header">
              <h2>✏️ New Email</h2>
              <button className="close-btn" onClick={() => setComposeOpen(false)}>×</button>
            </header>
            <div className="compose-body">
              <input
                type="email"
                placeholder="To"
                value={composeData.to}
                onChange={(e) => setComposeData({ ...composeData, to: e.target.value })}
              />
              <input
                type="text"
                placeholder="Subject"
                value={composeData.subject}
                onChange={(e) => setComposeData({ ...composeData, subject: e.target.value })}
              />
              <textarea
                placeholder="Write your message..."
                value={composeData.body}
                onChange={(e) => setComposeData({ ...composeData, body: e.target.value })}
              />
            </div>
            <footer className="compose-footer">
              <button className="btn-primary" onClick={sendEmail}>📤 Send</button>
              <button className="btn-secondary" onClick={() => setComposeOpen(false)}>Cancel</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================
// CALENDAR TAB - Google Calendar Integration
// ============================================

interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  start: string;
  end: string;
  location?: string;
  attendees?: string[];
  isAllDay: boolean;
  calendarId: string;
  calendarName: string;
  color?: string;
}

function CalendarTab() {
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [newEvent, setNewEvent] = useState({
    title: '',
    description: '',
    start: '',
    end: '',
    location: '',
    isAllDay: false
  });

  useEffect(() => {
    checkCalendarConnection();
  }, []);

  useEffect(() => {
    if (isConnected) {
      loadEvents();
    }
  }, [isConnected, selectedDate, view]);

  async function checkCalendarConnection() {
    setIsLoading(true);
    try {
      const result = await window.lighthaus?.calendar?.checkConnection();
      setIsConnected(result?.connected || false);
    } catch (err) {
      console.error('Failed to check Calendar connection:', err);
      setIsConnected(false);
    }
    setIsLoading(false);
  }

  async function connectCalendar() {
    try {
      const result = await window.lighthaus?.calendar?.connect();
      if (result?.success) {
        setIsConnected(true);
        loadEvents();
      }
    } catch (err) {
      console.error('Failed to connect Calendar:', err);
    }
  }

  async function loadEvents() {
    try {
      const { start, end } = getDateRange(selectedDate, view);
      const result = await window.lighthaus?.calendar?.list({ start, end });
      if (result?.success) {
        setEvents(result.events || []);
      }
    } catch (err) {
      console.error('Failed to load events:', err);
    }
  }

  async function createEvent() {
    if (!newEvent.title || !newEvent.start || !newEvent.end) return;
    try {
      const result = await window.lighthaus?.calendar?.create(newEvent);
      if (result?.success) {
        setCreateEventOpen(false);
        setNewEvent({ title: '', description: '', start: '', end: '', location: '', isAllDay: false });
        loadEvents();
      }
    } catch (err) {
      console.error('Failed to create event:', err);
    }
  }

  async function extractMeetingNotes(event: CalendarEvent) {
    try {
      const result = await window.lighthaus?.calendar?.extractNotes(event.id);
      if (result?.success) {
        alert(`Extracted notes and action items from meeting!`);
      }
    } catch (err) {
      console.error('Failed to extract notes:', err);
    }
  }

  function getDateRange(date: Date, view: 'day' | 'week' | 'month') {
    const start = new Date(date);
    const end = new Date(date);

    if (view === 'day') {
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
    } else if (view === 'week') {
      const dayOfWeek = start.getDay();
      start.setDate(start.getDate() - dayOfWeek);
      start.setHours(0, 0, 0, 0);
      end.setDate(start.getDate() + 6);
      end.setHours(23, 59, 59, 999);
    } else {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      end.setMonth(end.getMonth() + 1);
      end.setDate(0);
      end.setHours(23, 59, 59, 999);
    }

    return { start: start.toISOString(), end: end.toISOString() };
  }

  function navigateDate(direction: 'prev' | 'next') {
    const newDate = new Date(selectedDate);
    if (view === 'day') {
      newDate.setDate(newDate.getDate() + (direction === 'next' ? 1 : -1));
    } else if (view === 'week') {
      newDate.setDate(newDate.getDate() + (direction === 'next' ? 7 : -7));
    } else {
      newDate.setMonth(newDate.getMonth() + (direction === 'next' ? 1 : -1));
    }
    setSelectedDate(newDate);
  }

  if (isLoading) {
    return (
      <div className="tab-content calendar">
        <div className="loading-state">
          <div className="spinner"></div>
          <p>Checking Calendar connection...</p>
        </div>
      </div>
    );
  }

  if (!isConnected) {
    return (
      <div className="tab-content calendar">
        <header className="tab-header">
          <h1>📅 Calendar</h1>
          <p className="subtitle">Connect your Google Calendar to view and manage events</p>
        </header>

        <div className="connect-prompt">
          <div className="connect-icon">📆</div>
          <h2>Connect Google Calendar</h2>
          <p>Link your Google Calendar to:</p>
          <ul>
            <li>📅 View all your events</li>
            <li>➕ Create events directly from Lighthaus</li>
            <li>📝 Extract meeting notes and action items</li>
            <li>🔔 Get smart reminders</li>
          </ul>
          <button className="btn-primary" onClick={connectCalendar}>
            🔗 Connect Google Calendar
          </button>
        </div>
      </div>
    );
  }

  // Group events by day for display
  const eventsByDay = events.reduce((acc, event) => {
    const day = new Date(event.start).toDateString();
    if (!acc[day]) acc[day] = [];
    acc[day].push(event);
    return acc;
  }, {} as Record<string, CalendarEvent[]>);

  return (
    <div className="tab-content calendar">
      <header className="tab-header">
        <h1>📅 Calendar</h1>
        <div className="calendar-actions">
          <button className="btn-primary" onClick={() => setCreateEventOpen(true)}>
            ➕ New Event
          </button>
          <button className="btn-secondary" onClick={loadEvents}>
            🔄 Refresh
          </button>
        </div>
      </header>

      {/* Calendar navigation */}
      <div className="calendar-nav">
        <div className="date-navigation">
          <button className="btn-nav" onClick={() => navigateDate('prev')}>←</button>
          <span className="current-date">
            {selectedDate.toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
              ...(view === 'day' && { day: 'numeric' })
            })}
          </span>
          <button className="btn-nav" onClick={() => navigateDate('next')}>→</button>
          <button className="btn-today" onClick={() => setSelectedDate(new Date())}>Today</button>
        </div>

        <div className="view-toggle">
          {(['day', 'week', 'month'] as const).map(v => (
            <button
              key={v}
              className={`view-btn ${view === v ? 'active' : ''}`}
              onClick={() => setView(v)}
            >
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Events list */}
      <div className="calendar-events">
        {Object.keys(eventsByDay).length === 0 ? (
          <p className="empty-state">No events for this period</p>
        ) : (
          Object.entries(eventsByDay).sort(([a], [b]) => new Date(a).getTime() - new Date(b).getTime()).map(([day, dayEvents]) => (
            <div key={day} className="calendar-day">
              <h3 className="day-header">
                {new Date(day).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
              </h3>
              <div className="day-events">
                {dayEvents.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()).map(event => (
                  <div
                    key={event.id}
                    className={`event-card ${selectedEvent?.id === event.id ? 'selected' : ''}`}
                    onClick={() => setSelectedEvent(event)}
                    style={{ borderLeftColor: event.color || 'var(--accent-blue)' }}
                  >
                    <div className="event-time">
                      {event.isAllDay ? 'All day' : formatEventTime(event.start, event.end)}
                    </div>
                    <div className="event-title">{event.title}</div>
                    {event.location && <div className="event-location">📍 {event.location}</div>}
                    <div className="event-calendar">{event.calendarName}</div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Event detail modal */}
      {selectedEvent && (
        <div className="modal-overlay" onClick={() => setSelectedEvent(null)}>
          <div className="event-detail-modal" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{selectedEvent.title}</h2>
              <button className="close-btn" onClick={() => setSelectedEvent(null)}>×</button>
            </header>
            <div className="modal-body">
              <div className="event-info">
                <p><strong>📅</strong> {formatEventDateTime(selectedEvent.start, selectedEvent.end, selectedEvent.isAllDay)}</p>
                {selectedEvent.location && <p><strong>📍</strong> {selectedEvent.location}</p>}
                {selectedEvent.description && <p><strong>📝</strong> {selectedEvent.description}</p>}
                {selectedEvent.attendees && selectedEvent.attendees.length > 0 && (
                  <p><strong>👥</strong> {selectedEvent.attendees.join(', ')}</p>
                )}
              </div>
              <div className="event-actions">
                <button className="btn-secondary" onClick={() => extractMeetingNotes(selectedEvent)}>
                  📋 Extract Meeting Notes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create event modal */}
      {createEventOpen && (
        <div className="modal-overlay" onClick={() => setCreateEventOpen(false)}>
          <div className="create-event-modal" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>➕ New Event</h2>
              <button className="close-btn" onClick={() => setCreateEventOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <input
                type="text"
                placeholder="Event title"
                value={newEvent.title}
                onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
              />
              <div className="datetime-inputs">
                <input
                  type="datetime-local"
                  value={newEvent.start}
                  onChange={(e) => setNewEvent({ ...newEvent, start: e.target.value })}
                />
                <span>to</span>
                <input
                  type="datetime-local"
                  value={newEvent.end}
                  onChange={(e) => setNewEvent({ ...newEvent, end: e.target.value })}
                />
              </div>
              <input
                type="text"
                placeholder="Location (optional)"
                value={newEvent.location}
                onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })}
              />
              <textarea
                placeholder="Description (optional)"
                value={newEvent.description}
                onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })}
              />
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={newEvent.isAllDay}
                  onChange={(e) => setNewEvent({ ...newEvent, isAllDay: e.target.checked })}
                />
                All day event
              </label>
            </div>
            <footer className="modal-footer">
              <button className="btn-primary" onClick={createEvent}>➕ Create Event</button>
              <button className="btn-secondary" onClick={() => setCreateEventOpen(false)}>Cancel</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

// Helper functions for Email and Calendar
function formatEmailDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } else if (diffDays === 1) {
    return 'Yesterday';
  } else if (diffDays < 7) {
    return date.toLocaleDateString('en-US', { weekday: 'short' });
  } else {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
}

function formatEventTime(start: string, end: string): string {
  const startDate = new Date(start);
  const endDate = new Date(end);
  return `${startDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} - ${endDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

function formatEventDateTime(start: string, end: string, isAllDay: boolean): string {
  const startDate = new Date(start);
  const endDate = new Date(end);

  if (isAllDay) {
    if (startDate.toDateString() === endDate.toDateString()) {
      return startDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    }
    return `${startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }

  return `${startDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} ${startDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} - ${endDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

// ============================================
// REVIEW QUEUE TAB - Items needing human review (50-89% confidence)
// ============================================

function ReviewQueueTab() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadReviewQueue();
  }, []);

  async function loadReviewQueue() {
    setLoading(true);
    try {
      const result = await window.lighthaus?.brain.getReviewQueue();
      if (result?.success) {
        setItems(result.items || []);
      }
    } catch (err) {
      console.error('Failed to load review queue:', err);
    }
    setLoading(false);
  }

  async function approveItem(id: string) {
    try {
      await window.lighthaus?.brain.update(id, { review_needed: false, confidence: 95 });
      setItems(items.filter(i => i.id !== id));
    } catch (err) {
      console.error('Failed to approve item:', err);
    }
  }

  async function rejectItem(id: string) {
    try {
      await window.lighthaus?.brain.delete(id);
      setItems(items.filter(i => i.id !== id));
    } catch (err) {
      console.error('Failed to reject item:', err);
    }
  }

  async function changeType(id: string, newType: string) {
    try {
      await window.lighthaus?.brain.update(id, { type: newType as any, review_needed: false, confidence: 90 });
      setItems(items.filter(i => i.id !== id));
    } catch (err) {
      console.error('Failed to change type:', err);
    }
  }

  const getConfidenceColor = (confidence: number) => {
    if (confidence >= 80) return '#22c55e'; // Green
    if (confidence >= 65) return '#eab308'; // Yellow
    return '#f97316'; // Orange
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'task': return '📋';
      case 'promise': return '🤝';
      case 'idea': return '💡';
      case 'memory': return '🧠';
      case 'note': return '📝';
      default: return '❓';
    }
  };

  if (loading) {
    return (
      <div className="tab-content review-queue">
        <div className="loading-state">
          <div className="spinner"></div>
          <p>Loading review queue...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="tab-content review-queue">
      <header className="tab-header">
        <h1>🔍 Review Queue</h1>
        <p className="subtitle">Items with 50-89% confidence need your review</p>
        <button className="btn-secondary" onClick={loadReviewQueue}>🔄 Refresh</button>
      </header>

      {items.length === 0 ? (
        <div className="empty-state-large">
          <span className="empty-icon">✅</span>
          <h2>All caught up!</h2>
          <p>No items need review right now.</p>
        </div>
      ) : (
        <div className="review-list">
          <div className="review-count">{items.length} items to review</div>
          {items.map(item => (
            <div key={item.id} className="review-card">
              <div className="review-card-header">
                <span className="review-type-badge" style={{ background: `${getTypeIcon(item.type) === '📋' ? 'var(--accent-blue)' : getTypeIcon(item.type) === '🤝' ? 'var(--accent-amber)' : 'var(--accent-green)'}20` }}>
                  {getTypeIcon(item.type)} {item.type}
                </span>
                <span
                  className="review-confidence"
                  style={{ color: getConfidenceColor(item.confidence || 50) }}
                >
                  {item.confidence || 50}% confidence
                </span>
              </div>

              <div className="review-content">{item.content}</div>

              <div className="review-meta">
                {item.person && <span className="review-person">👤 {item.person}</span>}
                {item.source && <span className="review-source">📍 {item.source}</span>}
                <span className="review-date">{new Date(item.created_at).toLocaleDateString()}</span>
              </div>

              <div className="review-actions">
                <button className="btn-approve" onClick={() => approveItem(item.id)} title="Keep as-is">
                  ✓ Approve
                </button>
                <button className="btn-reject" onClick={() => rejectItem(item.id)} title="Delete this item">
                  ✗ Reject
                </button>
                <div className="type-change-dropdown">
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) changeType(item.id, e.target.value);
                    }}
                  >
                    <option value="" disabled>Change type...</option>
                    <option value="task">📋 Task</option>
                    <option value="promise">🤝 Promise</option>
                    <option value="idea">💡 Idea</option>
                    <option value="memory">🧠 Memory</option>
                    <option value="note">📝 Note</option>
                  </select>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================
// SETTINGS TAB - Full settings from types.ts
// ============================================

function SettingsTab() {
  const [config, setConfig] = useState<any>({});
  const [settings, setSettings] = useState<any>({});
  const [importStatus, setImportStatus] = useState<string>('');
  const [docUploadStatus, setDocUploadStatus] = useState<string>('');
  const [usageStats, setUsageStats] = useState(() => getUsageDisplay());
  const [saveStatus, setSaveStatus] = useState<string>('');
  const [googleStatus, setGoogleStatus] = useState<{ authenticated: boolean; email?: string }>({ authenticated: false });
  const [folderWatchStatus, setFolderWatchStatus] = useState<{ watching: boolean; folder: string | null }>({ watching: false, folder: null });
  const [folderWatchMessage, setFolderWatchMessage] = useState<string>('');

  // Database Debug State
  const [dbItems, setDbItems] = useState<any[]>([]);
  const [dbLoading, setDbLoading] = useState(false);
  const [dbFilter, setDbFilter] = useState<string>('all');
  const [dbSearch, setDbSearch] = useState<string>('');
  const [dbStats, setDbStats] = useState<any>(null);

  useEffect(() => {
    loadConfig();
    loadSettings();
    checkGoogleStatus();
    loadFolderWatchStatus();

    // Listen for folder watcher events
    const unsubscribeStatus = window.lighthaus?.on('folder-watcher-status', (status: any) => {
      setFolderWatchStatus(status);
    });
    const unsubscribeComplete = window.lighthaus?.on('folder-import-complete', (data: any) => {
      setFolderWatchMessage(`✓ Auto-imported ${data.savedCount} items from ${data.fileName}`);
      setTimeout(() => setFolderWatchMessage(''), 5000);
    });

    return () => {
      unsubscribeStatus?.();
      unsubscribeComplete?.();
    };
  }, []);

  async function loadFolderWatchStatus() {
    try {
      const status = await window.lighthaus?.folderWatcher.getStatus();
      if (status) {
        setFolderWatchStatus(status);
      }
    } catch (err) {
      console.error('Failed to load folder watch status:', err);
    }
  }

  async function loadConfig() {
    try {
      const result = await window.lighthaus?.config.get();
      if (result) {
        setConfig(result);
      }
    } catch (err) {
      console.error('Failed to load config:', err);
    }
  }

  async function loadSettings() {
    try {
      const result = await window.lighthaus?.settings.get();
      if (result) {
        setSettings(result);
        // Apply saved theme and font size immediately
        if (result.theme) {
          document.documentElement.setAttribute('data-theme', result.theme);
        }
        if (result.font_size) {
          document.documentElement.setAttribute('data-font-size', result.font_size);
        }
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  }

  async function checkGoogleStatus() {
    try {
      const result = await window.lighthaus?.google.getStatus();
      setGoogleStatus(result || { authenticated: false });
    } catch (err) {
      console.error('Failed to check Google status:', err);
    }
  }

  async function saveSettings(updates: any) {
    setSaveStatus('Saving...');
    try {
      const result = await window.lighthaus?.settings.save(updates);
      if (result?.success) {
        setSettings({ ...settings, ...updates });
        setSaveStatus('✓ Saved');
        setTimeout(() => setSaveStatus(''), 2000);

        // Apply theme change immediately
        if (updates.theme) {
          document.documentElement.setAttribute('data-theme', updates.theme);
        }
        // Apply font size change immediately
        if (updates.font_size) {
          document.documentElement.setAttribute('data-font-size', updates.font_size);
        }
      } else {
        setSaveStatus('✗ Failed to save');
      }
    } catch (err) {
      console.error('Failed to save settings:', err);
      setSaveStatus('✗ Error saving');
    }
  }

  async function connectGoogle() {
    try {
      const result = await window.lighthaus?.google.startAuth();
      if (result?.success) {
        setGoogleStatus({ authenticated: true, email: result.email });
      }
    } catch (err) {
      console.error('Failed to connect Google:', err);
    }
  }

  async function disconnectGoogle() {
    try {
      await window.lighthaus?.google.logout();
      setGoogleStatus({ authenticated: false });
    } catch (err) {
      console.error('Failed to disconnect Google:', err);
    }
  }

  // Database Debug Functions
  async function loadDatabaseItems() {
    setDbLoading(true);
    try {
      const options: any = { limit: 100 };
      if (dbFilter !== 'all') {
        options.type = dbFilter;
      }
      const result = await window.lighthaus?.brain.list(options);
      if (result?.success) {
        let items = result.items || [];
        // Client-side search filter
        if (dbSearch.trim()) {
          const searchLower = dbSearch.toLowerCase();
          items = items.filter((item: any) =>
            item.content?.toLowerCase().includes(searchLower) ||
            item.person?.toLowerCase().includes(searchLower)
          );
        }
        setDbItems(items);
      }
    } catch (err) {
      console.error('Failed to load database items:', err);
    }
    setDbLoading(false);
  }

  async function loadDatabaseStats() {
    try {
      const stats = await window.lighthaus?.brain.getStats();
      setDbStats(stats);
    } catch (err) {
      console.error('Failed to load database stats:', err);
    }
  }

  async function testVectorSearch(query: string) {
    if (!query.trim()) return;
    setDbLoading(true);
    try {
      const result = await window.lighthaus?.brain.vectorSearch(query, { limit: 10 });
      if (result?.success) {
        setDbItems(result.results || []);
      }
    } catch (err) {
      console.error('Vector search failed:', err);
    }
    setDbLoading(false);
  }

  async function importStarterData() {
    setImportStatus('Importing starter memories...');
    try {
      const starterItems = [
        { type: 'memory', content: "Wolf is the VP of Engineering at Diversified, a broadcast media integration company. He leads technical teams working on broadcast infrastructure, media workflows, and engineering solutions for major clients.", confidence: 100, priority: 'high', source: 'import' },
        { type: 'memory', content: "Wolf has ADHD and dyslexia. He prefers concise bullet points, clear action items, and direct communication. Avoid long paragraphs and get to the point quickly.", confidence: 100, priority: 'high', source: 'import' },
        { type: 'memory', content: "Lighthaus is Wolf's personal project - a voice-first 'second brain' app designed specifically for ADHD users. It captures voice continuously, transcribes, and extracts tasks/promises/ideas with AI confidence scoring.", confidence: 100, priority: 'high', source: 'import' },
        { type: 'memory', content: "Wolf uses voice-to-text frequently and appreciates when systems auto-correct common transcription errors. His name 'Wolf' is often misheard as 'Brian', 'Walt', or 'Woof'.", confidence: 100, priority: 'high', source: 'import' },
        { type: 'memory', content: "The Lighthaus vision includes an 'infinite loop' - continuous recording in 5-10 second chunks with real-time transcription and AI monitoring for commitments, tasks, and emotional state.", confidence: 100, priority: 'high', source: 'import' },
        { type: 'memory', content: "Wolf prefers accountability frameworks and clear tracking of commitments. He values systems that help him remember promises made to others and deadlines.", confidence: 95, priority: 'high', source: 'import' },
        { type: 'memory', content: "Morning digests are important for Wolf's ADHD management - Lighthaus generates daily summaries of pending tasks, upcoming deadlines, and recent commitments.", confidence: 95, priority: 'high', source: 'import' },
        { type: 'memory', content: "Diversified has specific project workflows: PMO (Project Management Office), F&FS (Finance & Field Services), and ENG (Engineering). Wolf works across these departments.", confidence: 95, priority: 'medium', source: 'import' },
      ];

      const result = await window.lighthaus?.brain.bulkImport(starterItems as any);
      if (result?.success) {
        setImportStatus(`✓ Imported ${result.success_count || 0} memories successfully!`);
      } else {
        setImportStatus('✗ Import failed');
      }
    } catch (err) {
      console.error('Import failed:', err);
      setImportStatus('✗ Import failed: ' + (err as Error).message);
    }
  }

  return (
    <div className="tab-content settings">
      <header className="tab-header">
        <h1>⚙️ Settings</h1>
        {saveStatus && <span className="save-status">{saveStatus}</span>}
      </header>

      <div className="settings-sections">
        {/* Google Integration */}
        <section className="settings-section">
          <h2>🔗 Google Integration</h2>
          <p className="section-description">Connect Gmail and Google Calendar</p>
          <div className="setting-item google-connection">
            {googleStatus.authenticated ? (
              <>
                <div className="google-connected">
                  <span className="google-icon">✓</span>
                  <span className="google-email">{googleStatus.email}</span>
                </div>
                <button className="btn-secondary" onClick={disconnectGoogle}>Disconnect</button>
              </>
            ) : (
              <button className="btn-primary" onClick={connectGoogle}>
                🔗 Connect Google Account
              </button>
            )}
          </div>
        </section>

        {/* API Keys */}
        <section className="settings-section">
          <h2>🔑 API Keys</h2>
          <div className="setting-item">
            <label>Claude API Key</label>
            <input type="password" value={config.claudeKey || ''} readOnly placeholder="sk-ant-..." />
            <span className={`status ${config.claudeKey ? 'connected' : 'missing'}`}>
              {config.claudeKey ? '✓ Connected' : '✗ Not configured'}
            </span>
          </div>
          <div className="setting-item">
            <label>OpenAI API Key (Whisper)</label>
            <input type="password" value={config.openaiKey || ''} readOnly placeholder="sk-..." />
            <span className={`status ${config.openaiKey ? 'connected' : 'missing'}`}>
              {config.openaiKey ? '✓ Connected' : '✗ Not configured'}
            </span>
          </div>
          <div className="setting-item">
            <label>Hume API Key (Emotional AI)</label>
            <input type="password" value={config.humeKey || ''} readOnly placeholder="..." />
            <span className={`status ${config.humeKey ? 'connected' : 'missing'}`}>
              {config.humeKey ? '✓ Connected' : '✗ Not configured'}
            </span>
          </div>
        </section>

        {/* Digest Settings */}
        <section className="settings-section">
          <h2>☀️ Morning Digest</h2>
          <div className="setting-item toggle">
            <label>Enable Daily Digest</label>
            <input
              type="checkbox"
              checked={settings.digest_enabled || false}
              onChange={(e) => saveSettings({ digest_enabled: e.target.checked })}
            />
          </div>
          <div className="setting-item">
            <label>Digest Time</label>
            <input
              type="time"
              value={settings.digest_time || '07:00'}
              onChange={(e) => saveSettings({ digest_time: e.target.value })}
            />
          </div>
        </section>

        {/* Weekly Review */}
        <section className="settings-section">
          <h2>📅 Weekly Review</h2>
          <div className="setting-item toggle">
            <label>Enable Weekly Review</label>
            <input
              type="checkbox"
              checked={settings.weekly_review_enabled || false}
              onChange={(e) => saveSettings({ weekly_review_enabled: e.target.checked })}
            />
          </div>
          <div className="setting-item">
            <label>Review Day</label>
            <select
              value={settings.weekly_review_day || 0}
              onChange={(e) => saveSettings({ weekly_review_day: parseInt(e.target.value) })}
            >
              <option value={0}>Sunday</option>
              <option value={1}>Monday</option>
              <option value={5}>Friday</option>
              <option value={6}>Saturday</option>
            </select>
          </div>
        </section>

        {/* Recording & Transcription */}
        <section className="settings-section">
          <h2>🎙️ Recording & Transcription</h2>
          <div className="setting-item toggle">
            <label>Auto-Transcribe Recordings</label>
            <input
              type="checkbox"
              checked={settings.auto_transcribe || false}
              onChange={(e) => saveSettings({ auto_transcribe: e.target.checked })}
            />
          </div>
          <div className="setting-item toggle">
            <label>Auto-Extract Items</label>
            <input
              type="checkbox"
              checked={settings.auto_extract || false}
              onChange={(e) => saveSettings({ auto_extract: e.target.checked })}
            />
          </div>
          <div className="setting-item">
            <label>Audio Retention (days)</label>
            <select
              value={settings.audio_retention_days || 5}
              onChange={(e) => saveSettings({ audio_retention_days: parseInt(e.target.value) })}
            >
              <option value={1}>1 day</option>
              <option value={3}>3 days</option>
              <option value={5}>5 days</option>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
              <option value={30}>30 days</option>
            </select>
          </div>
        </section>

        {/* Emotional Monitoring (Phase 3) */}
        <section className="settings-section">
          <h2>💚 Emotional Monitoring</h2>
          <p className="section-description">Detect stress levels during recordings (requires Hume API)</p>
          <div className="setting-item toggle">
            <label>Enable Emotional Monitoring</label>
            <input
              type="checkbox"
              checked={settings.emotional_monitoring || false}
              onChange={(e) => saveSettings({ emotional_monitoring: e.target.checked })}
              disabled={!config.humeKey}
            />
            {!config.humeKey && <span className="setting-note">Requires Hume API key</span>}
          </div>
          <div className="setting-item">
            <label>Sensitivity</label>
            <select
              value={settings.emotional_sensitivity || 'medium'}
              onChange={(e) => saveSettings({ emotional_sensitivity: e.target.value })}
              disabled={!settings.emotional_monitoring}
            >
              <option value="early">Early (more alerts)</option>
              <option value="medium">Medium (balanced)</option>
              <option value="late">Late (fewer alerts)</option>
            </select>
          </div>
        </section>

        {/* Notifications */}
        <section className="settings-section">
          <h2>🔔 Notifications</h2>
          <div className="setting-item">
            <label>Notification Style</label>
            <select
              value={settings.notification_style || 'gentle'}
              onChange={(e) => saveSettings({ notification_style: e.target.value })}
            >
              <option value="silent">Silent (no sounds)</option>
              <option value="gentle">Gentle (subtle)</option>
              <option value="urgent">Urgent (attention-grabbing)</option>
            </select>
          </div>
        </section>

        {/* Appearance */}
        <section className="settings-section">
          <h2>🎨 Appearance</h2>
          <div className="setting-item">
            <label>Theme</label>
            <select
              value={settings.theme || 'dark'}
              onChange={(e) => saveSettings({ theme: e.target.value })}
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </div>
          <div className="setting-item">
            <label>Font Size</label>
            <select
              value={settings.font_size || 'medium'}
              onChange={(e) => saveSettings({ font_size: e.target.value })}
            >
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </div>
        </section>

        {/* Data Management */}
        <section className="settings-section">
          <h2>📂 Data Management</h2>
          <div className="setting-item">
            <label>Data Folder</label>
            <input type="text" value={config.dataFolder || ''} readOnly />
          </div>
          <div className="setting-item">
            <label>Import Starter Data</label>
            <button className="btn-secondary" onClick={importStarterData}>
              Import Wolf's Memory Bank
            </button>
            {importStatus && <span className="import-status">{importStatus}</span>}
          </div>
        </section>

        {/* Document Upload - All formats - MULTI-FILE SUPPORT */}
        <section className="settings-section">
          <h2>📄 Document Upload</h2>
          <p className="section-description">Upload multiple documents at once. Full documents are saved as searchable context + extracted memories.</p>
          <div className="setting-item">
            <label>Upload Documents (select multiple)</label>
            <input
              type="file"
              multiple
              accept=".txt,.md,.text,.doc,.docx,.pdf,.xls,.xlsx,.csv,.rtf,image/*"
              onChange={async (e) => {
                const files = e.target.files;
                if (!files || files.length === 0) return;

                const totalFiles = files.length;
                let processed = 0;
                let totalSaved = 0;
                let totalContext = 0;
                const errors: string[] = [];

                setDocUploadStatus(`Processing ${totalFiles} file(s)...`);

                // Process files sequentially to avoid overwhelming the API
                for (let i = 0; i < files.length; i++) {
                  const file = files[i];
                  const ext = file.name.split('.').pop()?.toLowerCase() || '';

                  setDocUploadStatus(`Processing ${i + 1}/${totalFiles}: ${file.name}...`);

                  try {
                    // Handle text-based files directly
                    if (['txt', 'md', 'text', 'csv', 'rtf'].includes(ext)) {
                      const text = await file.text();
                      const result = await window.lighthaus?.extraction.importDocument(text, file.name);
                      if (result?.success) {
                        totalSaved += result.savedCount || 0;
                        totalContext += result.contextChunks || 0;
                        processed++;
                      } else {
                        errors.push(`${file.name}: ${result?.error || 'Unknown error'}`);
                      }
                    }
                    // Handle binary files (Word, PDF, Excel, images)
                    else {
                      const buffer = await file.arrayBuffer();
                      const base64 = btoa(
                        new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
                      );

                      // Determine MIME type
                      let mimeType = file.type;
                      if (!mimeType) {
                        const mimeMap: Record<string, string> = {
                          'pdf': 'application/pdf',
                          'doc': 'application/msword',
                          'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                          'xls': 'application/vnd.ms-excel',
                          'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                          'png': 'image/png',
                          'jpg': 'image/jpeg',
                          'jpeg': 'image/jpeg',
                          'gif': 'image/gif',
                          'webp': 'image/webp'
                        };
                        mimeType = mimeMap[ext] || 'application/octet-stream';
                      }

                      const result = await window.lighthaus?.extraction.importFile({
                        data: base64,
                        mimeType: mimeType,
                        name: file.name
                      });

                      if (result?.success) {
                        totalSaved += result.savedCount || 0;
                        totalContext += result.contextChunks || 0;
                        processed++;
                      } else {
                        errors.push(`${file.name}: ${result?.error || 'Unknown error'}`);
                      }
                    }
                  } catch (err) {
                    console.error(`Document upload failed for ${file.name}:`, err);
                    errors.push(`${file.name}: Processing error`);
                  }
                }

                // Final status
                let statusText = `✓ Processed ${processed}/${totalFiles} files`;
                if (totalContext > 0) {
                  statusText += ` • ${totalContext} context chunks + ${totalSaved - totalContext} extracted items`;
                } else {
                  statusText += ` • ${totalSaved} total items saved`;
                }
                if (errors.length > 0) {
                  statusText += ` • ${errors.length} error(s)`;
                  console.error('Import errors:', errors);
                }
                setDocUploadStatus(statusText);

                // Clear the input so the same files can be re-selected if needed
                e.target.value = '';
              }}
            />
            <div className="supported-formats">
              Supported: Word (.doc, .docx), PDF, Excel (.xls, .xlsx), CSV, Text, Markdown, Images
              <br />
              <strong>NEW:</strong> Full documents are now saved as searchable context for better AI recall
            </div>
            {docUploadStatus && <span className="import-status">{docUploadStatus}</span>}
          </div>
        </section>

        {/* Folder Watch - Auto Import */}
        <section className="settings-section">
          <h2>📁 Folder Watch (Auto-Import)</h2>
          <p className="section-description">
            Automatically import files dropped into a watched folder.
            Supports text, markdown, images, and JSON exports.
          </p>
          <div className="setting-item">
            <div className="folder-watch-status">
              {folderWatchStatus.watching ? (
                <>
                  <span className="status-indicator watching">● Watching</span>
                  <span className="folder-path">{folderWatchStatus.folder}</span>
                </>
              ) : (
                <span className="status-indicator stopped">○ Not watching</span>
              )}
            </div>
            <div className="folder-watch-controls">
              {folderWatchStatus.watching ? (
                <button
                  className="btn-secondary"
                  onClick={async () => {
                    await window.lighthaus?.folderWatcher.stop();
                    setFolderWatchStatus({ watching: false, folder: null });
                    setFolderWatchMessage('Stopped watching folder');
                  }}
                >
                  Stop Watching
                </button>
              ) : (
                <button
                  className="btn-primary"
                  onClick={async () => {
                    setFolderWatchMessage('Selecting folder...');
                    const result = await window.lighthaus?.folderWatcher.start();
                    if (result?.success) {
                      setFolderWatchMessage('✓ Folder watch started');
                      loadFolderWatchStatus();
                    } else {
                      setFolderWatchMessage(`✗ ${result?.error || 'Failed to start'}`);
                    }
                  }}
                >
                  Select Folder to Watch
                </button>
              )}
            </div>
            {folderWatchMessage && <span className="import-status">{folderWatchMessage}</span>}
          </div>
          <div className="supported-formats">
            Drop files into the watched folder and they'll be automatically processed.
            Processed files are moved to a "processed" subfolder.
          </div>
        </section>

        {/* API Usage */}
        <section className="settings-section">
          <h2>💰 API Usage & Costs</h2>
          <p className="section-description">Track your API usage</p>

          <div className="usage-grid">
            <div className="usage-card today">
              <div className="usage-header">Today</div>
              <div className="usage-cost">{usageStats.todayCost}</div>
              <div className="usage-details">{usageStats.todayDetails}</div>
              <div className="usage-requests">{usageStats.todayRequests} requests</div>
            </div>

            <div className="usage-card month">
              <div className="usage-header">This Month</div>
              <div className="usage-cost">{usageStats.monthCost}</div>
              <div className="usage-details">{usageStats.monthDetails}</div>
              <div className="usage-requests">{usageStats.monthRequests} requests</div>
            </div>

            <div className="usage-card all-time">
              <div className="usage-header">All Time</div>
              <div className="usage-cost">{usageStats.allTimeCost}</div>
              <div className="usage-requests">{usageStats.allTimeRequests} requests</div>
            </div>
          </div>

          <div className="setting-item">
            <button
              className="btn-secondary"
              onClick={() => setUsageStats(getUsageDisplay())}
            >
              🔄 Refresh Stats
            </button>
          </div>
        </section>

        {/* Database Debug Section */}
        <section className="settings-section db-debug">
          <h2>🗄️ Database Browser</h2>
          <p className="section-description">Browse and search your Supabase data. Test vector search to see what the AI finds.</p>

          {/* Stats Row */}
          <div className="db-stats-row">
            <button className="btn-secondary" onClick={() => { loadDatabaseStats(); loadDatabaseItems(); }}>
              🔄 Load Data
            </button>
            {dbStats && (
              <div className="db-stats-mini">
                <span>📋 {dbStats.tasks || 0}</span>
                <span>🤝 {dbStats.promises || 0}</span>
                <span>💡 {dbStats.ideas || 0}</span>
                <span>🧠 {dbStats.memories || 0}</span>
                <span>📝 {dbStats.notes || 0}</span>
              </div>
            )}
          </div>

          {/* Filter & Search */}
          <div className="db-controls">
            <select value={dbFilter} onChange={(e) => setDbFilter(e.target.value)}>
              <option value="all">All Types</option>
              <option value="memory">🧠 Memories</option>
              <option value="task">📋 Tasks</option>
              <option value="promise">🤝 Promises</option>
              <option value="idea">💡 Ideas</option>
              <option value="transcript">🎙️ Transcripts</option>
              <option value="context">📄 Context</option>
            </select>
            <input
              type="text"
              placeholder="Search content..."
              value={dbSearch}
              onChange={(e) => setDbSearch(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && loadDatabaseItems()}
            />
            <button className="btn-secondary" onClick={loadDatabaseItems}>
              Search
            </button>
          </div>

          {/* Vector Search Test */}
          <div className="db-vector-test">
            <input
              type="text"
              placeholder="Test vector search: 'What is my occupation?'"
              onKeyPress={(e) => {
                if (e.key === 'Enter') {
                  testVectorSearch((e.target as HTMLInputElement).value);
                }
              }}
            />
            <span className="hint">Press Enter to test what the AI finds for this query</span>
          </div>

          {/* Results */}
          <div className="db-results">
            {dbLoading ? (
              <div className="db-loading">Loading...</div>
            ) : dbItems.length === 0 ? (
              <div className="db-empty">Click "Load Data" to browse your database</div>
            ) : (
              <>
                <div className="db-count">{dbItems.length} items found</div>
                <div className="db-items-list">
                  {dbItems.map((item, i) => (
                    <div key={item.id || i} className="db-item">
                      <div className="db-item-header">
                        <span className="db-item-type">
                          {item.type === 'memory' ? '🧠' :
                           item.type === 'task' ? '📋' :
                           item.type === 'promise' ? '🤝' :
                           item.type === 'idea' ? '💡' :
                           item.type === 'transcript' ? '🎙️' :
                           item.type === 'context' ? '📄' : '📝'}
                          {item.type}
                        </span>
                        <span className="db-item-confidence">{item.confidence}%</span>
                        {item.similarity && <span className="db-item-similarity">similarity: {(item.similarity * 100).toFixed(1)}%</span>}
                      </div>
                      <div className="db-item-content">{item.content?.substring(0, 200)}{item.content?.length > 200 ? '...' : ''}</div>
                      {item.person && <div className="db-item-person">👤 {item.person}</div>}
                      <div className="db-item-meta">
                        <span>Source: {item.source || 'unknown'}</span>
                        <span>Has embedding: {item.embedding ? '✓' : '✗'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

// ============================================
// HELPER COMPONENTS
// ============================================

function StatCard({ icon, label, value, color, onClick }: { icon: string; label: string; value: number; color: string; onClick?: () => void }) {
  return (
    <div
      className={`stat-card ${color} ${onClick ? 'clickable' : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyPress={onClick ? (e) => e.key === 'Enter' && onClick() : undefined}
    >
      <span className="stat-icon">{icon}</span>
      <div className="stat-info">
        <span className="stat-value">{value}</span>
        <span className="stat-label">{label}</span>
      </div>
      {onClick && <span className="stat-arrow">→</span>}
    </div>
  );
}

// ============================================
// HELPER FUNCTIONS
// ============================================

function getTimeOfDay(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Morning';
  if (hour < 17) return 'Afternoon';
  return 'Evening';
}

function formatTimeDisplay(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatMarkdown(text: string): string {
  // Simple markdown formatting
  return text
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/^- (.*$)/gm, '<li>$1</li>')
    .replace(/\n/g, '<br>');
}
