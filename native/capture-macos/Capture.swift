import Foundation
import AppKit
import ScreenCaptureKit
@preconcurrency import AVFoundation
import CoreMedia
import CoreImage
import Vision

let outputLock = NSLock()
func emit(_ value: [String: Any]) { outputLock.lock(); defer { outputLock.unlock() }; if let data = try? JSONSerialization.data(withJSONObject: value), let s = String(data: data, encoding: .utf8) { print(s); fflush(stdout) } }
func screenDenied(_ error: Error) -> Bool {
    let e = error as NSError
    // A stale discovery PID can also surface as userDeclined during stream startup.
    // Send users to Settings only when macOS confirms access is actually off.
    return e.domain == SCStreamErrorDomain && e.code == SCStreamError.Code.userDeclined.rawValue
        && !CGPreflightScreenCaptureAccess()
}
func screenMessage(_ error: Error) -> String {
    let e = error as NSError
    if e.domain == SCStreamErrorDomain && e.code == SCStreamError.Code.userDeclined.rawValue {
        return screenDenied(error) ? "Allow screen recording in System Settings." : "The screen connection was interrupted. Retry to reconnect."
    }
    return error.localizedDescription
}
struct CaptureError: LocalizedError { let message: String; var errorDescription: String? { message } }

// Device services occasionally fail to invoke their stop completion handler.
// A bounded cleanup must not prevent already recorded media being finalized.
final class CompletionGate: @unchecked Sendable {
    private let lock = NSLock()
    private var completed = false
    func once(_ action: () -> Void) {
        lock.lock(); let run = !completed; completed = true; lock.unlock()
        if run { action() }
    }
}
func cleanupWithinTwoSeconds(_ operation: (@escaping () -> Void) -> Void) async -> Bool {
    await withCheckedContinuation { continuation in
        let gate = CompletionGate()
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) {
            gate.once { continuation.resume(returning: false) }
        }
        operation { gate.once { continuation.resume(returning: true) } }
    }
}

@available(macOS 12.3, *)
func desktopSources(within seconds: Double) async throws -> SCShareableContent {
    try await withCheckedThrowingContinuation { continuation in
        let gate = CompletionGate()
        DispatchQueue.global().asyncAfter(deadline: .now() + seconds) {
            gate.once { continuation.resume(throwing: CaptureError(message: "macOS did not return the screen sources. Try again or choose a camera.")) }
        }
        // Native regression fixture for a screen service that never invokes its callback.
        if ProcessInfo.processInfo.environment["NAMI_CAPTURE_TEST_HANG_DISCOVERY"] == "1" { return }
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
            gate.once {
                if let content { continuation.resume(returning: content) }
                else { continuation.resume(throwing: error ?? CaptureError(message: "Screen sources are unavailable.")) }
            }
        }
    }
}

enum StreamStart { case started, failed(Error), timedOut }
/// ScreenCaptureKit can leave startCapture unanswered (seen for system audio when the
/// launching app's capture permission is pending). Never wait for it unbounded.
/// NAMI_CAPTURE_TEST_HANG_SYSTEM_AUDIO=1 simulates that hang for the system-audio stream.
func startWithin(_ seconds: Double, _ stream: SCStream, simulateHang: Bool = false) async -> StreamStart {
    await withCheckedContinuation { continuation in
        let gate = CompletionGate()
        DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { gate.once { continuation.resume(returning: .timedOut) } }
        if simulateHang { return }
        stream.startCapture { error in gate.once { continuation.resume(returning: error.map { .failed($0) } ?? .started) } }
    }
}

final class Sink {
    let writer: AVAssetWriter
    let input: AVAssetWriterInput
    var first: CMTime?
    var frames = 0
    var dropped = 0
    var appendFailures = 0
    var lastPTS: Double?
    var maxGap = 0.0
    var maxDeliveryDelay = 0.0
    var lastVideo: CMSampleBuffer?
    var audioSamples: Int64 = 0
    var audioRate = 0.0
    var insertedSilenceSamples: Int64 = 0
    var trimmedOverlapSamples: Int64 = 0
    var pixelWidth = 0, pixelHeight = 0
    let frameRate: Int32
    let width: Int, height: Int
    init(url: URL, video: Bool, width: Int = 0, height: Int = 0, fps: Int = 30) throws {
        frameRate = Int32(fps); self.width = width; self.height = height
        writer = try AVAssetWriter(outputURL: url, fileType: video ? .mov : .m4a)
        let settings: [String: Any] = video ? [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height, AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: max(4_000_000, width * height * 5 * fps / 30), AVVideoAllowFrameReorderingKey: false, AVVideoExpectedSourceFrameRateKey: fps]] : [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192000]
        input = AVAssetWriterInput(mediaType: video ? .video : .audio, outputSettings: settings)
        input.expectsMediaDataInRealTime = true
        guard writer.canAdd(input) else { throw CaptureError(message: "Cannot configure media writer") }
        writer.add(input)
        if video { writer.movieTimeScale = 60000; input.mediaTimeScale = 60000; writer.movieFragmentInterval = CMTime(seconds: 1, preferredTimescale: 600) }
    }
    func append(_ buffer: CMSampleBuffer, offset: Double) {
        var sample = buffer
        if offset > 0 {
            var count = 0
            CMSampleBufferGetSampleTimingInfoArray(buffer, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count)
            var timings = Array(repeating: CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: .invalid, decodeTimeStamp: .invalid), count: count)
            CMSampleBufferGetSampleTimingInfoArray(buffer, entryCount: count, arrayToFill: &timings, entriesNeededOut: &count)
            let delta = CMTime(seconds: offset, preferredTimescale: 1_000_000_000)
            for i in timings.indices { timings[i].presentationTimeStamp = timings[i].presentationTimeStamp - delta; if timings[i].decodeTimeStamp.isValid { timings[i].decodeTimeStamp = timings[i].decodeTimeStamp - delta } }
            var adjusted: CMSampleBuffer?
            CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: buffer, sampleTimingEntryCount: count, sampleTimingArray: &timings, sampleBufferOut: &adjusted)
            guard let adjusted else { appendFailures += 1; return }; sample = adjusted
        }
        if input.mediaType == .audio { appendAudio(sample) } else { _ = write(sample) }
    }
    private func write(_ sample: CMSampleBuffer) -> Bool {
        let pts = CMSampleBufferGetPresentationTimeStamp(sample)
        if writer.status == .unknown && !writer.startWriting() { appendFailures += 1; return false }
        guard writer.status == .writing else { appendFailures += 1; return false }
        guard input.isReadyForMoreMediaData else { dropped += 1; return false }
        if let lastPTS, pts.seconds < lastPTS { dropped += 1; return false }
        if first == nil { writer.startSession(atSourceTime: pts) }
        if input.append(sample) {
            if first == nil {
                first = pts
                if let pixel = CMSampleBufferGetImageBuffer(sample) { pixelWidth = CVPixelBufferGetWidth(pixel); pixelHeight = CVPixelBufferGetHeight(pixel) }
            }
            if let lastPTS { maxGap = max(maxGap, pts.seconds - lastPTS) }
            lastPTS = pts.seconds; frames += 1
            if input.mediaType == .video { lastVideo = sample }
            return true
        }
        appendFailures += 1
        if first == nil { writer.cancelWriting() }
        return false
    }
    private func silence(format: CMAudioFormatDescription, count: Int, at time: Double) -> CMSampleBuffer? {
        let audioFormat = AVAudioFormat(cmAudioFormatDescription: format)
        guard let pcm = AVAudioPCMBuffer(pcmFormat: audioFormat, frameCapacity: AVAudioFrameCount(count)) else { return nil }
        pcm.frameLength = AVAudioFrameCount(count)
        for buffer in UnsafeMutableAudioBufferListPointer(pcm.mutableAudioBufferList) {
            if let data = buffer.mData { memset(data, 0, Int(buffer.mDataByteSize)) }
        }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(audioRate)), presentationTimeStamp: CMTime(seconds: time, preferredTimescale: 1_000_000_000), decodeTimeStamp: .invalid)
        var result: CMSampleBuffer?
        guard CMSampleBufferCreate(allocator: kCFAllocatorDefault, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: format, sampleCount: count, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &result) == noErr, let result else { return nil }
        guard CMSampleBufferSetDataBufferFromAudioBufferList(result, blockBufferAllocator: kCFAllocatorDefault, blockBufferMemoryAllocator: kCFAllocatorDefault, flags: 0, bufferList: pcm.audioBufferList) == noErr else { return nil }
        CMSampleBufferSetDataReady(result)
        return result
    }
    private func appendAudio(_ original: CMSampleBuffer) {
        guard let format = CMSampleBufferGetFormatDescription(original), let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format), asbd.pointee.mSampleRate > 0 else { appendFailures += 1; return }
        let rate = asbd.pointee.mSampleRate
        if audioRate == 0 { audioRate = rate }
        guard rate == audioRate else { appendFailures += 1; return }
        var sample = original
        var count = CMSampleBufferGetNumSamples(sample)
        guard count > 0 else { return }
        if let first {
            // AAC encoders concatenate PCM input even when timestamps contain a
            // gap. Preserve the host-clock timeline explicitly at sample precision.
            let expected = first.seconds + Double(audioSamples) / rate
            var gap = Int64(round((CMSampleBufferGetPresentationTimeStamp(sample).seconds - expected) * rate))
            if gap < 0 {
                let skip = min(Int(-gap), count)
                trimmedOverlapSamples += Int64(skip)
                guard skip < count else { return }
                var trimmed: CMSampleBuffer?
                guard CMSampleBufferCopySampleBufferForRange(allocator: kCFAllocatorDefault, sampleBuffer: sample, sampleRange: CFRange(location: skip, length: count - skip), sampleBufferOut: &trimmed) == noErr, let trimmed else { appendFailures += 1; return }
                sample = trimmed; count -= skip
            }
            while gap > 0 {
                let fill = Int(min(gap, Int64(rate / 10)))
                guard let zeros = silence(format: format, count: fill, at: first.seconds + Double(audioSamples) / rate) else { appendFailures += 1; return }
                guard write(zeros) else { return }
                audioSamples += Int64(fill); insertedSilenceSamples += Int64(fill); gap -= Int64(fill)
            }
        }
        if write(sample) { audioSamples += Int64(count) }
    }
    func holdUntil(_ seconds: Double) {
        guard let last = lastVideo, first != nil, input.isReadyForMoreMediaData else { return }
        let target = CMTime(seconds: seconds, preferredTimescale: 1_000_000_000)
        guard target > CMSampleBufferGetPresentationTimeStamp(last) else { return }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: frameRate), presentationTimeStamp: target, decodeTimeStamp: .invalid)
        var copy: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: last, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleBufferOut: &copy)
        if let copy { _ = input.append(copy) }
    }
    func finish(end: Double? = nil) async throws {
        guard let first else { writer.cancelWriting(); return }
        if input.mediaType == .video, let end, end > first.seconds { writer.endSession(atSourceTime: CMTime(seconds: end, preferredTimescale: 1_000_000_000)) }
        input.markAsFinished()
        await writer.finishWriting()
        if writer.status == .failed { throw writer.error ?? CaptureError(message: "Failed to save recording") }
    }
}

