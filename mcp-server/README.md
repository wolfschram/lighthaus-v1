# Lighthaus MCP Server

MCP (Model Context Protocol) server that connects Claude Desktop and Claude.ai to your Lighthaus brain.

## Features

### Brain Tools
- `lighthaus_search_brain` - Search across all items (tasks, promises, ideas, memories, notes, transcripts)
- `lighthaus_list_tasks` - List active tasks with priority filtering
- `lighthaus_list_promises` - List commitments made to/from others
- `lighthaus_get_memories_about` - Get memories about a specific person or topic
- `lighthaus_get_brain_stats` - Get brain statistics

### People Tools
- `lighthaus_list_people` - List all people mentioned in your brain
- `lighthaus_get_person_context` - Get full context about a person

### Calendar Tools (Google Calendar)
- `lighthaus_calendar_today` - Get today's events
- `lighthaus_calendar_upcoming` - Get upcoming events

### Email Tools (Gmail)
- `lighthaus_email_recent` - Get recent emails with optional search

### Recording Tools
- `lighthaus_list_recordings` - List voice recordings
- `lighthaus_get_transcript` - Get full transcript of a recording

### Digest
- `lighthaus_get_latest_digest` - Get the most recent morning digest

## Installation

```bash
cd mcp-server
npm install
npm run build
```

## Claude Desktop Configuration

Edit your Claude Desktop config file:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add the Lighthaus server:

```json
{
  "mcpServers": {
    "lighthaus": {
      "command": "node",
      "args": ["/path/to/lighthaus-v1/mcp-server/dist/index.js"]
    }
  }
}
```

## Requirements

- Lighthaus app must be running (or have run at least once) to create the database
- Google OAuth must be connected in Lighthaus for calendar/email features
- Node.js 18+

## Usage Examples

Once connected, you can ask Claude:
- "What tasks do I have pending?"
- "What did I promise Marcus?"
- "What's on my calendar today?"
- "Search my brain for anything about the Denver project"
- "What do I know about Johannes?"
- "Show me my latest digest"
