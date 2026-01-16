// ============================================
// LIGHTHAUS STEREO CAPTURE
// Captures microphone (LEFT) + system audio (RIGHT)
// Uses ScreenCaptureKit for system audio (macOS 12.3+)
// ============================================

import Foundation
import AVFoundation
import ScreenCaptureKit
import Accelerate

// MARK: - Constants
let signalFile = "/tmp/lighthaus-capture.signal"
let pidFile = "/tmp/lighthaus-capture.pid"
let targetSampleRate: Double = 44100

// MARK: - WAV File Writer
class StereoWAVWriter {
    private var fileHandle: FileHandle?
    private var dataSize: UInt32 = 0
    private let sampleRate: UInt32
    private let url: URL

    init(url: URL, sampleRate: UInt32 = 44100) throws {
        self.url = url
        self.sampleRate = sampleRate

        // Create file
        FileManager.default.createFile(atPath: url.path, contents: nil)
        fileHandle = try FileHandle(forWritingTo: url)

        // Write WAV header (44 bytes)
        writeHeader()
    }

    private func writeHeader() {
        var header = Data(count: 44)

        // RIFF chunk
        header[0...3] = Data("RIFF".utf8)
        // File size - 8 (placeholder, updated on close)
        header[4...7] = Data([0, 0, 0, 0])
        header[8...11] = Data("WAVE".utf8)

        // fmt subchunk
        header[12...15] = Data("fmt ".utf8)
        header[16...19] = Data([16, 0, 0, 0])  // Subchunk size = 16
        header[20...21] = Data([1, 0])  // PCM format
        header[22...23] = Data([2, 0])  // 2 channels (stereo)

        // Sample rate (little-endian)
        header[24] = UInt8(sampleRate & 0xFF)
        header[25] = UInt8((sampleRate >> 8) & 0xFF)
        header[26] = UInt8((sampleRate >> 16) & 0xFF)
        header[27] = UInt8((sampleRate >> 24) & 0xFF)

        // Byte rate = SampleRate * NumChannels * BitsPerSample/8
        let byteRate = sampleRate * 2 * 2  // 44100 * 2 * 2 = 176400
        header[28] = UInt8(byteRate & 0xFF)
        header[29] = UInt8((byteRate >> 8) & 0xFF)
        header[30] = UInt8((byteRate >> 16) & 0xFF)
        header[31] = UInt8((byteRate >> 24) & 0xFF)

        header[32...33] = Data([4, 0])  // Block align = NumChannels * BitsPerSample/8
        header[34...35] = Data([16, 0])  // Bits per sample = 16

        // data subchunk
        header[36...39] = Data("data".utf8)
        // Data size (placeholder, updated on close)
        header[40...43] = Data([0, 0, 0, 0])

        fileHandle?.write(header)
    }

    func writeStereoSamples(left: [Float], right: [Float]) {
        let count = min(left.count, right.count)
        if count == 0 { return }

        var interleavedData = Data(capacity: count * 4)  // 2 channels * 2 bytes

        for i in 0..<count {
            // Left channel (microphone)
            let leftSample = Int16(max(-32768, min(32767, left[i] * 32767)))
            interleavedData.append(UInt8(leftSample & 0xFF))
            interleavedData.append(UInt8((leftSample >> 8) & 0xFF))

            // Right channel (system audio)
            let rightSample = Int16(max(-32768, min(32767, right[i] * 32767)))
            interleavedData.append(UInt8(rightSample & 0xFF))
            interleavedData.append(UInt8((rightSample >> 8) & 0xFF))
        }

        fileHandle?.write(interleavedData)
        dataSize += UInt32(interleavedData.count)
    }

    func close() {
        // Update file size in header
        let fileSize = dataSize + 36

        fileHandle?.seek(toFileOffset: 4)
        var fileSizeData = Data(count: 4)
        fileSizeData[0] = UInt8(fileSize & 0xFF)
        fileSizeData[1] = UInt8((fileSize >> 8) & 0xFF)
        fileSizeData[2] = UInt8((fileSize >> 16) & 0xFF)
        fileSizeData[3] = UInt8((fileSize >> 24) & 0xFF)
        fileHandle?.write(fileSizeData)

        // Update data size in header
        fileHandle?.seek(toFileOffset: 40)
        var dataSizeData = Data(count: 4)
        dataSizeData[0] = UInt8(dataSize & 0xFF)
        dataSizeData[1] = UInt8((dataSize >> 8) & 0xFF)
        dataSizeData[2] = UInt8((dataSize >> 16) & 0xFF)
        dataSizeData[3] = UInt8((dataSize >> 24) & 0xFF)
        fileHandle?.write(dataSizeData)

        fileHandle?.closeFile()
        fileHandle = nil

        print("[lighthaus-capture] WAV file closed, data size: \(dataSize) bytes")
    }
}

