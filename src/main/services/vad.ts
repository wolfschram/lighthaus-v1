// Voice Activity Detection Service
// Simple energy-based VAD that doesn't require external ML models
// This detects silence vs speech by analyzing audio amplitude

import * as fs from 'fs';
import * as path from 'path';

// Types for VAD results
export interface SpeechSegment {
  start: number;  // milliseconds
  end: number;    // milliseconds
}

export interface VADResult {
  hasSpeech: boolean;
  segments: SpeechSegment[];
  silenceAtEnd: boolean;  // True if audio ends with silence (good break point)
  silenceDurationMs: number;  // How long the trailing silence is
  averageEnergy: number;  // Average energy level (for debugging)
}

// VAD settings
const SILENCE_THRESHOLD = 0.02;  // RMS below this is considered silence
const FRAME_SIZE_MS = 30;  // Analyze in 30ms frames
const MIN_SPEECH_FRAMES = 3;  // Need at least 3 frames of speech to count
const MIN_SILENCE_FRAMES = 10;  // Need 10 frames (~300ms) of silence for a break

/**
 * Read WAV file and extract audio data
 */
function readWavFile(filePath: string): { audioData: Float32Array; sampleRate: number } | null {
  try {
    const buffer = fs.readFileSync(filePath);

    // Parse WAV header
    const riff = buffer.toString('ascii', 0, 4);
    if (riff !== 'RIFF') {
      console.error('[vad] Not a valid WAV file');
      return null;
    }

    const format = buffer.toString('ascii', 8, 12);
    if (format !== 'WAVE') {
      console.error('[vad] Not a valid WAV file');
      return null;
    }

    // Find fmt chunk
    let offset = 12;
    let sampleRate = 16000;
    let bitsPerSample = 16;
    let numChannels = 1;

    while (offset < buffer.length - 8) {
      const chunkId = buffer.toString('ascii', offset, offset + 4);
      const chunkSize = buffer.readUInt32LE(offset + 4);

      if (chunkId === 'fmt ') {
        numChannels = buffer.readUInt16LE(offset + 10);
        sampleRate = buffer.readUInt32LE(offset + 12);
        bitsPerSample = buffer.readUInt16LE(offset + 22);
      } else if (chunkId === 'data') {
        // Found data chunk
        const dataStart = offset + 8;
        const dataLength = chunkSize;

        // Convert to Float32Array
        const samples = dataLength / (bitsPerSample / 8);
        const audioData = new Float32Array(samples);

        for (let i = 0; i < samples; i++) {
          if (bitsPerSample === 16) {
            const sample = buffer.readInt16LE(dataStart + i * 2);
            audioData[i] = sample / 32768.0;  // Normalize to [-1, 1]
          } else if (bitsPerSample === 32) {
            const sample = buffer.readFloatLE(dataStart + i * 4);
            audioData[i] = sample;
          }
        }

        // If stereo, convert to mono by averaging channels
        if (numChannels === 2) {
          const monoData = new Float32Array(samples / 2);
          for (let i = 0; i < monoData.length; i++) {
            monoData[i] = (audioData[i * 2] + audioData[i * 2 + 1]) / 2;
          }
          return { audioData: monoData, sampleRate };
        }

        return { audioData, sampleRate };
      }

      offset += 8 + chunkSize;
    }

    console.error('[vad] Could not find data chunk in WAV file');
    return null;
  } catch (error: any) {
    console.error('[vad] Error reading WAV file:', error.message);
    return null;
  }
}

/**
 * Calculate RMS (Root Mean Square) energy of audio frame
 */