func hostNow() -> Double { CMClockGetTime(CMClockGetHostTimeClock()).seconds }

/// Peak of an audio buffer (0...1), or nil when it cannot be read.
func audioPeak(_ buffer: CMSampleBuffer) -> Float? {
    guard let format = CMSampleBufferGetFormatDescription(buffer), let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format) else { return nil }
    var size = 0
    CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(buffer, bufferListSizeNeededOut: &size, bufferListOut: nil, bufferListSize: 0, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
    guard size > 0 else { return nil }
    let memory = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { memory.deallocate() }
    let list = memory.bindMemory(to: AudioBufferList.self, capacity: 1)
    var block: CMBlockBuffer?
    guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(buffer, bufferListSizeNeededOut: nil, bufferListOut: list, bufferListSize: size, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: &block) == noErr else { return nil }
    var peak: Float = 0
    for audio in UnsafeMutableAudioBufferListPointer(list) {
        guard let data = audio.mData else { continue }
        if asbd.pointee.mBitsPerChannel == 32 && asbd.pointee.mFormatFlags & kAudioFormatFlagIsFloat != 0 {
            let samples = data.assumingMemoryBound(to: Float.self)
            for i in 0..<(Int(audio.mDataByteSize) / 4) { peak = max(peak, abs(samples[i])) }
        } else if asbd.pointee.mBitsPerChannel == 16 {
            let samples = data.assumingMemoryBound(to: Int16.self)
            for i in 0..<(Int(audio.mDataByteSize) / 2) { peak = max(peak, abs(Float(samples[i])) / 32768) }
        }
    }
    return min(1, peak)
}

/// Refresh rate of the display under a global (top-left origin) point, clamped to 30...240 Hz.
func refreshRate(at point: CGPoint) -> Int {
    var id = CGDirectDisplayID(0), count: UInt32 = 0
    CGGetDisplaysWithPoint(point, 1, &id, &count)
    if count == 0 { id = CGMainDisplayID() }
    let screen = NSScreen.screens.first { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id }
    var hz = screen?.maximumFramesPerSecond ?? 0
    if hz <= 0, let mode = CGDisplayCopyDisplayMode(id) { hz = Int(mode.refreshRate.rounded()) }
    return max(30, min(240, hz > 0 ? hz : 60))
}

