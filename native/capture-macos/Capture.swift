import Foundation
import AppKit
import ScreenCaptureKit
@preconcurrency import AVFoundation
import CoreMedia
import CoreImage

let outputLock = NSLock()
func emit(_ value: [String: Any]) { outputLock.lock(); defer { outputLock.unlock() }; if let data = try? JSONSerialization.data(withJSONObject: value), let s = String(data: data, encoding: .utf8) { print(s); fflush(stdout) } }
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
    let frameRate: Int32
    init(url: URL, video: Bool, width: Int = 0, height: Int = 0, fps: Int = 30) throws {
        frameRate = Int32(fps)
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
            if first == nil { first = pts }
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

@available(macOS 15.0, *)
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {
    let queue = DispatchQueue(label: "ai.nami.editor.capture", qos: .userInteractive)
    let previewQueue = DispatchQueue(label: "ai.nami.editor.preview", qos: .userInitiated)
    // Bound the entire native -> IPC -> decode path, independently per source.
    // A slow renderer never accumulates old frames or starves the other source.
    let previewLock = NSLock()
    var previewPending: [String: Int] = [:]
    var previewSequence = 0
    var screenFPS = 30
    func acknowledgePreview(channel: String, sequence: Int) {
        previewLock.lock(); defer { previewLock.unlock() }
        if previewPending[channel] == sequence { previewPending.removeValue(forKey: channel) }
    }
    var previewing = false
    let imageContext = CIContext()
    var lastPreview: [String: Double] = [:]
    func previewFrame(_ buffer: CMSampleBuffer, channel: String) {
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
                let scale = min(1.0, 1440.0 / max(image.extent.width, image.extent.height))
                let sized = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                guard let jpeg = imageContext.jpegRepresentation(of: sized,
                    colorSpace: CGColorSpaceCreateDeviceRGB(),
                    options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.82]) else {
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
        guard let format = CMSampleBufferGetFormatDescription(buffer), let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format) else { return }
        var size = 0
        CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(buffer, bufferListSizeNeededOut: &size, bufferListOut: nil, bufferListSize: 0, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
        guard size > 0 else { return }
        let memory = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { memory.deallocate() }
        let list = memory.bindMemory(to: AudioBufferList.self, capacity: 1)
        var block: CMBlockBuffer?
        guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(buffer, bufferListSizeNeededOut: nil, bufferListOut: list, bufferListSize: size, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: &block) == noErr else { return }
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
        emit(["event":"level", "channel":channel, "level": min(1, peak)])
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
            let keep = Int(floor((boundary - timestamp) * asbd.pointee.mSampleRate))
            if keep < count {
                guard keep > 0 else { return }
                var trimmed: CMSampleBuffer?
                guard CMSampleBufferCopySampleBufferForRange(allocator: kCFAllocatorDefault, sampleBuffer: buffer, sampleRange: CFRange(location: 0, length: keep), sampleBufferOut: &trimmed) == noErr, let trimmed else { return }
                sample = trimmed
            }
        }
        sink.append(sample, offset: offset)
    }
    var stream: SCStream?
    var audioStream: SCStream?
    var cameraClock: CMClock?
    var pauses: [(start: Double, end: Double)] = []
    var camera: AVCaptureSession?
    var sinks: [String: Sink] = [:]
    var directory = URL(fileURLWithPath: "/tmp")
    var pausedAt: Double?
    var pausedTotal = 0.0
    var stopping = false
    var stopRequested = false
    var stopBoundary: Double?
    var armed = false
    var timer: DispatchSourceTimer?
    var cursor: [[String: Double]] = []
    var origin: CGRect = .zero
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
        guard stream == nil else { throw CaptureError(message: "Already recording") }
        guard let out = c["directory"] as? String else { throw CaptureError(message: "Missing capture directory") }
        startupHost = now(); stage("Opening selected source")
        previewing = c["preview"] as? Bool ?? false
        if let requested = c["fps"] {
            guard let rate = requested as? NSNumber, CFGetTypeID(rate) != CFBooleanGetTypeID(),
                  [24.0, 30.0, 60.0].contains(rate.doubleValue) else {
                throw CaptureError(message: "Choose a screen recording frame rate of 24, 30 or 60 FPS")
            }
            screenFPS = rate.intValue
        }
        directory = URL(fileURLWithPath: out)
        if !previewing { try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let identifier = c["sourceId"] as? Int ?? 0
        let kind = c["kind"] as? String ?? "display"
        stage("Configuring capture streams")
        let filter: SCContentFilter
        var w = 0, h = 0
        if kind == "window" {
            guard let window = content.windows.first(where: { Int($0.windowID) == identifier }) else { throw CaptureError(message: "Selected window is no longer available") }
            filter = SCContentFilter(desktopIndependentWindow: window); origin = window.frame
            let scale = Double(filter.pointPixelScale)
            w = Int(window.frame.width * scale); h = Int(window.frame.height * scale)
        } else {
            guard let display = content.displays.first(where: { Int($0.displayID) == identifier }) else { throw CaptureError(message: "Selected display is no longer available") }
            filter = SCContentFilter(display: display, excludingWindows: content.windows.filter { Int($0.owningApplication?.processID ?? -1) == (c["excludePid"] as? Int ?? -2) })
            origin = display.frame; w = display.width; h = display.height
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
        config.queueDepth = previewing ? 3 : 6; config.showsCursor = true
        let systemAudio = c["systemAudio"] as? Bool ?? false
        config.capturesAudio = false // Audio has its own app filter, independent of the recorded window.
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48000; config.channelCount = 2
        config.captureMicrophone = c["microphone"] as? Bool ?? false
        if let id = c["microphoneId"] as? String, !id.isEmpty { config.microphoneCaptureDeviceID = id }
        if config.captureMicrophone { guard await AVCaptureDevice.requestAccess(for: .audio) else { throw CaptureError(message: "Microphone permission was denied") } }
        if !previewing { sinks["screen.mov"] = try Sink(url: directory.appendingPathComponent("screen.mov"), video: true, width: w, height: h, fps: screenFPS)
        if systemAudio { sinks["system-audio.m4a"] = try Sink(url: directory.appendingPathComponent("system-audio.m4a"), video: false) }
        if config.captureMicrophone { sinks["microphone.m4a"] = try Sink(url: directory.appendingPathComponent("microphone.m4a"), video: false) }
        }
        if let cameraId = c["cameraId"] as? String, !cameraId.isEmpty {
            stage("Opening camera")
            guard await AVCaptureDevice.requestAccess(for: .video) else { throw CaptureError(message: "Camera permission was denied") }
            guard let device = AVCaptureDevice(uniqueID: cameraId) else { throw CaptureError(message: "Camera unavailable") }
            let session = AVCaptureSession(); session.beginConfiguration(); session.sessionPreset = .hd1280x720
            let input = try AVCaptureDeviceInput(device: device)
            guard session.canAddInput(input) else { throw CaptureError(message: "Cannot open camera") }; session.addInput(input)
            let output = AVCaptureVideoDataOutput(); output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self, queue: queue)
            guard session.canAddOutput(output) else { throw CaptureError(message: "Cannot configure camera output") }; session.addOutput(output)
            if let connection = output.connection(with: .video), connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                connection.isVideoMirrored = c["cameraMirrored"] as? Bool ?? false
            }
            session.commitConfiguration()
            if !previewing { sinks["camera.mov"] = try Sink(url: directory.appendingPathComponent("camera.mov"), video: true, width: 1280, height: 720) }
            camera = session; cameraClock = session.synchronizationClock; stage("Starting camera"); session.startRunning(); cameraClock = session.synchronizationClock; stage("Camera ready")
        }
        let s = SCStream(filter: filter, configuration: config, delegate: self)
        try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        if systemAudio {
            guard let display = content.displays.first(where: { $0.frame.intersects(origin) }) ?? content.displays.first else { throw CaptureError(message: "No display available for system audio") }
            let audioFilter: SCContentFilter
            if let pid = c["systemAudioAppPid"] as? Int, pid > 0 {
                guard let app = content.applications.first(where: { Int($0.processID) == pid }) else { throw CaptureError(message: "Selected audio application is no longer running") }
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
            audioStream = audio
            stage("Starting system audio"); try await audio.startCapture(); stage("System audio ready")
        }
        if config.captureMicrophone { try s.addStreamOutput(self, type: .microphone, sampleHandlerQueue: queue) }
        stream = s; stage("Starting capture streams")
        try await s.startCapture()
        stage("Sources ready")
        let setupMs = Int((now() - startupHost) * 1000)
        if !previewing {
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
            guard !stopping, !stopRequested else { return false }
            startedHost = now(); armed = true
            return true
        }
        guard canArm else { throw CaptureError(message: "Capture stopped before recording started") }
        if previewing { emit(["event":"preview-ready", "width":w,"height":h, "fps":30, "screenFPS":screenFPS]); return }
        let t = DispatchSource.makeTimerSource(queue: queue); t.schedule(deadline: .now(), repeating: 1.0 / 30)
        t.setEventHandler { [weak self] in guard let self, self.pausedAt == nil, !self.stopping else { return }; if let p = CGEvent(source: nil)?.location { self.cursor.append(["time": self.now() - self.startedHost - self.pausedTotal, "x": (p.x - self.origin.minX) / self.origin.width, "y": (p.y - self.origin.minY) / self.origin.height]) } }
        timer = t; t.resume(); emit(["event": "recording", "width": w, "height": h, "startupMs": Int((now() - startupHost) * 1000), "setupMs": setupMs])
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard buffer.isValid, !stopping else { return }
        if type == .screen {
            if let a = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]], let status = a.first?[.status] as? Int, status != SCFrameStatus.complete.rawValue { return }
            if previewing { previewFrame(buffer, channel:"screen"); return }
            append(buffer, name: "screen.mov")
        } else if type == .audio { if previewing { previewLevel(buffer, channel: "system"); return }; append(buffer, name: "system-audio.m4a") }
        else if type == .microphone { if previewing { previewLevel(buffer, channel: "microphone"); return }; append(buffer, name: "microphone.m4a") }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard !stopping else { return }
        guard let sample = hostSample(buffer, clock: cameraClock) else { return }
        if previewing { previewFrame(sample, channel:"camera"); return }
        append(sample, name: "camera.mov")
    }
    func captureOutput(_ output: AVCaptureOutput, didDrop buffer: CMSampleBuffer, from connection: AVCaptureConnection) { sinks["camera.mov"]?.dropped += 1 }
    func stream(_ stream: SCStream, didStopWithError error: Error) { emit(["event": "error", "message": error.localizedDescription]); Task { try? await stop() } }
    func pause() { let boundary = now(); queue.sync { if pausedAt == nil { pausedAt = boundary } }; emit(["event": "paused"]) }
    func resume() { let boundary = now(); queue.sync { if let p = pausedAt { pauses.append((p, boundary)); pausedTotal += boundary - p; pausedAt = nil } }; emit(["event": "recording"]) }
    func stop() async throws {
        let shouldStop = queue.sync { () -> Bool in
            guard !stopRequested, stream != nil || audioStream != nil || !sinks.isEmpty else { return false }
            stopRequested = true; stopBoundary = pausedAt ?? now(); timer?.cancel()
            return true
        }
        guard shouldStop else { return }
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
                if let time = sink.first?.seconds { files.append(["name": name, "offset": Int((time - first) * 1_000_000), "frames": sink.frames, "dropped": sink.dropped, "appendFailures": sink.appendFailures, "maxGapSeconds": sink.maxGap, "maxDeliveryDelaySeconds": sink.maxDeliveryDelay, "audioRate":sink.audioRate, "audioSamples":sink.audioSamples, "insertedSilenceSamples":sink.insertedSilenceSamples, "trimmedOverlapSamples":sink.trimmedOverlapSamples]) }
            }
        }
        var cleanup: [String: Bool] = [:]
        if let stream { cleanup["screen"] = await cleanupWithinTwoSeconds { done in stream.stopCapture { _ in done() } } }
        if let audioStream { cleanup["systemAudio"] = await cleanupWithinTwoSeconds { done in audioStream.stopCapture { _ in done() } } }
        if let camera {
            cleanup["camera"] = await cleanupWithinTwoSeconds { done in
                DispatchQueue.global(qos: .userInitiated).async { camera.stopRunning(); done() }
            }
        }
        if previewing { stream = nil; audioStream = nil; emit(["event":"preview-stopped", "cleanup":cleanup]); return }
        let cursorData = try JSONSerialization.data(withJSONObject: cursor); try cursorData.write(to: directory.appendingPathComponent("cursor.json"), options: .atomic)
        let manifest: [String: Any] = ["screenFPS": screenFPS, "files": files, "width": origin.width, "height": origin.height, "cursorTimeOffset": startedHost - first, "clock": "host", "pauseCount": pauses.count + (pausedAt == nil ? 0 : 1), "pausedSeconds": pausedTotal, "startup": startupMarks, "cameraMirrored": camera?.outputs.first?.connection(with: .video)?.isVideoMirrored ?? false, "cleanup":cleanup, "finalizationMs":Int((now() - stopHost) * 1000), "timelineDuration":Int((end - first) * 1_000_000)]
        try JSONSerialization.data(withJSONObject: manifest, options: .prettyPrinted).write(to: directory.appendingPathComponent("capture.json"), options: .atomic)
        emit(["event": "stopped", "files": files, "directory": directory.path, "cleanup":cleanup]); stream = nil; audioStream = nil
    }
}