function calculateRMS(samples: Float32Array): number {
  if (samples.length === 0) return 0;

  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Analyze audio file for speech segments using energy-based VAD
 * This is a simple but effective approach that doesn't require ML models
 */
export async function analyzeAudioForSpeech(audioPath: string): Promise<VADResult> {
  const defaultResult: VADResult = {
    hasSpeech: false,
    segments: [],
    silenceAtEnd: true,
    silenceDurationMs: 0,
    averageEnergy: 0
  };

  try {
    // Read the WAV file
    const wavData = readWavFile(audioPath);
    if (!wavData) {
      return defaultResult;
    }

    const { audioData, sampleRate } = wavData;
    const durationMs = (audioData.length / sampleRate) * 1000;
    const frameSizeSamples = Math.floor(sampleRate * FRAME_SIZE_MS / 1000);

    // Analyze frames
    const frameEnergies: number[] = [];
    for (let i = 0; i < audioData.length; i += frameSizeSamples) {
      const frameEnd = Math.min(i + frameSizeSamples, audioData.length);
      const frame = audioData.slice(i, frameEnd);
      const rms = calculateRMS(frame);
      frameEnergies.push(rms);
    }

    // Calculate average energy
    const averageEnergy = frameEnergies.length > 0
      ? frameEnergies.reduce((a, b) => a + b, 0) / frameEnergies.length
      : 0;

    // Adaptive threshold: use average energy if it's higher than default
    const threshold = Math.max(SILENCE_THRESHOLD, averageEnergy * 0.3);

    // Detect speech/silence frames
    const isSpeechFrame = frameEnergies.map(e => e > threshold);

    // Find speech segments
    const segments: SpeechSegment[] = [];
    let inSpeech = false;
    let speechStart = 0;
    let consecutiveSpeech = 0;
    let consecutiveSilence = 0;

    for (let i = 0; i < isSpeechFrame.length; i++) {
      if (isSpeechFrame[i]) {
        consecutiveSpeech++;
        consecutiveSilence = 0;

        if (!inSpeech && consecutiveSpeech >= MIN_SPEECH_FRAMES) {
          inSpeech = true;
          speechStart = (i - MIN_SPEECH_FRAMES + 1) * FRAME_SIZE_MS;
        }
      } else {
        consecutiveSilence++;
        consecutiveSpeech = 0;

        if (inSpeech && consecutiveSilence >= MIN_SILENCE_FRAMES) {
          inSpeech = false;
          segments.push({
            start: speechStart,
            end: (i - MIN_SILENCE_FRAMES) * FRAME_SIZE_MS
          });
        }
      }
    }

    // Close any open segment
    if (inSpeech) {
      segments.push({
        start: speechStart,
        end: durationMs
      });
    }

    // Analyze results
    const hasSpeech = segments.length > 0 || averageEnergy > threshold;

    // Check trailing silence
    let trailingSilenceFrames = 0;
    for (let i = isSpeechFrame.length - 1; i >= 0; i--) {
      if (!isSpeechFrame[i]) {
        trailingSilenceFrames++;
      } else {
        break;
      }
    }

    const silenceDurationMs = trailingSilenceFrames * FRAME_SIZE_MS;
    // Consider it a natural break if there's at least 300ms of silence at end
    const silenceAtEnd = silenceDurationMs >= 300;

    console.log(`[vad] ${path.basename(audioPath)}: energy=${averageEnergy.toFixed(4)}, ` +
                `segments=${segments.length}, trailing silence=${silenceDurationMs.toFixed(0)}ms`);

    return {
      hasSpeech,
      segments,
      silenceAtEnd,
      silenceDurationMs,
      averageEnergy
    };
  } catch (error: any) {
    console.error('[vad] Analysis failed:', error.message);
    return defaultResult;
  }
}

/**
 * Check if audio chunk ends at a natural speech boundary
 * Returns true if it's safe to cut here (silence detected)
 */
export async function isNaturalBreakPoint(audioPath: string): Promise<boolean> {
  const result = await analyzeAudioForSpeech(audioPath);
  return result.silenceAtEnd;
}

/**
 * Get the duration of trailing silence in milliseconds
 */
export async function getTrailingSilence(audioPath: string): Promise<number> {
  const result = await analyzeAudioForSpeech(audioPath);
  return result.silenceDurationMs;
}

// No cleanup needed for energy-based VAD
export function disposeVAD(): void {
  // No-op for energy-based VAD
}