/// Records the pointer as data (cursor.json v2) on its own queue, so it never
/// competes with media writing. Times are microseconds on the take clock
/// (since recording started, pauses removed), the same base as the media files.
/// Keys are stored as key-down times only: never key codes or characters.
/// Uses CGEventSource event times, which need no Input Monitoring permission.
final class CursorRecorder: @unchecked Sendable {
    let queue = DispatchQueue(label: "ai.nami.editor.cursor", qos: .userInteractive)
    let origin: CGRect
    let rate: Int
    let startedHost: Double
    let baked: Bool
    var timer: DispatchSourceTimer?
    var pausedAt: Double?
    var pausedTotal = 0.0
    var last: CGPoint?
    var moves: [[String: Any]] = []
    var clicks: [[String: Any]] = []
    var keys: [[String: Any]] = []
    var cursorChanges: [[String: Any]] = []
    var cursorImages: [(id: Int, type: String, hotspot: CGPoint, size: CGSize, png: Data?)] = []
    var cursorIds: [Int: Int] = [:]
    var currentCursor = -1
    var ticks = 0
    /// NamiCut's own process: its windows (e.g. the recorder bar) are noted at each click so the
    /// editor can ignore those clicks for auto zoom. Optional `ignoreRects` in cursor.json v2.
    var ownPid: Int32 = -1
    var ignoreRects: [[String: Any]] = []
    var stoppedAt: Int?
    var lastEvent: [CGEventType: Double] = [:]
    static let buttons: [(CGEventType, String, String)] = [
        (.leftMouseDown, "left", "down"), (.leftMouseUp, "left", "up"),
        (.rightMouseDown, "right", "down"), (.rightMouseUp, "right", "up"),
        (.otherMouseDown, "other", "down"), (.otherMouseUp, "other", "up"),
    ]
    lazy var known: [(Int, String)] = [
        (NSCursor.arrow, "arrow"), (NSCursor.iBeam, "ibeam"), (NSCursor.pointingHand, "pointer"),
        (NSCursor.openHand, "openHand"), (NSCursor.closedHand, "closedHand"), (NSCursor.crosshair, "crosshair"),
        (NSCursor.resizeLeftRight, "resizeLeftRight"), (NSCursor.resizeUpDown, "resizeUpDown"),
        (NSCursor.operationNotAllowed, "notAllowed"), (NSCursor.dragCopy, "copy"), (NSCursor.contextualMenu, "contextMenu"),
    ].compactMap { cursor, name in Self.fingerprint(cursor).map { ($0, name) } }
    init(origin: CGRect, startedHost: Double, baked: Bool) {
        self.origin = origin; self.startedHost = startedHost; self.baked = baked
        rate = refreshRate(at: CGPoint(x: origin.midX, y: origin.midY))
    }
    static func fingerprint(_ cursor: NSCursor) -> Int? {
        guard let tiff = cursor.image.tiffRepresentation else { return nil }
        var h = Hasher(); h.combine(tiff); h.combine(cursor.hotSpot.x); h.combine(cursor.hotSpot.y); return h.finalize()
    }
    func takeTime(_ host: Double) -> Int { Int(((host - startedHost - pausedTotal) * 1_000_000).rounded()) }
    func start() {
        queue.sync {
            let now = hostNow()
            // Ignore input that happened before recording started.
            for type in Self.buttons.map({ $0.0 }) + [.keyDown] {
                lastEvent[type] = now - CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: type)
            }
        }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: 1.0 / Double(rate), leeway: .milliseconds(1))
        t.setEventHandler { [weak self] in self?.tick() }
        timer = t; t.resume()
    }
    func pause(at host: Double) { queue.sync { if pausedAt == nil { pausedAt = host } } }
    func resume(at host: Double) {
        queue.sync {
            guard let p = pausedAt else { return }
            pausedTotal += host - p; pausedAt = nil
            // Input during the pause is not part of the take.
            for type in lastEvent.keys { lastEvent[type] = max(lastEvent[type] ?? 0, host) }
        }
    }
    func normalized(_ p: CGPoint) -> (Double, Double) {
        let r = { (v: Double) in (v * 100_000).rounded() / 100_000 }
        return (r((p.x - origin.minX) / origin.width), r((p.y - origin.minY) / origin.height))
    }
    func tick() {
        guard pausedAt == nil else { return }
        let now = hostNow()
        guard let p = CGEvent(source: nil)?.location else { return }
        let (x, y) = normalized(p)
        if p != last { moves.append(["t": takeTime(now), "x": x, "y": y]); last = p }
        for (type, button, kind) in Self.buttons {
            let at = now - CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: type)
            if at > (lastEvent[type] ?? 0) + 0.0005 {
                lastEvent[type] = at
                clicks.append(["t": max(0, takeTime(at)), "button": button, "type": kind, "x": x, "y": y])
                if kind == "down", let rect = ownWindow(at: p) {
                    ignoreRects.append(["t": max(0, takeTime(at)), "x": rect.0, "y": rect.1, "width": rect.2, "height": rect.3])
                }
            }
        }
        let keyAt = now - CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown)
        if keyAt > (lastEvent[.keyDown] ?? 0) + 0.0005 { lastEvent[.keyDown] = keyAt; keys.append(["t": max(0, takeTime(keyAt))]) }
        // Cursor image changes are rare; check about 30 times a second.
        ticks += 1
        if ticks % max(1, rate / 30) == 1 || currentCursor < 0 { checkCursor(now) }
    }
    /// The NamiCut window under a global point, normalized to the capture area.
    func ownWindow(at p: CGPoint) -> (Double, Double, Double, Double)? {
        guard ownPid > 0, let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for w in list where (w[kCGWindowOwnerPID as String] as? Int32) == ownPid {
            guard let b = w[kCGWindowBounds as String] as? [String: Any], let r = CGRect(dictionaryRepresentation: b as CFDictionary), r.contains(p) else { continue }
            let r5 = { (v: Double) in (v * 100_000).rounded() / 100_000 }
            return (r5((r.minX - origin.minX) / origin.width), r5((r.minY - origin.minY) / origin.height), r5(r.width / origin.width), r5(r.height / origin.height))
        }
        return nil
    }
    func checkCursor(_ now: Double) {
        autoreleasepool {
            guard let cursor = NSCursor.currentSystem, let print = Self.fingerprint(cursor) else { return }
            let id: Int
            if let existing = cursorIds[print] { id = existing } else {
                id = cursorImages.count + 1; cursorIds[print] = id
                let png = cursor.image.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }
                cursorImages.append((id, known.first { $0.0 == print }?.1 ?? "other", cursor.hotSpot, cursor.image.size, png))
            }
            if id != currentCursor { currentCursor = id; cursorChanges.append(["t": max(0, takeTime(now)), "id": id]) }
        }
    }
    /// Stops sampling and writes cursor.json plus cursor images. Safe to call once.
    func finish(directory: URL) throws {
        timer?.cancel(); timer = nil
        let doc: [String: Any] = try queue.sync {
            let end = pausedAt.map { takeTime($0) } ?? takeTime(hostNow())
            let folder = directory.appendingPathComponent("cursors")
            var table: [[String: Any]] = []
            for c in cursorImages {
                var row: [String: Any] = ["id": c.id, "type": c.type, "hotspot": ["x": c.hotspot.x, "y": c.hotspot.y], "size": ["width": c.size.width, "height": c.size.height]]
                if let png = c.png {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try png.write(to: folder.appendingPathComponent("\(c.id).png"), options: .atomic)
                    row["image"] = "cursors/\(c.id).png"
                }
                table.append(row)
            }
            return ["version": 2, "clock": "take", "timeUnit": "microseconds", "sampleRateHz": rate, "baked": baked,
                    "area": ["x": origin.minX, "y": origin.minY, "width": origin.width, "height": origin.height],
                    "moves": moves, "clicks": clicks, "keys": keys, "cursors": table, "cursorChanges": cursorChanges,
                    "ignoreRects": ignoreRects, "end": max(0, end)]
        }
        try JSONSerialization.data(withJSONObject: doc).write(to: directory.appendingPathComponent("cursor.json"), options: .atomic)
    }
}

