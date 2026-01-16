#!/bin/bash
# Build script for Lighthaus native binaries

set -e

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BIN_DIR="$SCRIPT_DIR/../bin"

echo "Building Lighthaus native binaries..."

# Ensure bin directory exists
mkdir -p "$BIN_DIR"

# Build stereo capture binary
echo "Building lighthaus-capture-stereo..."
cd "$SCRIPT_DIR/LighthausCapture"

# Use swiftc directly for simpler compilation
# -parse-as-library: Required because we use @main attribute
swiftc -O -parse-as-library -o "$BIN_DIR/lighthaus-capture-stereo" main.swift \
    -framework AVFoundation \
    -framework ScreenCaptureKit \
    -framework CoreMedia \
    -framework Accelerate

echo "Build complete!"
echo "Binary: $BIN_DIR/lighthaus-capture-stereo"

# Make executable
chmod +x "$BIN_DIR/lighthaus-capture-stereo"

echo ""
echo "To test:"
echo "  $BIN_DIR/lighthaus-capture-stereo start --output /tmp/test.wav"
echo "  # ... speak and play some audio ..."
echo "  $BIN_DIR/lighthaus-capture-stereo stop"
