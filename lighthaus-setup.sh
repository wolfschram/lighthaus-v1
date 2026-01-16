#!/bin/bash

# ============================================
# LIGHTHAUS V1 - COMPLETE SETUP SCRIPT
# Run from: /Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1/
# ============================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo ""
echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║           LIGHTHAUS V1 - SETUP SCRIPT                      ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""

# Define paths
PROJECT_DIR="/Users/wolfgangschram/Documents/Lighthaus/lighthaus-v1"
JENNY_APP_DIR="/Users/wolfgangschram/Documents/Jenny/jenny-app"  # Adjust if different
DATA_DIR="$HOME/Lighthaus"

cd "$PROJECT_DIR"
echo -e "${GREEN}✓${NC} Working directory: $PROJECT_DIR"

# ============================================
# STEP 1: Unzip project if zip exists
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 1: Extract Project Files ━━━${NC}"

if [ -f "lighthaus-v1-project.zip" ]; then
    echo "Found lighthaus-v1-project.zip, extracting..."
    unzip -o lighthaus-v1-project.zip
    # Move contents up if nested
    if [ -d "lighthaus-v1" ]; then
        cp -R lighthaus-v1/* .
        rm -rf lighthaus-v1
    fi
    echo -e "${GREEN}✓${NC} Project files extracted"
else
    echo -e "${GREEN}✓${NC} Project files already extracted"
fi

# ============================================
# STEP 2: Create directory structure
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 2: Create Directory Structure ━━━${NC}"

mkdir -p bin
mkdir -p assets
mkdir -p "$DATA_DIR/recordings"
mkdir -p "$DATA_DIR/transcripts"

echo -e "${GREEN}✓${NC} Directories created"
echo "  - bin/"
echo "  - assets/"
echo "  - $DATA_DIR/"

# ============================================
# STEP 3: Copy Swift binary from Jenny
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 3: Copy Audio Capture Binary ━━━${NC}"

# Try multiple possible Jenny locations
JENNY_BINARY=""
POSSIBLE_PATHS=(
    "/Users/wolfgangschram/Documents/Jenny/jenny-app/bin/jenny-capture-v2"
    "/Users/wolfgangschram/jenny-app/bin/jenny-capture-v2"
    "$HOME/jenny-app/bin/jenny-capture-v2"
    "/Users/wolfgangschram/Documents/jenny-capture/bin/jenny-capture-v2"
)

for path in "${POSSIBLE_PATHS[@]}"; do
    if [ -f "$path" ]; then
        JENNY_BINARY="$path"
        break
    fi
done

if [ -n "$JENNY_BINARY" ]; then
    cp "$JENNY_BINARY" bin/lighthaus-capture
    chmod +x bin/lighthaus-capture
    echo -e "${GREEN}✓${NC} Copied from: $JENNY_BINARY"
elif [ -f "bin/lighthaus-capture" ]; then
    chmod +x bin/lighthaus-capture
    echo -e "${GREEN}✓${NC} Binary already exists"
else
    echo -e "${RED}⚠${NC} Could not find jenny-capture-v2"
    echo "  Please manually copy it:"
    echo "  cp /path/to/jenny-capture-v2 $PROJECT_DIR/bin/lighthaus-capture"
fi

# Also copy diarize.py if exists
for path in "${POSSIBLE_PATHS[@]%/*}"; do
    if [ -f "$path/diarize.py" ]; then
        cp "$path/diarize.py" bin/
        echo -e "${GREEN}✓${NC} Copied diarize.py"
        break
    fi
done

# ============================================
# STEP 4: Create .env file
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 4: Configure Environment ━━━${NC}"

# Try to get existing keys from Jenny config
JENNY_CONFIG="$HOME/Library/Application Support/jenny/jenny-config.json"
CLAUDE_KEY=""
OPENAI_KEY=""

if [ -f "$JENNY_CONFIG" ]; then
    echo "Found Jenny config, extracting API keys..."
    CLAUDE_KEY=$(grep -o '"claudeKey"[[:space:]]*:[[:space:]]*"[^"]*"' "$JENNY_CONFIG" 2>/dev/null | cut -d'"' -f4 || echo "")
    OPENAI_KEY=$(grep -o '"openaiKey"[[:space:]]*:[[:space:]]*"[^"]*"' "$JENNY_CONFIG" 2>/dev/null | cut -d'"' -f4 || echo "")
fi

# Create .env file
cat > .env << EOF
# ============================================
# LIGHTHAUS V1 - ENVIRONMENT VARIABLES
# ============================================

# Supabase (Cloud Database)
# Get these from: https://supabase.com → Your Project → Settings → API
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_KEY=

# Claude API (AI Extraction & Chat)
CLAUDE_API_KEY=${CLAUDE_KEY}

# OpenAI (Transcription & Embeddings)
OPENAI_API_KEY=${OPENAI_KEY}

# Hume AI (Emotional Analysis - Phase 3)
HUME_API_KEY=

# App Configuration
DATA_FOLDER=$DATA_DIR
NODE_ENV=development
EOF

if [ -n "$CLAUDE_KEY" ]; then
    echo -e "${GREEN}✓${NC} .env created with existing Claude key"
else
    echo -e "${YELLOW}!${NC} .env created - add your CLAUDE_API_KEY"
fi

if [ -n "$OPENAI_KEY" ]; then
    echo -e "${GREEN}✓${NC} OpenAI key migrated"
else
    echo -e "${YELLOW}!${NC} Add your OPENAI_API_KEY to .env"
fi

echo -e "${YELLOW}!${NC} Add Supabase keys after setup (see Step 7)"

# ============================================
# STEP 5: Install Node.js dependencies
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 5: Install Dependencies ━━━${NC}"

# Check if npm exists
if ! command -v npm &> /dev/null; then
    echo -e "${RED}✗${NC} npm not found. Install Node.js first:"
    echo "  brew install node"
    exit 1
fi

echo "Installing npm packages (this may take 2-3 minutes)..."
npm install 2>&1 | tail -5

echo -e "${GREEN}✓${NC} Dependencies installed"

# ============================================
# STEP 6: Create tray icons (simple placeholders)
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 6: Create Asset Placeholders ━━━${NC}"

# Create simple PNG icons using base64 (16x16 colored circles)
# These are tiny valid PNGs - replace with real icons later

# Red circle (recording on)
echo "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKklEQVR42mNgGAWjYBQMPcDIQKJmBgYGhv8kaiZaM9GaGRgY/o+CUTAQAABUKwLxD/HkYgAAAABJRU5ErkJggg==" | base64 -d > assets/icon-on.png 2>/dev/null || echo "" > assets/icon-on.png

# Gray circle (recording off)  
echo "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKklEQVR42mNgGAWjYBQMPcDIQKJmBgYGhv8kaiZaM9GaGRgY/o+CUTAQAABUKwLxD/HkYgAAAABJRU5ErkJggg==" | base64 -d > assets/icon-off.png 2>/dev/null || echo "" > assets/icon-off.png

echo -e "${GREEN}✓${NC} Placeholder icons created"
echo "  (Replace with real icons in assets/ later)"

# ============================================
# STEP 7: Print Supabase instructions
# ============================================
echo ""
echo -e "${YELLOW}━━━ Step 7: Supabase Setup (Manual - 10 min) ━━━${NC}"
echo ""
echo "1. Go to: https://supabase.com"
echo "2. Sign up with GitHub"
echo "3. Click 'New Project'"
echo "   - Name: lighthaus-prod"
echo "   - Password: (generate & save!)"
echo "   - Region: us-west-1"
echo "4. Wait ~2 min for project creation"
echo "5. Go to Settings → API and copy:"
echo "   - Project URL → SUPABASE_URL"
echo "   - anon public → SUPABASE_ANON_KEY"
echo "6. Go to Database → Extensions, enable:"
echo "   - pgvector"
echo "   - pg_trgm"
echo "7. Go to SQL Editor, paste contents of:"
echo "   $PROJECT_DIR/scripts/setup-supabase.sql"
echo "8. Click 'Run'"
echo ""
echo "Then edit .env and add the Supabase keys"

# ============================================
# STEP 8: Summary
# ============================================
echo ""
echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║                    SETUP COMPLETE                          ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${GREEN}✓${NC} Project location: $PROJECT_DIR"
echo -e "${GREEN}✓${NC} Data folder: $DATA_DIR"
echo ""
echo -e "${YELLOW}NEXT STEPS:${NC}"
echo ""
echo "1. Complete Supabase setup (Step 7 above)"
echo ""
echo "2. Edit .env with Supabase keys:"
echo "   nano $PROJECT_DIR/.env"
echo ""
echo "3. Run the app:"
echo "   cd $PROJECT_DIR"
echo "   npm run dev"
echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