@available(macOS 15.0, *)
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    let queue = DispatchQueue(label: "ai.nami.editor.capture", qos: .userInteractive)
    let previewQueue = DispatchQueue(label: "ai.nami.editor.preview", qos: .userInitiated)
    // Bound the entire native -> IPC -> decode path, independently per source.
    // A slow renderer never accumulates old frames or starves the other source.
    let previewLock = NSLock()
    var previewPending: [String: Int] = [:]
    var previewSequence = 0
    var screenEnabled = true
    var screenFPS = 30
    func acknowledgePreview(channel: String, sequence: Int) {
        previewLock.lock(); defer { previewLock.unlock() }
        if previewPending[channel] == sequence { previewPending.removeValue(forKey: channel) }
    }
    var previewing = false
    /// While recording, small camera frames also go to NamiCut's camera box, so the camera has one client: this helper.
    var cameraBox = false
    // A still screen may not deliver another complete frame after the countdown.
    var latestScreen: CMSampleBuffer?
    var windowID: CGWindowID?
    var lastWindowFrame: CGRect?
    var missingWindowSince: Double?
    // The command consumer is the sole writer finalizer. Waking it also handles
    // a stop from the macOS menu when the parent never sends a stop command.
    var finishCommands: (() -> Void)?
    private var stopReason: String?
    private var screenEnded = false
    private var audioEnded = false
    var shouldFinish: Bool { queue.sync { stopReason != nil } }
    var selectedMic: AVCaptureDevice?
    var soundApp: NSRunningApplication?
    func trackWindow() {
        guard let id = windowID else { return }
        let info = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]]
        let frame = (info?.first?[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
        if frame == nil && armed {
            if missingWindowSince == nil { missingWindowSince = now() }
            if now() - (missingWindowSince ?? now()) >= 0.5 && !fixedWarnings.contains("windowClosed") {
                fixedWarnings.insert("windowClosed")
                if camera == nil && !microphoneOn && (audioStream == nil || audioEnded) && stopReason == nil {
                    stopReason = "windowClosed"
                    finishCommands?()
                }
            }
        } else { missingWindowSince = nil }
        guard frame != lastWindowFrame else { return }
        lastWindowFrame = frame
        if let f = frame {
            emit(["event":"windowBounds", "x":f.minX, "y":f.minY, "width":f.width, "height":f.height])
        } else { emit(["event":"windowBounds"]) }
    }
    let imageContext = CIContext()
    var lastPreview: [String: Double] = [:]
    func previewFrame(_ buffer: CMSampleBuffer, channel: String, maxSide: Double = 1440, quality: Double = 0.82) {
        let time = now()
        // Tolerance avoids halving 29.97fps cameras at a strict 1/30 threshold.
        guard time - (lastPreview[channel] ?? 0) >= 0.9 / 30,
              let pixel = CMSampleBufferGetImageBuffer(buffer) else { return }
        previewLock.lock()
        guard previewPending[channel] == nil else { previewLock.unlock(); return }
        previewSequence += 1
        let sequence = previewSequence
        previewPending[channel] = sequence
        previewLock.unlock()
        lastPreview[channel] = time
        let pts = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        // Capture callbacks never wait for image encoding or pipe writes.
        previewQueue.async { [self] in
            autoreleasepool {
                let image = CIImage(cvPixelBuffer: pixel)
                let scale = min(1.0, maxSide / max(image.extent.width, image.extent.height))
                let sized = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                guard let jpeg = imageContext.jpegRepresentation(of: sized,
                    colorSpace: CGColorSpaceCreateDeviceRGB(),
                    options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: quality]) else {
                    acknowledgePreview(channel: channel, sequence: sequence)
                    return
                }
                emit(["event":"frame", "channel":channel, "sequence":sequence,
                      "timestamp": pts.isFinite ? pts : time,
                      "deliveryMs": max(0, (now() - (pts.isFinite ? pts : time)) * 1000),
                      "width":Int(sized.extent.width), "height":Int(sized.extent.height),
                      "image":"data:image/jpeg;base64," + jpeg.base64EncodedString()])
            }
        }
    }
    func previewLevel(_ buffer: CMSampleBuffer, channel: String) {
        let key = "level-" + channel
        guard now() - (lastPreview[key] ?? 0) > 0.06 else { return }; lastPreview[key] = now()
        guard let peak = audioPeak(buffer) else { return }
        previewQueue.async { emit(["event":"level", "channel":channel, "level": peak]) }
    }
    // AVFoundation camera timestamps belong to the session clock, not implicitly to host time.
    func hostSample(_ buffer: CMSampleBuffer, clock: CMClock?) -> CMSampleBuffer? {
        guard let clock else { return buffer }
        var count = 0
        CMSampleBufferGetSampleTimingInfoArray(buffer, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count)
        var timing = Array(repeating: CMSampleTimingInfo(), count: count)
        CMSampleBufferGetSampleTimingInfoArray(buffer, entryCount: count, arrayToFill: &timing, entriesNeededOut: &count)
        for i in timing.indices {
            timing[i].presentationTimeStamp = CMSyncConvertTime(timing[i].presentationTimeStamp, from: clock, to: CMClockGetHostTimeClock())
            if timing[i].decodeTimeStamp.isValid { timing[i].decodeTimeStamp = CMSyncConvertTime(timing[i].decodeTimeStamp, from: clock, to: CMClockGetHostTimeClock()) }
        }
        var copy: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: buffer, sampleTimingEntryCount: count, sampleTimingArray: &timing, sampleBufferOut: &copy)
        return copy
    }
    static let maxOpeningHold = 1.0
    func append(_ buffer: CMSampleBuffer, name: String) {
        guard !stopping, armed, let sink = sinks[name] else { return }
        let timestamp = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        guard timestamp.isFinite, timestamp >= startedHost else { return }
        if let stopBoundary, timestamp >= stopBoundary { return }
        if let pausedAt, timestamp >= pausedAt { return }
        var offset = 0.0
        for interval in pauses {
            if timestamp >= interval.start && timestamp < interval.end { return }
            if timestamp >= interval.end { offset += interval.end - interval.start }
        }
        sink.maxDeliveryDelay = max(sink.maxDeliveryDelay, max(0, now() - timestamp))
        var sample = buffer
        // A microphone/audio packet can straddle the pause boundary. Keep only
        // samples before it so encoder packets cannot overlap after retiming.
        let boundary = ([pausedAt, stopBoundary].compactMap { $0 } + pauses.map { $0.start }).filter { $0 > timestamp }.min()
        if sink.input.mediaType == .audio, let boundary,
           let format = CMSampleBufferGetFormatDescription(buffer),
           let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format) {
            let count = CMSampleBufferGetNumSamples(buffer)
            // Host times pass through nanosecond CMTime. Do not trim (and potentially
            // discard) an entire PCM packet for sub-nanosecond rounding at a pause.
            let keep = Int(floor((boundary - timestamp + 1e-9) * asbd.pointee.mSampleRate))
            if keep < count {
                guard keep > 0 else { return }
                var trimmed: CMSampleBuffer?
                guard CMSampleBufferCopySampleBufferForRange(allocator: kCFAllocatorDefault, sampleBuffer: buffer, sampleRange: CFRange(location: 0, length: keep), sampleBufferOut: &trimmed) == noErr, let trimmed else { return }
                sample = trimmed
            }
        }
        if name == "microphone.m4a", fixedWarnings.contains("microphoneDisconnected") { return }
        if sink.input.mediaType == .audio, pausedAt == nil, stopBoundary == nil {
            previewLevel(sample, channel: name == "microphone.m4a" ? "microphone" : "system")
        }
        // A camera or screen can deliver its first picture after the recording started.
        // Show that picture from the start, so a take never opens on an empty background.
        // Later timestamps keep the microphone clock, and pre-roll is never used.
        if sink.input.mediaType == .video, sink.first == nil, pauses.isEmpty {
            let lead = timestamp - startedHost
            if lead > 0 && lead <= Self.maxOpeningHold { offset = lead }
        }
        sink.append(sample, offset: offset)
    }
    var stream: SCStream?
    var audioStream: SCStream?
    var cameraClock: CMClock?
    var pauses: [(start: Double, end: Double)] = []
    var camera: AVCaptureSession?
    /// The microphone's own session for an audio-only recording (no screen stream, no camera).
    var micSession: AVCaptureSession?
    var sinks: [String: Sink] = [:]
    var directory = URL(fileURLWithPath: "/tmp")
    var pausedAt: Double?
    var pausedTotal = 0.0
    var stopping = false
    var stopRequested = false
    var stopBoundary: Double?
    var armed = false
    var cursorRecorder: CursorRecorder?
    var cursorBaked = true
    var ownPid = -1
    var origin: CGRect = .zero
    // Live health: last time each source delivered anything, on the capture queue.
    var watchdog: DispatchSourceTimer?
    var lastSeen: [String: Double] = [:]
    var activeWarnings: Set<String> = []
    var warningLog: [[String: Any]] = []
    var cameraDevice: AVCaptureDevice?
    var cameraFlags: Set<String> = []
    var observers: [NSObjectProtocol] = []
    var microphoneOn = false
    var fixedWarnings: Set<String> = []
    var systemAudioError: String?
    /// Recording carries on without system sound; the user sees why.
    func systemAudioUnavailable(_ audio: SCStream?, reason: String) {
        sinks.removeValue(forKey: "system-audio.m4a")
        systemAudioError = reason
        if let audio { Task { _ = await cleanupWithinTwoSeconds { done in audio.stopCapture { _ in done() } } } }
        queue.sync {
            fixedWarnings.insert("systemAudioUnavailable"); activeWarnings.insert("systemAudioUnavailable")
            warningLog.append(["code": "systemAudioUnavailable", "active": true, "t": 0, "reason": reason])
        }
        stage("System sound unavailable")
        emit(["event": "warning", "code": "systemAudioUnavailable", "active": true, "message": Self.warningText["systemAudioUnavailable"]!, "reason": reason])
    }
    var startedHost = 0.0
    var startupHost = 0.0
    var startupMarks: [[String: Any]] = []
    func stage(_ label: String) {
        let mark: [String: Any] = ["stage": label, "elapsedMs": Int((now() - startupHost) * 1000)]
        startupMarks.append(mark)
        emit(mark.merging(["event": "preparing"]) { _, new in new })
    }
    func now() -> Double { CMClockGetTime(CMClockGetHostTimeClock()).seconds }
    func start(_ c: [String: Any]) async throws {
        guard stream == nil && camera == nil && micSession == nil else { throw CaptureError(message: "Already recording") }
        guard let out = c["directory"] as? String else { throw CaptureError(message: "Missing capture directory") }
        startupHost = now(); stage("Opening selected source")
        previewing = c["preview"] as? Bool ?? false
        cameraBox = !previewing && (c["cameraBox"] as? Bool ?? false)
        if let requested = c["fps"] {
            guard let rate = requested as? NSNumber, CFGetTypeID(rate) != CFBooleanGetTypeID(),
                  [24.0, 30.0, 60.0].contains(rate.doubleValue) else {
                throw CaptureError(message: "Choose a screen recording frame rate of 24, 30 or 60 FPS")
            }
            screenFPS = rate.intValue
        }
        directory = URL(fileURLWithPath: out)
        if !previewing { try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
        let kind = c["kind"] as? String ?? "display"
        // "audio": microphone and/or system sound only, no picture.
        let audioOnly = kind == "audio"
        screenEnabled = kind != "camera" && !audioOnly
        let systemAudio = c["systemAudio"] as? Bool ?? false
        if audioOnly && !(c["microphone"] as? Bool ?? false) && !systemAudio { throw CaptureError(message: "Turn on the microphone or system sound") }
        var content: SCShareableContent?
        if screenEnabled || systemAudio {
            do { content = try await desktopSources(within: screenEnabled ? 10 : 3) }
            catch {
                if screenEnabled { throw error }
                systemAudioError = error.localizedDescription
            }
        }
        let identifier = c["sourceId"] as? Int ?? 0
        stage("Configuring capture streams")
        var filter: SCContentFilter?
        var w = 1280, h = 720
        if screenEnabled, let content {
            if kind == "window" {
                guard let window = content.windows.first(where: { Int($0.windowID) == identifier }) else { throw CaptureError(message: "Selected window is no longer available") }
                if !previewing { windowID = window.windowID; trackWindow() }
                filter = SCContentFilter(desktopIndependentWindow: window); origin = window.frame
                let scale = Double(filter!.pointPixelScale)
                w = Int(window.frame.width * scale); h = Int(window.frame.height * scale)
            } else {
                guard let display = content.displays.first(where: { Int($0.displayID) == identifier }) else { throw CaptureError(message: "Selected display is no longer available") }
                // Application exclusion also covers overlays created after stream setup.
                let pid = c["excludePid"] as? Int ?? -2
                let own = content.applications.filter { Int($0.processID) == pid }
                if pid > 0 && own.isEmpty && !previewing {
                    throw CaptureError(message: "Could not exclude the recorder windows. Retry recording.")
                }
                filter = SCContentFilter(display: display, excludingApplications: own, exceptingWindows: [])
                // SCDisplay.width can be measured in points even on a Retina display.
                let scale = Double(filter!.pointPixelScale)
                origin = display.frame
                w = Int(origin.width * scale); h = Int(origin.height * scale)
            }
        } else if !audioOnly && (c["cameraId"] as? String ?? "").isEmpty {
            throw CaptureError(message: "Choose a camera")
        }
        let config = SCStreamConfiguration()
        if let region = c["region"] as? [String: Double] {
            let r = CGRect(x: region["x"] ?? 0, y: region["y"] ?? 0, width: region["width"] ?? 0, height: region["height"] ?? 0)
            guard r.width >= 16, r.height >= 16, r.minX >= 0, r.minY >= 0, r.maxX <= origin.width, r.maxY <= origin.height else { throw CaptureError(message: "Capture region is outside the selected source") }
            let scale = Double(w) / origin.width
            config.sourceRect = r; origin = CGRect(x: origin.minX + r.minX, y: origin.minY + r.minY, width: r.width, height: r.height)
            w = Int(r.width * scale); h = Int(r.height * scale)
        }
        w = max(16, min(7680, w / 2 * 2)); h = max(16, min(7680, h / 2 * 2))
        if previewing { let ratio = min(1.0, 1440.0 / Double(max(w, h))); w = max(16, Int(Double(w) * ratio) / 2 * 2); h = max(16, Int(Double(h) * ratio) / 2 * 2) }
        config.width = w; config.height = h
        config.minimumFrameInterval = CMTime(value: 1, timescale: Int32(previewing ? 30 : screenFPS))
        cursorBaked = !screenEnabled || !(c["excludeCursor"] as? Bool ?? false)
        ownPid = c["excludePid"] as? Int ?? -1
        config.queueDepth = previewing ? 3 : 6; config.showsCursor = cursorBaked
        config.capturesAudio = false // Audio has its own app filter, independent of the recorded window.
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48000; config.channelCount = 2
        config.captureMicrophone = c["microphone"] as? Bool ?? false
        if config.captureMicrophone {
            let id = c["microphoneId"] as? String ?? ""
            let device = id.isEmpty ? AVCaptureDevice.default(for: .audio) : AVCaptureDevice(uniqueID: id)
            guard let device, device.isConnected, device.hasMediaType(.audio) else { throw CaptureError(message: "Microphone disconnected") }
            selectedMic = device
            config.microphoneCaptureDeviceID = device.uniqueID
            emit(["event":"micDevice", "name":device.localizedName, "id":device.uniqueID])
            let center = NotificationCenter.default
            observers.append(center.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: device, queue: nil) { [weak self] _ in
                self?.queue.async {
                    guard let self else { return }
                    self.fixedWarnings.insert("microphoneDisconnected")
                    self.checkHealth()
                    if self.previewing { emit(["event":"devicesChanged"]) }
                }
            })
        }
        if previewing {
            for notification in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
                observers.append(NotificationCenter.default.addObserver(forName: notification, object: nil, queue: nil) { _ in emit(["event":"devicesChanged"]) })
            }
        }
        if config.captureMicrophone { guard await AVCaptureDevice.requestAccess(for: .audio) else { throw CaptureError(message: "Microphone permission was denied") } }
        microphoneOn = config.captureMicrophone
        if !previewing {
            if screenEnabled { sinks["screen.mov"] = try Sink(url: directory.appendingPathComponent("screen.mov"), video: true, width: w, height: h, fps: screenFPS) }
            if systemAudio { sinks["system-audio.m4a"] = try Sink(url: directory.appendingPathComponent("system-audio.m4a"), video: false) }
            if config.captureMicrophone { sinks["microphone.m4a"] = try Sink(url: directory.appendingPathComponent("microphone.m4a"), video: false) }
        }
        if audioOnly && microphoneOn, let mic = selectedMic {
            // No screen stream to carry the microphone: it gets its own session (as with a camera-only take).
            stage("Opening microphone")
            let session = AVCaptureSession(); session.beginConfiguration()
            let input = try AVCaptureDeviceInput(device: mic)
            let audio = AVCaptureAudioDataOutput()
            audio.audioSettings = [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
                                   AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false]
            guard session.canAddInput(input) else { throw CaptureError(message: "Cannot open microphone") }
            session.addInput(input)
            guard session.canAddOutput(audio) else { throw CaptureError(message: "Cannot configure microphone") }
            audio.setSampleBufferDelegate(self, queue: queue)
            session.addOutput(audio)
            session.commitConfiguration()
            micSession = session; cameraClock = session.synchronizationClock
            session.startRunning(); cameraClock = session.synchronizationClock; stage("Microphone ready")
        }
        if let cameraId = c["cameraId"] as? String, !cameraId.isEmpty, !audioOnly {
            stage("Opening camera")
            guard await AVCaptureDevice.requestAccess(for: .video) else { throw CaptureError(message: "Camera permission was denied") }
            guard let device = AVCaptureDevice(uniqueID: cameraId) else { throw CaptureError(message: "Camera unavailable") }
            let session = AVCaptureSession(); session.beginConfiguration()
            let input = try AVCaptureDeviceInput(device: device)
            guard session.canAddInput(input) else { throw CaptureError(message: "Cannot open camera") }; session.addInput(input)
            // Record 1080p when the camera supports it; the studio preview stays light at 720p.
            let presets: [AVCaptureSession.Preset] = previewing ? [.hd1280x720, .high] : [.hd1920x1080, .hd1280x720, .high]
            let preset = presets.first { session.canSetSessionPreset($0) } ?? .high
            session.sessionPreset = preset
            let native = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
            let cameraSize = preset == .hd1920x1080 ? (1920, 1080) : preset == .hd1280x720 ? (1280, 720) : (Int(native.width) / 2 * 2, Int(native.height) / 2 * 2)
            let output = AVCaptureVideoDataOutput(); output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self, queue: queue)
            guard session.canAddOutput(output) else { throw CaptureError(message: "Cannot configure camera output") }; session.addOutput(output)
            if let connection = output.connection(with: .video), connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                connection.isVideoMirrored = c["cameraMirrored"] as? Bool ?? false
            }
            if !screenEnabled && microphoneOn {
                let mic = selectedMic
                guard let mic else { throw CaptureError(message: "Microphone unavailable") }
                let input = try AVCaptureDeviceInput(device: mic)
                let audio = AVCaptureAudioDataOutput()
                audio.audioSettings = [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
                                       AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false]
                guard session.canAddInput(input) else { throw CaptureError(message: "Cannot open microphone") }
                session.addInput(input)
                guard session.canAddOutput(audio) else { throw CaptureError(message: "Cannot configure microphone") }
                audio.setSampleBufferDelegate(self, queue: queue)
                session.addOutput(audio)
            }
            if !screenEnabled {
                w = cameraSize.0; h = cameraSize.1
                origin = CGRect(x: 0, y: 0, width: w, height: h)
            }
            session.commitConfiguration()
            if !previewing { sinks["camera.mov"] = try Sink(url: directory.appendingPathComponent("camera.mov"), video: true, width: max(16, cameraSize.0), height: max(16, cameraSize.1)) }
            cameraDevice = device
            if !previewing { watchCamera(session, device: device) }
            camera = session; cameraClock = session.synchronizationClock; stage("Starting camera"); session.startRunning(); cameraClock = session.synchronizationClock; stage("Camera ready")
        }
        if systemAudio, let content {
            guard let display = content.displays.first(where: { $0.frame.intersects(origin) }) ?? content.displays.first else { throw CaptureError(message: "No display available for system audio") }
            let audioFilter: SCContentFilter
            if let pid = c["systemAudioAppPid"] as? Int, pid > 0 {
                guard let app = content.applications.first(where: { Int($0.processID) == pid }) else { throw CaptureError(message: "Selected audio application is no longer running") }
                soundApp = NSRunningApplication(processIdentifier: pid_t(pid))
                audioFilter = SCContentFilter(display: display, including: [app], exceptingWindows: [])
            } else {
                let excluded = content.applications.filter { Int($0.processID) == (c["excludePid"] as? Int ?? -1) || $0.processID == ProcessInfo.processInfo.processIdentifier }
                audioFilter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])
            }
            let audioConfig = SCStreamConfiguration()
            audioConfig.width = 16; audioConfig.height = 16; audioConfig.minimumFrameInterval = CMTime(value: 1, timescale: 1)
            audioConfig.capturesAudio = true; audioConfig.excludesCurrentProcessAudio = true; audioConfig.sampleRate = 48000; audioConfig.channelCount = 2
            let audio = SCStream(filter: audioFilter, configuration: audioConfig, delegate: self)
            try audio.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
            stage("Starting system audio")
            let hang = ProcessInfo.processInfo.environment["NAMI_CAPTURE_TEST_HANG_SYSTEM_AUDIO"] == "1"
            switch await startWithin(3, audio, simulateHang: hang) {
            case .started: audioStream = audio; stage("System audio ready")
            case .failed(let error): systemAudioUnavailable(audio, reason: error.localizedDescription)
            case .timedOut: systemAudioUnavailable(audio, reason: "System sound did not start within 3 seconds")
            }
        }
        else if systemAudio {
            systemAudioUnavailable(nil, reason: systemAudioError ?? "Screen recording permission is required for system sound.")
        }
        if let filter {
            let s = SCStream(filter: filter, configuration: config, delegate: self)
            try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            if config.captureMicrophone { try s.addStreamOutput(self, type: .microphone, sampleHandlerQueue: queue) }
            stream = s; stage("Starting capture streams")
            switch await startWithin(10, s) {
            case .started: break
            case .failed(let error): throw error
            case .timedOut: throw CaptureError(message: "Screen capture did not start. Retry to reconnect.")
            }
        }
        stage("Sources ready")
        let setupMs = Int((now() - startupHost) * 1000)
        if !previewing {
            // Follow a window through the countdown and pauses. Health checks start at arm.
            let health = DispatchSource.makeTimerSource(queue: queue)
            health.schedule(deadline: .now(), repeating: windowID == nil ? 0.5 : 0.1)
            health.setEventHandler { [weak self] in
                guard let self else { return }
                self.trackWindow()
                if self.armed { self.checkHealth() }
            }
            watchdog = health; health.resume()
            let delay = min(10, max(0, c["countdownSeconds"] as? Double ?? 0))
            let deadline = startupHost + delay
            var previous = -1
            while now() < deadline {
                let remaining = Int(ceil(deadline - now()))
                if remaining != previous { emit(["event": "countdown", "remaining": remaining, "setupMs": setupMs]); previous = remaining }
                let wait = min(deadline - now(), max(0.01, deadline - now() - Double(remaining - 1)))
                if wait > 0 { try await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
            }
        }
        let canArm = queue.sync { () -> Bool in
            guard !stopping, !stopRequested, stopReason == nil else { return false }
            startedHost = now(); armed = true
            if !previewing, let frame = latestScreen {
                // Seed time zero with the most recent complete image, never its pre-roll timestamp.
                var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: Int32(screenFPS)), presentationTimeStamp: CMTime(seconds: startedHost, preferredTimescale: 1_000_000_000), decodeTimeStamp: .invalid)
                var copy: CMSampleBuffer?
                CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: frame, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleBufferOut: &copy)
                if let copy { sinks["screen.mov"]?.append(copy, offset: 0) }
            }
            for key in ["screen", "camera", "microphone", "microphoneSound"] { lastSeen[key] = startedHost }
            return true
        }
        if shouldFinish { return }
        guard canArm else { throw CaptureError(message: "Capture stopped before recording started") }
        if previewing { emit(["event":"preview-ready", "width":w,"height":h, "fps":30, "screenFPS":screenFPS]); return }
        if screenEnabled {
        let pointer = CursorRecorder(origin: origin, startedHost: startedHost, baked: cursorBaked)
        pointer.ownPid = Int32(ownPid)
        cursorRecorder = pointer; pointer.start()
        }
        emit(["event": "recording", "width": w, "height": h, "startupMs": Int((now() - startupHost) * 1000), "setupMs": setupMs])
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard buffer.isValid, !stopping else { return }
        if armed && !previewing {
            let t = now()
            switch type {
            case .screen: lastSeen["screen"] = t // idle frames count: the stream is alive
            case .microphone:
                lastSeen["microphone"] = t
                if let peak = audioPeak(buffer), peak > 0.0005 { lastSeen["microphoneSound"] = t } // about -66 dBFS
            default: break
            }
        }
        if type == .screen {
            if previewing && now() - (lastPreview["heartbeat"] ?? 0) > 1 {
                lastPreview["heartbeat"] = now()
                emit(["event":"heartbeat"])
            }
            if let a = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]], let status = a.first?[.status] as? Int, status != SCFrameStatus.complete.rawValue { return }
            if previewing { previewFrame(buffer, channel:"screen"); return }
            latestScreen = buffer
            append(buffer, name: "screen.mov")
        } else if type == .audio { if previewing { previewLevel(buffer, channel: "system"); return }; append(buffer, name: "system-audio.m4a") }
        else if type == .microphone { if previewing { previewLevel(buffer, channel: "microphone"); return }; append(buffer, name: "microphone.m4a") }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard !stopping else { return }
        guard let sample = hostSample(buffer, clock: cameraClock) else { return }
        if output is AVCaptureAudioDataOutput {
            if previewing { previewLevel(sample, channel: "microphone"); return }
            if armed {
                lastSeen["microphone"] = now()
                if let peak = audioPeak(sample), peak > 0.0005 { lastSeen["microphoneSound"] = now() }
            }
            append(sample, name: "microphone.m4a")
            return
        }
        if previewing { previewFrame(sample, channel:"camera"); return }
        if armed { lastSeen["camera"] = now() }
        append(sample, name: "camera.mov")
        // From the countdown on, 360 px on the short side (the box shows a square crop); one frame in flight, so a
        // slow or hidden box never holds the recorder back.
        if cameraBox { previewFrame(sample, channel: "box", maxSide: 640, quality: 0.72) }
    }
    func captureOutput(_ output: AVCaptureOutput, didDrop buffer: CMSampleBuffer, from connection: AVCaptureConnection) { sinks["camera.mov"]?.dropped += 1 }
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        // A system-audio stream that was given up on must not end the recording.
        guard stream === self.stream || stream === audioStream else { return }
        if stream === audioStream {
            queue.async { [self] in
                audioEnded = true
                fixedWarnings.insert("systemAudioUnavailable")
                checkHealth()
            }
            return
        }
        queue.async { [self] in
            screenEnded = true
            guard !stopRequested, stopReason == nil else { return }
            let e = error as NSError
            let intentional = e.domain == SCStreamErrorDomain && e.code == SCStreamError.Code.userStopped.rawValue
            stopReason = intentional ? "userStopped" : "interrupted"
            if !intentional {
                emit(["event": "error", "message": screenMessage(error), "screenDenied": screenDenied(error)])
            }
            finishCommands?()
        }
    }
    func pause() { let boundary = now(); queue.sync { if pausedAt == nil { pausedAt = boundary } }; cursorRecorder?.pause(at: boundary); emit(["event": "paused"]) }
    func resume() {
        let boundary = now()
        queue.sync {
            if let p = pausedAt {
                pauses.append((p, boundary)); pausedTotal += boundary - p; pausedAt = nil
                // Paused time is not silence or a stall: shift the clocks so warnings carry on unchanged.
                for key in lastSeen.keys { lastSeen[key] = (lastSeen[key] ?? p) + (boundary - p) }
            }
        }
        cursorRecorder?.resume(at: boundary); emit(["event": "recording"])
    }
    /// Camera interruptions arrive as notifications; frame gaps are found by checkHealth.
    func watchCamera(_ session: AVCaptureSession, device: AVCaptureDevice) {
        let center = NotificationCenter.default
        let flag = { [weak self] (name: String, on: Bool) in self?.queue.async { if on { self?.cameraFlags.insert(name) } else { self?.cameraFlags.remove(name) }; self?.checkHealth() } }
        observers.append(center.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: nil) { _ in flag("cameraBusy", true) })
        observers.append(center.addObserver(forName: AVCaptureSession.interruptionEndedNotification, object: session, queue: nil) { _ in flag("cameraBusy", false) })
        observers.append(center.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: device, queue: nil) { _ in flag("cameraDisconnected", true) })
        observers.append(center.addObserver(forName: AVCaptureDevice.wasConnectedNotification, object: nil, queue: nil) { note in
            if (note.object as? AVCaptureDevice)?.uniqueID == device.uniqueID { flag("cameraDisconnected", false) }
        })
    }
    static let warningText = [
        "windowClosed": "The selected window closed.",
        "screenStalled": "No new screen frames for 2 seconds. The recording may be frozen.",
        "microphoneStalled": "Microphone stopped sending audio.",
        "microphoneDisconnected": "Microphone disconnected. Recording continues without it.",
        "microphoneSilent": "No sound from the microphone.",
        "cameraStalled": "The camera stopped sending video.",
        "cameraBusy": "The camera is being used by another app.",
        "cameraDisconnected": "The camera was disconnected.",
        "systemAudioUnavailable": "System sound unavailable. Recording continues without it.",
    ]
    /// Runs on the capture queue. Emits a warning only when its state changes.
    func checkHealth() {
        guard armed, !previewing, !stopping, pausedAt == nil else { return }
        let t = now()
        if soundApp?.isTerminated == true { fixedWarnings.insert("systemAudioUnavailable") }
        var active = fixedWarnings
        if screenEnabled && !active.contains("windowClosed") && t - (lastSeen["screen"] ?? t) > 2 { active.insert("screenStalled") }
        if microphoneOn && !active.contains("microphoneDisconnected") {
            if t - (lastSeen["microphone"] ?? t) > 3 { active.insert("microphoneStalled") }
            else if t - (lastSeen["microphoneSound"] ?? t) > 4 { active.insert("microphoneSilent") }
        }
        if camera != nil {
            if cameraFlags.contains("cameraDisconnected") || !(cameraDevice?.isConnected ?? true) { active.insert("cameraDisconnected") }
            else if cameraFlags.contains("cameraBusy") { active.insert("cameraBusy") }
            else if t - (lastSeen["camera"] ?? t) > 2 { active.insert(cameraDevice?.isInUseByAnotherApplication == true ? "cameraBusy" : "cameraStalled") }
        }
        let at = Int(((t - startedHost - pausedTotal) * 1_000_000).rounded())
        for code in active.symmetricDifference(activeWarnings).sorted() {
            let on = active.contains(code)
            warningLog.append(["code": code, "active": on, "t": at])
            var message = Self.warningText[code] ?? code
            if code == "windowClosed" {
                let remaining = [camera != nil ? "camera" : nil, microphoneOn ? "microphone" : nil, audioStream != nil && !audioEnded ? "system sound" : nil].compactMap { $0 }
                if !remaining.isEmpty { message += " Still recording " + remaining.joined(separator: ", ") + "." }
            }
            emit(["event": "warning", "code": code, "active": on, "message": message])
        }
        activeWarnings = active
    }
    private func stopStream(_ source: SCStream) async -> Bool {
        await withCheckedContinuation { continuation in
            let gate = CompletionGate()
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) {
                gate.once { continuation.resume(returning: false) }
            }
            source.stopCapture { error in
                gate.once {
                    let e = error as NSError?
                    let ended = e?.domain == SCStreamErrorDomain && e?.code == SCStreamError.Code.attemptToStopStreamState.rawValue
                    continuation.resume(returning: error == nil || ended)
                }
            }
        }
    }
    func stop() async throws {
        let shouldStop = queue.sync { () -> Bool in
            guard !stopRequested, stream != nil || camera != nil || micSession != nil || audioStream != nil || !sinks.isEmpty else { return false }
            stopRequested = true; stopBoundary = pausedAt ?? now(); watchdog?.cancel(); watchdog = nil
            return true
        }
        guard shouldStop else { return }
        // Pointer data ends at the stop click too, not after the media drain.
        if let boundary = queue.sync(execute: { stopBoundary }) { cursorRecorder?.pause(at: boundary) }
        let stopHost = now()
        if !previewing && armed {
            // Audio arrives later than the screen. Drain in-flight packets but
            // discard/trim everything timestamped beyond the user's stop click.
            let delay = queue.sync { min(0.75, max(0.2, (sinks.values.map { $0.maxDeliveryDelay }.max() ?? 0) + 0.05)) }
            try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
        }
        let end = queue.sync { () -> Double in
            stopping = true
            let end = (stopBoundary ?? now()) - pausedTotal
            for sink in sinks.values { sink.holdUntil(end) }
            return end
        }
        var files: [[String: Any]] = []
        let first = sinks.values.compactMap { $0.first?.seconds }.min() ?? startedHost
        // All callbacks now discard their buffers. Close the media writers before
        // waiting for external capture services, so device cleanup cannot strand it.
        if !previewing {
            for (name, sink) in sinks {
                emit(["event":"saving", "source":name])
                try await sink.finish(end: end)
                if let time = sink.first?.seconds { files.append(["name": name, "offset": Int((time - first) * 1_000_000), "startOffset": max(0, Int(((time - startedHost) * 1_000_000).rounded())), "width": sink.width, "height": sink.height, "pixelWidth": sink.pixelWidth, "pixelHeight": sink.pixelHeight, "frames": sink.frames, "dropped": sink.dropped, "appendFailures": sink.appendFailures, "maxGapSeconds": sink.maxGap, "maxDeliveryDelaySeconds": sink.maxDeliveryDelay, "audioRate":sink.audioRate, "audioSamples":sink.audioSamples, "insertedSilenceSamples":sink.insertedSilenceSamples, "trimmedOverlapSamples":sink.trimmedOverlapSamples]) }
            }
        }
        var cleanup: [String: Bool] = [:]
        let (reason, ended, soundEnded) = queue.sync { (stopReason ?? "stop", screenEnded, audioEnded) }
        if let stream { cleanup["screen"] = ended ? true : await stopStream(stream) }
        if let audioStream { cleanup["systemAudio"] = soundEnded ? true : await stopStream(audioStream) }
        if let camera {
            cleanup["camera"] = await cleanupWithinTwoSeconds { done in
                DispatchQueue.global(qos: .userInitiated).async { camera.stopRunning(); done() }
            }
        }
        if let micSession {
            cleanup["microphone"] = await cleanupWithinTwoSeconds { done in
                DispatchQueue.global(qos: .userInitiated).async { micSession.stopRunning(); done() }
            }
        }
        if previewing { stream = nil; audioStream = nil; micSession = nil; emit(["event":"preview-stopped", "reason":reason, "cleanup":cleanup]); return }
        for o in observers { NotificationCenter.default.removeObserver(o) }; observers = []
        var cursorFile: String?, cursorError: String?
        // Cursor data is optional: a failure here must never lose the recorded media.
        if let cursorRecorder {
            do { try cursorRecorder.finish(directory: directory); cursorFile = "cursor.json" } catch { cursorError = error.localizedDescription }
        }
        let warnings = queue.sync { warningLog }
        let manifest: [String: Any] = ["stopReason": reason, "screenFPS": screenFPS, "startedHost": startedHost, "cursor": cursorFile ?? NSNull(), "cursorBaked": cursorBaked, "cursorSampleRateHz": cursorRecorder?.rate ?? 0, "cursorError": cursorError ?? NSNull(), "systemAudioError": systemAudioError ?? NSNull(), "warnings": warnings, "files": files, "width": origin.width, "height": origin.height, "cursorTimeOffset": startedHost - first, "clock": "host", "pauseCount": pauses.count + (pausedAt == nil ? 0 : 1), "pausedSeconds": pausedTotal, "startup": startupMarks, "cameraMirrored": camera?.outputs.first?.connection(with: .video)?.isVideoMirrored ?? false, "cleanup":cleanup, "finalizationMs":Int((now() - stopHost) * 1000), "timelineDuration":Int((end - first) * 1_000_000)]
        try JSONSerialization.data(withJSONObject: manifest, options: .prettyPrinted).write(to: directory.appendingPathComponent("capture.json"), options: .atomic)
        emit(["event": "stopped", "reason":reason, "files": files, "directory": directory.path, "cleanup":cleanup, "screenFPS": screenFPS, "cursor": cursorFile ?? NSNull(), "cursorBaked": cursorBaked, "cursorError": cursorError ?? NSNull(), "warnings": warnings]); stream = nil; audioStream = nil; micSession = nil
    }
}