// MARK: - Resampling Helper
func resampleAudio(_ samples: [Float], from sourceSampleRate: Double, to targetSampleRate: Double) -> [Float] {
    if sourceSampleRate == targetSampleRate {
        return samples
    }

    let ratio = targetSampleRate / sourceSampleRate
    let outputCount = Int(Double(samples.count) * ratio)
    var output = [Float](repeating: 0, count: outputCount)

    // Simple linear interpolation resampling
    for i in 0..<outputCount {
        let srcIndex = Double(i) / ratio
        let srcIndexInt = Int(srcIndex)
        let frac = Float(srcIndex - Double(srcIndexInt))

        if srcIndexInt + 1 < samples.count {
            output[i] = samples[srcIndexInt] * (1 - frac) + samples[srcIndexInt + 1] * frac
        } else if srcIndexInt < samples.count {
            output[i] = samples[srcIndexInt]
        }
    }

    return output
}

// MARK: - System Audio Capture (ScreenCaptureKit)
class SystemAudioHandler: NSObject, SCStreamDelegate, SCStreamOutput {
    var onSamples: (([Float]) -> Void)?

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio else { return }
        guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else { return }

        var length = 0
        var dataPointer: UnsafeMutablePointer<Int8>?

        let status = CMBlockBufferGetDataPointer(blockBuffer, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &dataPointer)

        guard status == kCMBlockBufferNoErr, let data = dataPointer else { return }

        // Get audio format
        guard let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer) else { return }
        let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc)?.pointee

        guard let format = asbd else { return }

        // Convert to Float samples
        let sampleCount = length / MemoryLayout<Float>.size
        let floatData = data.withMemoryRebound(to: Float.self, capacity: sampleCount) { ptr in
            Array(UnsafeBufferPointer(start: ptr, count: sampleCount))
        }

        // Handle multi-channel - mix down to mono for system audio
        let channelCount = Int(format.mChannelsPerFrame)
        var monoSamples: [Float] = []

        if channelCount > 1 {
            // Mix channels to mono
            let frameCount = sampleCount / channelCount
            monoSamples.reserveCapacity(frameCount)
            for i in 0..<frameCount {
                var sum: Float = 0
                for ch in 0..<channelCount {
                    sum += floatData[i * channelCount + ch]
                }
                monoSamples.append(sum / Float(channelCount))
            }
        } else {
            monoSamples = floatData
        }

        // Resample if needed (system audio might be 48kHz)
        if format.mSampleRate != targetSampleRate {
            monoSamples = resampleAudio(monoSamples, from: format.mSampleRate, to: targetSampleRate)
        }

        onSamples?(monoSamples)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        print("[lighthaus-capture] System audio stream stopped: \(error.localizedDescription)")
    }
}

// MARK: - Stereo Recorder
class StereoRecorder {
    private var micEngine: AVAudioEngine?
    private var systemStream: SCStream?
    private var systemAudioHandler: SystemAudioHandler?
    private var wavWriter: StereoWAVWriter?

    private var micBuffer: [Float] = []
    private var systemBuffer: [Float] = []
    private let bufferLock = NSLock()

    private var mixingTimer: Timer?
    private var isRecording = false

    func start(outputURL: URL) async throws {
        // Initialize WAV writer
        wavWriter = try StereoWAVWriter(url: outputURL)

        // Clear buffers
        bufferLock.lock()
        micBuffer.removeAll()
        systemBuffer.removeAll()
        bufferLock.unlock()

        // Initialize system audio handler
        systemAudioHandler = SystemAudioHandler()
        systemAudioHandler?.onSamples = { [weak self] samples in
            self?.bufferLock.lock()
            self?.systemBuffer.append(contentsOf: samples)
            self?.bufferLock.unlock()
        }

        // Start microphone capture
        try startMicrophoneCapture()

        // Start system audio capture
        try await startSystemAudioCapture()

        // Start mixing timer on main thread
        DispatchQueue.main.async { [weak self] in
            self?.startMixingTimer()
        }

        isRecording = true
        print("[lighthaus-capture] Stereo recording started: \(outputURL.path)")
        print("[lighthaus-capture] LEFT channel = Microphone")
        print("[lighthaus-capture] RIGHT channel = System Audio")
    }

