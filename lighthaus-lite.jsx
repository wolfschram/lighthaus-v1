import React, { useState, useEffect, useCallback } from 'react';
import { Mic, Brain, CheckSquare, Lightbulb, Users, MessageSquare, Search, Sun, Settings, Trash2, Check, Clock, AlertCircle, ChevronDown, ChevronRight, Sparkles, Database, Zap } from 'lucide-react';

// Lighthaus Lite - The Intelligence Core
// This artifact demonstrates Jenny 2.0's AI extraction capabilities
// Native recording will connect to this same intelligence layer

const ITEM_TYPES = {
  task: { icon: CheckSquare, color: 'text-blue-500', bg: 'bg-blue-50', label: 'Task' },
  promise: { icon: Clock, color: 'text-purple-500', bg: 'bg-purple-50', label: 'Promise' },
  idea: { icon: Lightbulb, color: 'text-yellow-500', bg: 'bg-yellow-50', label: 'Idea' },
  memory: { icon: Brain, color: 'text-green-500', bg: 'bg-green-50', label: 'Memory' },
  note: { icon: MessageSquare, color: 'text-gray-500', bg: 'bg-gray-50', label: 'Note' }
};

export default function LighthausLite() {
  const [items, setItems] = useState([]);
  const [people, setPeople] = useState([]);
  const [transcripts, setTranscripts] = useState([]);
  const [inputText, setInputText] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState('capture');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoaded, setIsLoaded] = useState(false);
  const [showDigest, setShowDigest] = useState(false);
  const [digestContent, setDigestContent] = useState(null);
  const [expandedSections, setExpandedSections] = useState({ tasks: true, promises: true, ideas: false });

  // Load data from persistent storage on mount
  useEffect(() => {
    const loadData = async () => {
      try {
        const [itemsResult, peopleResult, transcriptsResult] = await Promise.all([
          window.storage.get('lighthaus-items'),
          window.storage.get('lighthaus-people'),
          window.storage.get('lighthaus-transcripts')
        ]);
        
        if (itemsResult?.value) setItems(JSON.parse(itemsResult.value));
        if (peopleResult?.value) setPeople(JSON.parse(peopleResult.value));
        if (transcriptsResult?.value) setTranscripts(JSON.parse(transcriptsResult.value));
      } catch (e) {
        console.log('No existing data or error loading');
      }
      setIsLoaded(true);
    };
    loadData();
  }, []);

  // Save data whenever it changes
  useEffect(() => {
    if (!isLoaded) return;
    const saveData = async () => {
      try {
        await Promise.all([
          window.storage.set('lighthaus-items', JSON.stringify(items)),
          window.storage.set('lighthaus-people', JSON.stringify(people)),
          window.storage.set('lighthaus-transcripts', JSON.stringify(transcripts))
        ]);
      } catch (e) {
        console.error('Error saving:', e);
      }
    };
    saveData();
  }, [items, people, transcripts, isLoaded]);

  // Process transcript with Claude API
  const processTranscript = async (text) => {
    setIsProcessing(true);
    
    const systemPrompt = `You are Jenny/Lighthaus, an AI assistant that extracts structured information from transcripts for people with ADHD.

EXTRACT these types with confidence scores (0-100):
- TASK: Action items (I need to, I should, I have to, remind me to)
- PROMISE: Commitments to others (I'll send you, I promise, by Friday)
- IDEA: Insights (what if we, I just realized, we could try)
- MEMORY: Facts to remember (their birthday is, they mentioned, remember that)
- NOTE: General information worth keeping

Also extract PEOPLE mentioned with context about them.

Return JSON only:
{
  "items": [
    {"type": "task|promise|idea|memory|note", "content": "...", "confidence": 90, "person": "name or null", "deadline": "date or null", "priority": "high|medium|low"}
  ],
  "people": [
    {"name": "...", "context": "...", "relationship": "..."}
  ],
  "summary": "One sentence summary of transcript"
}`;

    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 2000,
          system: systemPrompt,
          messages: [{ role: "user", content: `Extract from this transcript:\n\n${text}` }]
        })
      });

      const data = await response.json();
      const responseText = data.content.map(c => c.text || '').join('');
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      
      if (jsonMatch) {
        const extracted = JSON.parse(jsonMatch[0]);
        const timestamp = new Date().toISOString();
        
        // Add new items with IDs
        const newItems = (extracted.items || []).map((item, i) => ({
          ...item,
          id: `${timestamp}-${i}`,
          createdAt: timestamp,
          done: false,
          source: 'transcript'
        }));
        
        // Merge people (avoid duplicates)
        const newPeople = (extracted.people || []).filter(
          p => !people.some(existing => existing.name.toLowerCase() === p.name.toLowerCase())
        ).map(p => ({ ...p, id: `person-${Date.now()}-${Math.random()}`, firstMentioned: timestamp }));
        
        // Store transcript
        const newTranscript = {
          id: `transcript-${timestamp}`,
          text,
          summary: extracted.summary,
          createdAt: timestamp,
          itemCount: newItems.length
        };
        
        setItems(prev => [...newItems, ...prev]);
        setPeople(prev => [...newPeople, ...prev]);
        setTranscripts(prev => [newTranscript, ...prev]);
        setInputText('');
      }
    } catch (error) {
      console.error('Processing error:', error);
      alert('Error processing transcript. Check console.');
    }
    
    setIsProcessing(false);
  };

  // Chat with Jenny about your data
  const handleChat = async () => {
    if (!chatInput.trim()) return;
    
    const userMessage = chatInput;
    setChatHistory(prev => [...prev, { role: 'user', content: userMessage }]);
    setChatInput('');
    setIsProcessing(true);

    const contextData = {
      items: items.slice(0, 50),
      people: people.slice(0, 20),
      recentTranscripts: transcripts.slice(0, 5).map(t => t.summary)
    };

    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: `You are Jenny/Lighthaus, a second brain assistant. Be concise, direct, and helpful. 
You have access to the user's extracted items and people. Answer questions about their tasks, promises, ideas, and memories.
Be brief - ADHD-friendly responses. Bullet points when helpful.

User's data context:
${JSON.stringify(contextData, null, 2)}`,
          messages: [...chatHistory, { role: 'user', content: userMessage }].map(m => ({
            role: m.role,
            content: m.content
          }))
        })
      });

      const data = await response.json();
      const assistantMessage = data.content.map(c => c.text || '').join('');
      setChatHistory(prev => [...prev, { role: 'assistant', content: assistantMessage }]);
    } catch (error) {
      console.error('Chat error:', error);
      setChatHistory(prev => [...prev, { role: 'assistant', content: 'Error connecting. Try again.' }]);
    }
    
    setIsProcessing(false);
  };

  // Generate morning digest
  const generateDigest = async () => {
    setIsProcessing(true);
    
    const openTasks = items.filter(i => i.type === 'task' && !i.done);
    const openPromises = items.filter(i => i.type === 'promise' && !i.done);
    const recentIdeas = items.filter(i => i.type === 'idea').slice(0, 5);
    
    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 800,
          system: `You are Jenny generating a morning digest. Be direct, no fluff. ADHD-friendly format.
Structure:
1. TOP PRIORITY (1-3 items max)
2. PROMISES DUE (with who and when)
3. PATTERN NOTICED (optional - if you see something interesting)

Keep it SHORT. This is a quick scan, not a novel.`,
          messages: [{ 
            role: "user", 
            content: `Generate my digest:
Open tasks: ${JSON.stringify(openTasks)}
Open promises: ${JSON.stringify(openPromises)}
Recent ideas: ${JSON.stringify(recentIdeas)}`
          }]
        })
      });

      const data = await response.json();
      setDigestContent(data.content.map(c => c.text || '').join(''));
      setShowDigest(true);
    } catch (error) {
      console.error('Digest error:', error);
    }
    
    setIsProcessing(false);
  };

  // Mark item done
  const toggleDone = (id) => {
    setItems(prev => prev.map(item => 
      item.id === id ? { ...item, done: !item.done } : item
    ));
  };

  // Delete item
  const deleteItem = (id) => {
    setItems(prev => prev.filter(item => item.id !== id));
  };

  // Change item type
  const changeType = (id, newType) => {
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, type: newType } : item
    ));
  };

  // Filter items by search
  const filteredItems = items.filter(item =>
    item.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (item.person && item.person.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  // Group items by type
  const groupedItems = {
    tasks: filteredItems.filter(i => i.type === 'task' && !i.done),
    promises: filteredItems.filter(i => i.type === 'promise' && !i.done),
    ideas: filteredItems.filter(i => i.type === 'idea'),
    memories: filteredItems.filter(i => i.type === 'memory'),
    notes: filteredItems.filter(i => i.type === 'note'),
    done: filteredItems.filter(i => i.done)
  };

  const toggleSection = (section) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  // Item component
  const ItemCard = ({ item }) => {
    const TypeInfo = ITEM_TYPES[item.type];
    const Icon = TypeInfo.icon;
    
    return (
      <div className={`p-3 rounded-lg border ${item.done ? 'opacity-50 bg-gray-50' : TypeInfo.bg} mb-2`}>
        <div className="flex items-start gap-2">
          <button onClick={() => toggleDone(item.id)} className="mt-1">
            {item.done ? (
              <Check className="w-4 h-4 text-green-500" />
            ) : (
              <Icon className={`w-4 h-4 ${TypeInfo.color}`} />
            )}
          </button>
          <div className="flex-1 min-w-0">
            <p className={`text-sm ${item.done ? 'line-through text-gray-500' : 'text-gray-800'}`}>
              {item.content}
            </p>
            <div className="flex gap-2 mt-1 text-xs text-gray-500">
              {item.person && <span className="flex items-center gap-1"><Users className="w-3 h-3" />{item.person}</span>}
              {item.deadline && <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{item.deadline}</span>}
              {item.confidence && <span>{item.confidence}% confidence</span>}
            </div>
          </div>
          <div className="flex gap-1">
            <select 
              value={item.type}
              onChange={(e) => changeType(item.id, e.target.value)}
              className="text-xs bg-transparent border rounded px-1"
            >
              {Object.entries(ITEM_TYPES).map(([key, val]) => (
                <option key={key} value={key}>{val.label}</option>
              ))}
            </select>
            <button onClick={() => deleteItem(item.id)} className="text-gray-400 hover:text-red-500">
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Section header
  const SectionHeader = ({ title, count, section, icon: Icon, color }) => (
    <button 
      onClick={() => toggleSection(section)}
      className="flex items-center gap-2 w-full py-2 text-left"
    >
      {expandedSections[section] ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      <Icon className={`w-4 h-4 ${color}`} />
      <span className="font-medium">{title}</span>
      <span className="text-xs bg-gray-200 px-2 py-0.5 rounded-full">{count}</span>
    </button>
  );

  if (!isLoaded) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800 flex items-center justify-center">
        <div className="text-white text-center">
          <Brain className="w-12 h-12 mx-auto mb-4 animate-pulse" />
          <p>Loading Lighthaus...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800">
      {/* Header */}
      <header className="bg-slate-800/50 border-b border-slate-700 px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-br from-amber-400 to-orange-500 rounded-lg flex items-center justify-center">
              <Zap className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-white font-bold">Lighthaus</h1>
              <p className="text-slate-400 text-xs">Your Second Brain</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <button 
              onClick={generateDigest}
              disabled={isProcessing}
              className="flex items-center gap-1 text-amber-400 hover:text-amber-300 text-sm"
            >
              <Sun className="w-4 h-4" />
              Morning Digest
            </button>
            <div className="text-slate-400 text-xs">
              <span className="text-white font-medium">{items.length}</span> items · <span className="text-white font-medium">{people.length}</span> people
            </div>
          </div>
        </div>
      </header>

      {/* Digest Modal */}
      {showDigest && digestContent && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 max-h-[80vh] overflow-auto">
            <div className="flex items-center gap-2 mb-4">
              <Sun className="w-6 h-6 text-amber-500" />
              <h2 className="text-xl font-bold">Good Morning!</h2>
            </div>
            <div className="prose prose-sm whitespace-pre-wrap">{digestContent}</div>
            <button 
              onClick={() => setShowDigest(false)}
              className="mt-4 w-full bg-slate-900 text-white py-2 rounded-lg hover:bg-slate-800"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="max-w-4xl mx-auto px-4 py-2">
        <div className="flex gap-1 bg-slate-800 rounded-lg p-1">
          {[
            { id: 'capture', icon: Mic, label: 'Capture' },
            { id: 'items', icon: Database, label: 'Items' },
            { id: 'people', icon: Users, label: 'People' },
            { id: 'chat', icon: MessageSquare, label: 'Chat' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-md text-sm transition-colors ${
                activeTab === tab.id 
                  ? 'bg-slate-700 text-white' 
                  : 'text-slate-400 hover:text-slate-300'
              }`}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <main className="max-w-4xl mx-auto px-4 py-4">
        {/* Capture Tab */}
        {activeTab === 'capture' && (
          <div className="bg-slate-800 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-5 h-5 text-amber-400" />
              <h2 className="text-white font-medium">Paste Transcript or Notes</h2>
            </div>
            <p className="text-slate-400 text-sm mb-3">
              Paste text from recordings, meetings, voice memos, or just type your thoughts. 
              Jenny extracts tasks, promises, ideas, and memories automatically.
            </p>
            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="I need to call Peter about the Henderson contract. Sarah mentioned her birthday is next month - I should remember that. What if we tried a different approach to the team structure? I promised to send the proposal by Friday..."
              className="w-full h-48 bg-slate-700 text-white rounded-lg p-3 border border-slate-600 focus:border-amber-500 focus:outline-none resize-none"
            />
            <button
              onClick={() => processTranscript(inputText)}
              disabled={isProcessing || !inputText.trim()}
              className={`mt-3 w-full py-3 rounded-lg font-medium flex items-center justify-center gap-2 ${
                isProcessing || !inputText.trim()
                  ? 'bg-slate-600 text-slate-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:from-amber-400 hover:to-orange-400'
              }`}
            >
              {isProcessing ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Brain className="w-4 h-4" />
                  Extract Intelligence
                </>
              )}
            </button>

            {/* Recent extractions */}
            {transcripts.length > 0 && (
              <div className="mt-6">
                <h3 className="text-slate-400 text-sm mb-2">Recent Extractions</h3>
                {transcripts.slice(0, 3).map(t => (
                  <div key={t.id} className="bg-slate-700 rounded-lg p-3 mb-2">
                    <p className="text-white text-sm">{t.summary}</p>
                    <p className="text-slate-400 text-xs mt-1">
                      {new Date(t.createdAt).toLocaleDateString()} · {t.itemCount} items extracted
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Items Tab */}
        {activeTab === 'items' && (
          <div className="bg-slate-800 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-4">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search items..."
                  className="w-full bg-slate-700 text-white pl-9 pr-3 py-2 rounded-lg border border-slate-600 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {items.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <Database className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p>No items yet. Paste a transcript to get started!</p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Tasks */}
                {groupedItems.tasks.length > 0 && (
                  <div>
                    <SectionHeader 
                      title="Tasks" 
                      count={groupedItems.tasks.length} 
                      section="tasks"
                      icon={CheckSquare}
                      color="text-blue-500"
                    />
                    {expandedSections.tasks && groupedItems.tasks.map(item => (
                      <ItemCard key={item.id} item={item} />
                    ))}
                  </div>
                )}

                {/* Promises */}
                {groupedItems.promises.length > 0 && (
                  <div>
                    <SectionHeader 
                      title="Promises" 
                      count={groupedItems.promises.length} 
                      section="promises"
                      icon={Clock}
                      color="text-purple-500"
                    />
                    {expandedSections.promises && groupedItems.promises.map(item => (
                      <ItemCard key={item.id} item={item} />
                    ))}
                  </div>
                )}

                {/* Ideas */}
                {groupedItems.ideas.length > 0 && (
                  <div>
                    <SectionHeader 
                      title="Ideas" 
                      count={groupedItems.ideas.length} 
                      section="ideas"
                      icon={Lightbulb}
                      color="text-yellow-500"
                    />
                    {expandedSections.ideas && groupedItems.ideas.map(item => (
                      <ItemCard key={item.id} item={item} />
                    ))}
                  </div>
                )}

                {/* Memories & Notes collapsed */}
                {(groupedItems.memories.length > 0 || groupedItems.notes.length > 0) && (
                  <details className="text-slate-400">
                    <summary className="cursor-pointer py-2">
                      Memories & Notes ({groupedItems.memories.length + groupedItems.notes.length})
                    </summary>
                    <div className="mt-2">
                      {[...groupedItems.memories, ...groupedItems.notes].map(item => (
                        <ItemCard key={item.id} item={item} />
                      ))}
                    </div>
                  </details>
                )}

                {/* Done items */}
                {groupedItems.done.length > 0 && (
                  <details className="text-slate-400">
                    <summary className="cursor-pointer py-2">
                      Completed ({groupedItems.done.length})
                    </summary>
                    <div className="mt-2">
                      {groupedItems.done.map(item => (
                        <ItemCard key={item.id} item={item} />
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
        )}

        {/* People Tab */}
        {activeTab === 'people' && (
          <div className="bg-slate-800 rounded-xl p-4">
            {people.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <Users className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p>No people tracked yet. They'll appear as you process transcripts.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {people.map(person => (
                  <div key={person.id} className="bg-slate-700 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-500 rounded-full flex items-center justify-center text-white font-bold">
                        {person.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1">
                        <h3 className="text-white font-medium">{person.name}</h3>
                        {person.relationship && (
                          <p className="text-slate-400 text-sm">{person.relationship}</p>
                        )}
                        {person.context && (
                          <p className="text-slate-300 text-sm mt-1">{person.context}</p>
                        )}
                        <p className="text-slate-500 text-xs mt-2">
                          {items.filter(i => i.person?.toLowerCase() === person.name.toLowerCase()).length} related items
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Chat Tab */}
        {activeTab === 'chat' && (
          <div className="bg-slate-800 rounded-xl p-4 flex flex-col h-[500px]">
            <div className="flex-1 overflow-auto space-y-3 mb-4">
              {chatHistory.length === 0 ? (
                <div className="text-center py-12 text-slate-400">
                  <MessageSquare className="w-12 h-12 mx-auto mb-3 opacity-50" />
                  <p>Ask Jenny about your tasks, people, or ideas.</p>
                  <p className="text-sm mt-2">Try: "What promises do I have open?" or "What do I know about Sarah?"</p>
                </div>
              ) : (
                chatHistory.map((msg, i) => (
                  <div 
                    key={i} 
                    className={`p-3 rounded-lg ${
                      msg.role === 'user' 
                        ? 'bg-amber-500/20 text-amber-100 ml-8' 
                        : 'bg-slate-700 text-slate-200 mr-8'
                    }`}
                  >
                    <p className="whitespace-pre-wrap text-sm">{msg.content}</p>
                  </div>
                ))
              )}
              {isProcessing && (
                <div className="bg-slate-700 p-3 rounded-lg mr-8">
                  <div className="flex items-center gap-2 text-slate-400">
                    <div className="w-2 h-2 bg-amber-400 rounded-full animate-pulse" />
                    <span className="text-sm">Jenny is thinking...</span>
                  </div>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleChat()}
                placeholder="Ask Jenny anything..."
                className="flex-1 bg-slate-700 text-white px-4 py-2 rounded-lg border border-slate-600 focus:border-amber-500 focus:outline-none"
              />
              <button
                onClick={handleChat}
                disabled={isProcessing || !chatInput.trim()}
                className="bg-amber-500 text-white px-4 py-2 rounded-lg hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Send
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="max-w-4xl mx-auto px-4 py-4 text-center text-slate-500 text-xs">
        <p>Lighthaus Lite · Intelligence Core Prototype</p>
        <p className="mt-1">Native recording coming in full Electron app</p>
      </footer>
    </div>
  );
}