/// `nami-capture ocr`: reads text in pictures with macOS Vision, on this Mac.
/// JSON lines in on stdin ({"id":1,"path":"/abs/frame.jpg"}); one answer per picture on stdout,
/// {"id":1,"lines":[{"text":"…","conf":0.9,"box":[x,y,w,h]}]} (fractions, top-left origin) or {"id":1,"error":"…"}.
/// Up to six pictures are read at once; answers can come back out of order. Exits after stdin closes.
func readTextLines() {
    let work = DispatchQueue(label: "nami.ocr", attributes: .concurrent)
    let slots = DispatchSemaphore(value: 6), group = DispatchGroup()
    while let line = readLine() {
        guard let data = line.data(using: .utf8), let c = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = c["id"], let file = c["path"] as? String else { continue }
        slots.wait(); group.enter()
        work.async {
            defer { slots.signal(); group.leave() }
            autoreleasepool {
                guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: file) as CFURL, nil),
                      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
                    emit(["id": id, "error": "Could not read the picture"]); return
                }
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                request.usesLanguageCorrection = true
                do { try VNImageRequestHandler(cgImage: image).perform([request]) }
                catch { emit(["id": id, "error": "Could not read text: \(error.localizedDescription)"]); return }
                let lines: [[String: Any]] = (request.results ?? []).compactMap { o in
                    guard let best = o.topCandidates(1).first else { return nil }
                    let b = o.boundingBox
                    return ["text": best.string, "conf": Double(best.confidence),
                            "box": [b.minX, 1 - b.maxY, b.width, b.height].map { (Double($0) * 10000).rounded() / 10000 }]
                }
                emit(["id": id, "lines": lines])
            }
        }
    }
    group.wait()
}