@main struct Main {
 @MainActor static func main() async {
    let application = NSApplication.shared
    application.setActivationPolicy(.prohibited)
    guard #available(macOS 15.0, *) else { emit(["event": "error", "message": "Nami Editor capture requires macOS 15 or newer"]); return }
    if CommandLine.arguments.contains("permissions") { emit(["screen": CGPreflightScreenCaptureAccess(), "camera": AVCaptureDevice.authorizationStatus(for: .video).rawValue, "microphone": AVCaptureDevice.authorizationStatus(for: .audio).rawValue]); return }
    if CommandLine.arguments.contains("sources") {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            let displays = content.displays.map { ["id": Int($0.displayID), "name": "Display \($0.displayID)", "width": $0.width, "height": $0.height, "x": $0.frame.minX, "y": $0.frame.minY, "logicalWidth": $0.frame.width, "logicalHeight": $0.frame.height] as [String: Any] }
            let stacking = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).enumerated().reduce(into: [Int: Int]()) { result, pair in if let id = pair.element[kCGWindowNumber as String] as? Int { result[id] = pair.offset } }
            let windows = content.windows.sorted { (stacking[Int($0.windowID)] ?? Int.max) < (stacking[Int($1.windowID)] ?? Int.max) }.filter { $0.windowLayer == 0 && $0.owningApplication != nil && !($0.title ?? "").isEmpty && $0.frame.width > 50 && $0.frame.height > 50 }.map { ["id": Int($0.windowID), "name": "\($0.owningApplication?.applicationName ?? "") · \($0.title ?? "Window")", "x": $0.frame.minX, "y": $0.frame.minY, "pid": Int($0.owningApplication?.processID ?? -1), "width": $0.frame.width, "height": $0.frame.height, "logicalWidth": $0.frame.width, "logicalHeight": $0.frame.height, "pixelScale": Double(SCContentFilter(desktopIndependentWindow: $0).pointPixelScale)] as [String: Any] }
            let cameras = AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices.map { ["id": $0.uniqueID, "name": $0.localizedName] }
            let microphones = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified).devices.map { ["id": $0.uniqueID, "name": $0.localizedName] }
            let applications = content.applications.filter { !$0.applicationName.isEmpty }.map { ["pid": Int($0.processID), "name": $0.applicationName, "bundleId": $0.bundleIdentifier] as [String: Any] }
            emit(["displays": displays, "windows": windows, "cameras": cameras, "microphones": microphones, "applications": applications])
        } catch { emit(["event": "error", "message": error.localizedDescription]) }
        return
    }
    let recorder = Recorder()
    while let line = readLine() {
        do {
            guard let data = line.data(using: .utf8), let c = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            switch c["action"] as? String {
            case "start": try await recorder.start(c)
            case "previewAck":
                if let channel = c["channel"] as? String, let sequence = c["sequence"] as? Int {
                    recorder.acknowledgePreview(channel: channel, sequence: sequence)
                }
            case "pause": recorder.pause()
            case "resume": recorder.resume()
            case "stop": try await recorder.stop(); return
            default: emit(["event": "error", "message": "Unknown capture command"])
            }
        } catch { emit(["event": "error", "message": error.localizedDescription]); try? await recorder.stop(); return }
    }
    try? await recorder.stop()
 }
}
