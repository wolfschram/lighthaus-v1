// ============================================
// STEREO DIARIZATION SERVICE
// Speaker identification from stereo WAV files
// LEFT channel = Microphone (user + speaker bleed)
// RIGHT channel = System audio (other person)
// ============================================

import * as fs from 'fs';

interface DiarizationResult {
  success: boolean;
  segments: DiarizedSegment[];
  speakers: string[];
  calibration?: {
    bleedRatio: number;
    confidence: 'high' | 'medium' | 'low' | 'fallback';
  };
  error?: string;
}

interface DiarizedSegment {
  start: number;
  end: number;
  speaker: 'Wolf' | 'Other' | 'Both' | 'Unknown';
  text: string;
}

interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

interface WAVHeader {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
}

/**
 * Parse WAV file header
 */
function parseWAVHeader(buffer: Buffer): WAVHeader | null {
  // Check RIFF header
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') {
    console.error('[stereo-diarization] Not a RIFF file');
    return null;
  }
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') {
    console.error('[stereo-diarization] Not a WAVE file');
    return null;
  }

  // Find fmt chunk
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataOffset = 0;
  let dataSize = 0;

  while (offset < buffer.length - 8) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);

    if (chunkId === 'fmt ') {
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
      bitsPerSample = buffer.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }

    offset += 8 + chunkSize;
  }

  if (sampleRate === 0 || dataOffset === 0) {
    console.error('[stereo-diarization] Could not parse WAV header');
    return null;
  }

  return { sampleRate, channels, bitsPerSample, dataOffset, dataSize };
}

/**
 * Read stereo WAV file and separate channels
 */
function readStereoWAV(filePath: string): { left: Float32Array; right: Float32Array; sampleRate: number } | null {
  const buffer = fs.readFileSync(filePath);
  const header = parseWAVHeader(buffer);

  if (!header) {
    return null;
  }

  if (header.channels !== 2) {
    console.error(`[stereo-diarization] Expected 2 channels, got ${header.channels}`);
    return null;
  }

  if (header.bitsPerSample !== 16) {
    console.error(`[stereo-diarization] Expected 16-bit audio, got ${header.bitsPerSample}`);
    return null;
  }

  const numSamples = header.dataSize / 4;  // 2 channels * 2 bytes per sample
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  for (let i = 0; i < numSamples; i++) {
    const offset = header.dataOffset + i * 4;
    // Convert 16-bit signed integers to float [-1, 1]
    left[i] = buffer.readInt16LE(offset) / 32768;
    right[i] = buffer.readInt16LE(offset + 2) / 32768;
  }

  console.log(`[stereo-diarization] Read ${numSamples} samples at ${header.sampleRate}Hz`);
  return { left, right, sampleRate: header.sampleRate };
}

/**
 * Calculate RMS (root mean square) energy of a signal segment
 */
function calculateRMS(samples: Float32Array, start: number, end: number): number {
  let sum = 0;
  const count = end - start;
  if (count <= 0) return 0;

  for (let i = start; i < end && i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / count);
}

/**
 * Auto-calibrate bleed ratio by analyzing segments where only system audio plays
 * (Other person speaking, user silent)
 */
function calculateBleedRatio(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): { ratio: number; confidence: 'high' | 'medium' | 'low' | 'fallback' } {
  const windowSize = Math.floor(sampleRate * 0.5);  // 500ms windows
  const numWindows = Math.floor(left.length / windowSize);
  const ratios: number[] = [];

  for (let i = 0; i < numWindows; i++) {
    const start = i * windowSize;
    const end = start + windowSize;

    const leftRMS = calculateRMS(left, start, end);
    const rightRMS = calculateRMS(right, start, end);

    // Skip if right channel is too quiet (no system audio)
    if (rightRMS < 0.003) continue;  // ~-50dB threshold

    const ratio = leftRMS / rightRMS;

    // Look for segments where ratio suggests bleed-only (no user speaking)
    // Typical bleed ratio is 1.5 - 5.0x
    if (ratio > 1.5 && ratio < 5.0) {
      ratios.push(ratio);
    }
  }

  if (ratios.length >= 10) {
    // Sort and take median
    ratios.sort((a, b) => a - b);
    const medianRatio = ratios[Math.floor(ratios.length / 2)];
    console.log(`[stereo-diarization] Calibrated bleed ratio: ${medianRatio.toFixed(2)} (high confidence, ${ratios.length} samples)`);
    return { ratio: medianRatio, confidence: 'high' };
  } else if (ratios.length >= 3) {
    ratios.sort((a, b) => a - b);
    const medianRatio = ratios[Math.floor(ratios.length / 2)];
    console.log(`[stereo-diarization] Calibrated bleed ratio: ${medianRatio.toFixed(2)} (medium confidence, ${ratios.length} samples)`);
    return { ratio: medianRatio, confidence: 'medium' };
  } else if (ratios.length > 0) {
    ratios.sort((a, b) => a - b);
    const medianRatio = ratios[Math.floor(ratios.length / 2)];
    console.log(`[stereo-diarization] Calibrated bleed ratio: ${medianRatio.toFixed(2)} (low confidence, ${ratios.length} samples)`);
    return { ratio: medianRatio, confidence: 'low' };
  } else {
    // Fallback to default
    console.log('[stereo-diarization] Using fallback bleed ratio: 2.7');
    return { ratio: 2.7, confidence: 'fallback' };
  }
}