@available(macOS 15.0, *)
@MainActor func sourceList(requestScreen: Bool) async -> [String: Any] {
    var content: SCShareableContent?
    var desktopError: String?
    var denied = false
    if requestScreen || CGPreflightScreenCaptureAccess() {
        do { content = try await desktopSources(within: requestScreen ? 30 : 3) }
        catch { desktopError = screenMessage(error); denied = screenDenied(error) }
    }
    let displays = (content?.displays ?? []).map { display -> [String:Any] in
        let scale = Double(SCContentFilter(display: display, excludingWindows: []).pointPixelScale)
        let f = display.frame
        return ["id": Int(display.displayID), "name": "Display \(display.displayID)",
                "width": Int(f.width * scale), "height": Int(f.height * scale), "pixelScale":scale,
                "x": f.minX, "y": f.minY, "logicalWidth":f.width, "logicalHeight":f.height]
    }
    let stacking = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).enumerated().reduce(into: [Int: Int]()) { result, pair in if let id = pair.element[kCGWindowNumber as String] as? Int { result[id] = pair.offset } }
    let windows = (content?.windows ?? []).sorted { (stacking[Int($0.windowID)] ?? Int.max) < (stacking[Int($1.windowID)] ?? Int.max) }.filter { $0.windowLayer == 0 && $0.owningApplication != nil && !($0.title ?? "").isEmpty && $0.frame.width > 50 && $0.frame.height > 50 }.map { ["id": Int($0.windowID), "name": "\($0.owningApplication?.applicationName ?? "") · \($0.title ?? "Window")", "x": $0.frame.minX, "y": $0.frame.minY, "pid": Int($0.owningApplication?.processID ?? -1), "width": $0.frame.width, "height": $0.frame.height, "logicalWidth": $0.frame.width, "logicalHeight": $0.frame.height, "pixelScale": Double(SCContentFilter(desktopIndependentWindow: $0).pointPixelScale)] as [String: Any] }
    let cameras = AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices.map { ["id": $0.uniqueID, "name": $0.localizedName] }
    let microphones = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified).devices.map { ["id": $0.uniqueID, "name": $0.localizedName] }
    let applications = (content?.applications ?? []).filter { !$0.applicationName.isEmpty }.map { ["pid": Int($0.processID), "name": $0.applicationName, "bundleId": $0.bundleIdentifier] as [String: Any] }
    var result: [String: Any] = ["displays": displays, "windows": windows, "cameras": cameras, "microphones": microphones, "applications": applications]
    if denied { result["screenDenied"] = true }
    if let desktopError { result["desktopError"] = desktopError }
    return result
}

