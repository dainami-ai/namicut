import Foundation
import AVFoundation

// Exercise the real writer with synthetic images, without opening any devices.
@main struct CaptureStartTest {
    @available(macOS 15.0, *)
    static func check(_ lag: Int, expectedStart: Int, withScreen: Bool = true, paused: Bool = false) async throws {
        let rec = Recorder()
        rec.startedHost = 22005.123456
        rec.armed = true
        let dir = URL(fileURLWithPath: CommandLine.arguments[1])
        func make(_ name: String) throws -> Sink {
            let url = dir.appendingPathComponent(UUID().uuidString + ".mov")
            let sink = try Sink(url: url, video: true, width: 128, height: 96)
            rec.sinks[name + ".mov"] = sink
            return sink
        }
        func frame(_ us: Int) -> CMSampleBuffer {
            var pixel: CVPixelBuffer?
            CVPixelBufferCreate(nil, 128, 96, kCVPixelFormatType_32BGRA, nil, &pixel)
            var fmt: CMVideoFormatDescription?
            CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pixel!, formatDescriptionOut: &fmt)
            let pts = CMTime(seconds: rec.startedHost + Double(us) / 1e6, preferredTimescale: 1_000_000_000)
            var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 30),
                                          presentationTimeStamp: pts, decodeTimeStamp: .invalid)
            var buf: CMSampleBuffer?
            CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pixel!, formatDescription: fmt!,
                                                     sampleTiming: &timing, sampleBufferOut: &buf)
            return buf!
        }
        let screen = withScreen ? try make("screen") : nil
        let camera = try make("camera")
        screen?.append(frame(0), offset: 0)
        rec.append(frame(-1000), name: "camera.mov")
        precondition(camera.first == nil)
        if paused { rec.pauses = [(rec.startedHost + 0.001, rec.startedHost + 0.021)] }
        for i in 0..<3 {
            let t = lag + 33333 * i
            rec.append(frame(t), name: "camera.mov")
            let actual = Int(((camera.lastPTS! - rec.startedHost) * 1e6).rounded())
            let expected = i == 0 ? expectedStart : t - (paused ? 20000 : 0)
            precondition(actual == expected, "Frame \(i) at \(actual) instead of \(expected) µs")
        }
        try await camera.finish()
        try await screen?.finish()
    }

    static func main() async throws {
        if #available(macOS 15.0, *) {
            for lag in [0, 30556, 61962, 110300, 287408, 400000] { try await check(lag, expectedStart: 0) }
            try await check(1_400_000, expectedStart: 1_400_000)
            try await check(287408, expectedStart: 0, withScreen: false)
            try await check(61962, expectedStart: 41962, paused: true)
        }
    }
}