/**
 * Identify speaker for each transcript segment based on stereo channel analysis
 */
export function diarizeStereoWAV(
  audioPath: string,
  transcriptSegments: TranscriptSegment[]
): DiarizationResult {
  console.log(`[stereo-diarization] Processing: ${audioPath}`);

  // Read stereo WAV
  const audio = readStereoWAV(audioPath);
  if (!audio) {
    return {
      success: false,
      segments: [],
      speakers: [],
      error: 'Failed to read stereo WAV file'
    };
  }

  const { left, right, sampleRate } = audio;

  // Calculate bleed ratio
  const { ratio: bleedRatio, confidence } = calculateBleedRatio(left, right, sampleRate);

  // Calculate overall noise floor
  const overallRightRMS = calculateRMS(right, 0, right.length);
  const minSignalThreshold = Math.max(0.003, overallRightRMS * 0.05);

  console.log(`[stereo-diarization] Signal threshold: ${minSignalThreshold.toFixed(4)}`);

  const segments: DiarizedSegment[] = [];

  for (const seg of transcriptSegments) {
    const startSample = Math.floor(seg.start * sampleRate);
    const endSample = Math.floor(seg.end * sampleRate);

    if (startSample >= endSample || !seg.text.trim()) {
      continue;
    }

    const leftRMS = calculateRMS(left, startSample, endSample);
    const rightRMS = calculateRMS(right, startSample, endSample);

    let speaker: 'Wolf' | 'Other' | 'Both' | 'Unknown';

    if (rightRMS < minSignalThreshold) {
      // No system audio - check if there's mic audio
      if (leftRMS > minSignalThreshold) {
        speaker = 'Wolf';  // Only user speaking
      } else {
        speaker = 'Unknown';  // No audio in either channel
      }
    } else {
      // System audio present - calculate expected bleed
      const expectedBleed = rightRMS * bleedRatio;

      if (leftRMS > expectedBleed * 1.4) {
        // Left channel significantly louder than expected bleed
        speaker = 'Both';  // Both speaking or user speaking over other
      } else {
        // Left channel matches expected bleed level
        speaker = 'Other';  // Only other person speaking
      }
    }

    segments.push({
      start: seg.start,
      end: seg.end,
      speaker,
      text: seg.text.trim()
    });
  }

  const speakers = [...new Set(segments.map(s => s.speaker))];
  console.log(`[stereo-diarization] Identified speakers: ${speakers.join(', ')}`);

  return {
    success: true,
    segments,
    speakers,
    calibration: {
      bleedRatio: Math.round(bleedRatio * 100) / 100,
      confidence
    }
  };
}

/**
 * Check if a file is a stereo WAV
 */
export function isStereoWAV(filePath: string): boolean {
  try {
    const buffer = Buffer.alloc(44);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 44, 0);
    fs.closeSync(fd);

    const header = parseWAVHeader(buffer);
    return header !== null && header.channels === 2;
  } catch {
    return false;
  }
}

/**
 * Format diarized transcript with speaker labels
 */
export function formatDiarizedTranscript(segments: DiarizedSegment[]): string {
  if (segments.length === 0) return '';

  const lines: string[] = [];
  let currentSpeaker: string | null = null;
  let currentText: string[] = [];

  for (const seg of segments) {
    if (seg.speaker !== currentSpeaker) {
      // Output previous speaker's text
      if (currentSpeaker && currentText.length > 0) {
        lines.push(`${currentSpeaker}: ${currentText.join(' ')}`);
      }
      currentSpeaker = seg.speaker;
      currentText = seg.text ? [seg.text] : [];
    } else {
      if (seg.text) {
        currentText.push(seg.text);
      }
    }
  }

  // Output last speaker's text
  if (currentSpeaker && currentText.length > 0) {
    lines.push(`${currentSpeaker}: ${currentText.join(' ')}`);
  }

  return lines.join('\n\n');
}

export type { DiarizationResult, DiarizedSegment, TranscriptSegment };