#if !CAPTURE_TIMING_TEST
@main struct Main {
 @MainActor static func main() async {
    let application = NSApplication.shared
    application.setActivationPolicy(.prohibited)
    if CommandLine.arguments.contains("ocr") { readTextLines(); return }
    guard #available(macOS 15.0, *) else { emit(["event": "error", "message": "NamiCut capture requires macOS 15 or newer"]); return }
    if CommandLine.arguments.contains("permissions") { emit(["screen": CGPreflightScreenCaptureAccess(), "camera": AVCaptureDevice.authorizationStatus(for: .video).rawValue, "microphone": AVCaptureDevice.authorizationStatus(for: .audio).rawValue]); return }
    if CommandLine.arguments.contains("sources") {
        emit(await sourceList(requestScreen: CommandLine.arguments.contains("--request-screen")))
        return
    }
    let recorder = Recorder()
    // Frame acknowledgements are read on their own thread, so preview frames keep flowing while `start` waits
    // (the 3-2-1); every other command runs here in order.
    let commands = AsyncStream<String> { continuation in
        recorder.finishCommands = { continuation.finish() }
        Thread {
            while let line = readLine() {
                if let data = line.data(using: .utf8), let c = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   c["action"] as? String == "previewAck" {
                    if let channel = c["channel"] as? String, let sequence = c["sequence"] as? Int {
                        recorder.acknowledgePreview(channel: channel, sequence: sequence)
                    }
                    continue
                }
                continuation.yield(line)
            }
            continuation.finish()
        }.start()
    }
    commandLoop: for await line in commands {
        if recorder.shouldFinish { break }
        do {
            guard let data = line.data(using: .utf8), let c = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            switch c["action"] as? String {
            case "start": try await recorder.start(c)
            case "sources" where recorder.previewing:
                emit(["event":"sources", "sources":await sourceList(requestScreen:false)])
            case "pause": recorder.pause()
            case "resume": recorder.resume()
            case "stop": break commandLoop
            default: emit(["event": "error", "message": "Unknown capture command"])
            }
        } catch {
            if !recorder.shouldFinish { emit(["event": "error", "message": screenMessage(error), "screenDenied":screenDenied(error)]) }
            break
        }
    }
    do { try await recorder.stop() }
    catch { emit(["event":"error", "message":"Could not finish saving. Files remain in the recordings folder. " + error.localizedDescription]) }
 }
}
#endif