    func stop() async {
        stopMixingTimer()
        stopMicrophoneCapture()
        await stopSystemAudioCapture()
        wavWriter?.close()
        wavWriter = nil
        isRecording = false
        print("[lighthaus-capture] Stereo recording stopped")
    }

    private func startMicrophoneCapture() throws {
        micEngine = AVAudioEngine()
        guard let engine = micEngine else {
            throw NSError(domain: "LighthausCapture", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create audio engine"])
        }

        let inputNode = engine.inputNode
        let inputFormat = inputNode.outputFormat(forBus: 0)

        print("[lighthaus-capture] Mic format: \(inputFormat.sampleRate)Hz, \(inputFormat.channelCount) channels")

        // Install tap on input node
        inputNode.installTap(onBus: 0, bufferSize: 4096, format: inputFormat) { [weak self] buffer, time in
            guard let self = self else { return }
            guard let channelData = buffer.floatChannelData else { return }

            let frameCount = Int(buffer.frameLength)
            var monoSamples: [Float] = []

            // Mix to mono if stereo mic
            if inputFormat.channelCount > 1 {
                monoSamples.reserveCapacity(frameCount)
                for i in 0..<frameCount {
                    var sum: Float = 0
                    for ch in 0..<Int(inputFormat.channelCount) {
                        sum += channelData[ch][i]
                    }
                    monoSamples.append(sum / Float(inputFormat.channelCount))
                }
            } else {
                monoSamples = Array(UnsafeBufferPointer(start: channelData[0], count: frameCount))
            }

            // Resample if needed
            if inputFormat.sampleRate != targetSampleRate {
                monoSamples = resampleAudio(monoSamples, from: inputFormat.sampleRate, to: targetSampleRate)
            }

            self.bufferLock.lock()
            self.micBuffer.append(contentsOf: monoSamples)
            self.bufferLock.unlock()
        }

        try engine.start()
        print("[lighthaus-capture] Microphone capture started")
    }

    private func stopMicrophoneCapture() {
        micEngine?.inputNode.removeTap(onBus: 0)
        micEngine?.stop()
        micEngine = nil
    }

    private func startSystemAudioCapture() async throws {
        // Get shareable content
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)

        // We need to capture from some display to get system audio
        guard let display = content.displays.first else {
            throw NSError(domain: "LighthausCapture", code: 2, userInfo: [NSLocalizedDescriptionKey: "No display found"])
        }

        // Configure stream for audio only
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true  // Don't capture our own audio
        config.sampleRate = Int(targetSampleRate)
        config.channelCount = 2

        // Minimize video capture since we only want audio
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)  // 1 fps minimum

        // Create content filter for display
        let filter = SCContentFilter(display: display, excludingWindows: [])

        // Create stream
        systemStream = SCStream(filter: filter, configuration: config, delegate: systemAudioHandler)

        // Add audio output
        try systemStream?.addStreamOutput(systemAudioHandler!, type: .audio, sampleHandlerQueue: DispatchQueue(label: "system-audio"))

        // Start capture
        try await systemStream?.startCapture()
        print("[lighthaus-capture] System audio capture started")
    }

    private func stopSystemAudioCapture() async {
        do {
            try await systemStream?.stopCapture()
        } catch {
            print("[lighthaus-capture] Error stopping system audio: \(error)")
        }
        systemStream = nil
    }

    private func startMixingTimer() {
        mixingTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            self?.mixAndWriteBuffers()
        }
    }

    private func stopMixingTimer() {
        mixingTimer?.invalidate()
        mixingTimer = nil
        // Final flush
        mixAndWriteBuffers()
    }

    private func mixAndWriteBuffers() {
        bufferLock.lock()

        // Get the minimum available samples from both buffers
        let availableSamples = min(micBuffer.count, systemBuffer.count)

        if availableSamples > 0 {
            let leftSamples = Array(micBuffer.prefix(availableSamples))
            let rightSamples = Array(systemBuffer.prefix(availableSamples))

            // Remove used samples
            micBuffer.removeFirst(availableSamples)
            systemBuffer.removeFirst(availableSamples)

            bufferLock.unlock()

            // Write to WAV file
            wavWriter?.writeStereoSamples(left: leftSamples, right: rightSamples)
        } else {
            // If one buffer has data but not the other, write with silence
            if micBuffer.count > 1000 {  // Only mic has data
                let leftSamples = Array(micBuffer.prefix(micBuffer.count))
                let rightSamples = [Float](repeating: 0, count: leftSamples.count)
                micBuffer.removeAll()
                bufferLock.unlock()
                wavWriter?.writeStereoSamples(left: leftSamples, right: rightSamples)
            } else if systemBuffer.count > 1000 {  // Only system has data
                let rightSamples = Array(systemBuffer.prefix(systemBuffer.count))
                let leftSamples = [Float](repeating: 0, count: rightSamples.count)
                systemBuffer.removeAll()
                bufferLock.unlock()
                wavWriter?.writeStereoSamples(left: leftSamples, right: rightSamples)
            } else {
                bufferLock.unlock()
            }
        }
    }
}

// MARK: - Signal Handling
func writePID() {
    let pid = ProcessInfo.processInfo.processIdentifier
    try? String(pid).write(toFile: pidFile, atomically: true, encoding: .utf8)
}

func removePID() {
    try? FileManager.default.removeItem(atPath: pidFile)
}

func checkForStopSignal() -> Bool {
    return FileManager.default.fileExists(atPath: signalFile)
}

func removeStopSignal() {
    try? FileManager.default.removeItem(atPath: signalFile)
}

func sendStopSignal() {
    FileManager.default.createFile(atPath: signalFile, contents: nil)
}

// MARK: - Usage
func printUsage() {
    print("""
    lighthaus-capture-stereo - Stereo Audio Capture for Lighthaus

    Captures microphone on LEFT channel, system audio on RIGHT channel.
    Output is a stereo WAV file suitable for speaker diarization.

    Usage:
      lighthaus-capture-stereo start --output <path.wav>   Start stereo recording
      lighthaus-capture-stereo stop                         Stop recording
      lighthaus-capture-stereo status                       Check if recording

    Requires macOS 12.3+ for system audio capture via ScreenCaptureKit.
    """)
}

// MARK: - Main Entry Point
@main
struct LighthausCapture {
    static func main() async {
        let args = CommandLine.arguments

        guard args.count >= 2 else {
            printUsage()
            Foundation.exit(1)
        }

        let command = args[1]

        switch command {
        case "start":
            guard args.count >= 4, args[2] == "--output" else {
                print("Error: --output <path.wav> required")
                Foundation.exit(1)
            }

            let outputPath = args[3]

            // Ensure .wav extension
            var finalPath = outputPath
            if !finalPath.lowercased().hasSuffix(".wav") {
                finalPath = (outputPath as NSString).deletingPathExtension + ".wav"
            }

            let outputURL = URL(fileURLWithPath: finalPath)

            // Create directory if needed
            let dir = outputURL.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

            // Remove any existing stop signal
            removeStopSignal()

            // Write PID
            writePID()

            // Request permissions
            print("[lighthaus-capture] Requesting microphone permission...")
            let micGranted = await AVCaptureDevice.requestAccess(for: .audio)

            guard micGranted else {
                print("[lighthaus-capture] Microphone permission denied")
                Foundation.exit(1)
            }

            print("[lighthaus-capture] Requesting screen recording permission (for system audio)...")

            let recorder = StereoRecorder()

            do {
                try await recorder.start(outputURL: outputURL)
            } catch {
                print("[lighthaus-capture] Error starting recording: \(error)")
                Foundation.exit(1)
            }

            // Use a simple polling loop instead of RunLoop
            while true {
                try? await Task.sleep(nanoseconds: 500_000_000)  // 0.5 seconds

                if checkForStopSignal() {
                    await recorder.stop()
                    removeStopSignal()
                    removePID()
                    break
                }
            }

        case "stop":
            sendStopSignal()
            print("[lighthaus-capture] Stop signal sent")

        case "status":
            if FileManager.default.fileExists(atPath: pidFile) {
                print("Recording in progress")
            } else {
                print("Not recording")
            }

        default:
            printUsage()
            Foundation.exit(1)
        }
    }
}
