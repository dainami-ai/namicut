// nami-window: finds, moves and watches another app's window so NamiCut can sit beside an agent.
// JSON lines in on stdin ({"id":1,"cmd":"front"}), JSON lines out on stdout ({"id":1,"ok":true,...}).
// Watched windows also emit {"event":"moved","pid":…,"frame":{…}} lines without an id.
// Coordinates are global points with the origin at the top-left of the main display (same as Electron).
import AppKit
import ApplicationServices
import Darwin

let outputLock = NSLock()
func emit(_ value: [String: Any]) {
    outputLock.lock(); defer { outputLock.unlock() }
    if let data = try? JSONSerialization.data(withJSONObject: value), let s = String(data: data, encoding: .utf8) {
        print(s); fflush(stdout)
    }
}

struct Failure: Error { let message: String; let code: String }

func frameDict(_ r: CGRect) -> [String: Any] {
    ["x": Double(r.origin.x), "y": Double(r.origin.y), "w": Double(r.size.width), "h": Double(r.size.height)]
}

func appInfo(_ app: NSRunningApplication) -> [String: Any] {
    ["pid": Int(app.processIdentifier), "name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? ""]
}

/// Parent pid of a process, or nil when it cannot be read.
func parentPid(_ pid: pid_t) -> pid_t? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
    let ppid = info.kp_eproc.e_ppid
    return ppid > 0 ? ppid : nil
}

/// Walks up from a process (for example the agent's connector) to the first regular app: Terminal,
/// the Codex app, Cloudroom… Returns the chain it walked so callers can explain a miss.
func appForPid(_ start: pid_t) -> (NSRunningApplication?, [Int]) {
    var pid: pid_t? = start
    var chain: [Int] = []
    while let p = pid, p > 1, chain.count < 64 {
        chain.append(Int(p))
        if let app = NSRunningApplication(processIdentifier: p), app.activationPolicy == .regular { return (app, chain) }
        pid = parentPid(p)
    }
    return (nil, chain)
}

/// On-screen normal windows of an app, front to back (no Accessibility or Screen Recording needed).
func cgWindows(_ pid: pid_t) -> [[String: Any]] {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
    return list.compactMap { w in
        guard (w[kCGWindowOwnerPID as String] as? Int) == Int(pid), (w[kCGWindowLayer as String] as? Int) == 0,
              let b = w[kCGWindowBounds as String] as? [String: Double] else { return nil }
        let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
        if r.width < 80 || r.height < 60 { return nil }
        return ["windowId": w[kCGWindowNumber as String] as? Int ?? 0, "frame": frameDict(r)]
    }
}

func axValue<T>(_ element: AXUIElement, _ attr: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attr as CFString, &value) == .success else { return nil }
    return value as? T
}

func axFrame(_ w: AXUIElement) -> CGRect? {
    var p = CGPoint.zero, s = CGSize.zero
    guard let pv: AXValue = axValue(w, kAXPositionAttribute), let sv: AXValue = axValue(w, kAXSizeAttribute),
          AXValueGetValue(pv, .cgPoint, &p), AXValueGetValue(sv, .cgSize, &s) else { return nil }
    return CGRect(origin: p, size: s)
}

/// The window an app is focused on, else its main window, else its first standard window.
func axWindow(_ pid: pid_t) throws -> AXUIElement {
    guard AXIsProcessTrusted() else { throw Failure(message: "macOS has not allowed NamiCut to move other apps' windows.", code: "not-trusted") }
    let app = AXUIElementCreateApplication(pid)
    for attr in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
        if let w: AXUIElement = axValue(app, attr), (axValue(w, kAXMinimizedAttribute) as Bool?) != true { return w }
    }
    if let all: [AXUIElement] = axValue(app, kAXWindowsAttribute),
       let w = all.first(where: { (axValue($0, kAXSubroleAttribute) as String?) == (kAXStandardWindowSubrole as String) }) { return w }
    throw Failure(message: "That app has no window open.", code: "no-window")
}

func isFullScreen(_ w: AXUIElement) -> Bool { (axValue(w, "AXFullScreen") as Bool?) == true }

func setFrame(_ w: AXUIElement, _ r: CGRect) throws -> CGRect {
    if isFullScreen(w) { throw Failure(message: "That window is full screen.", code: "full-screen") }
    var size = r.size, origin = r.origin
    guard let sv = AXValueCreate(.cgSize, &size), let pv = AXValueCreate(.cgPoint, &origin) else { throw Failure(message: "Bad frame", code: "bad-frame") }
    // Size, then position, then size again: some apps clamp size to the screen they are on before moving.
    AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, sv)
    let moved = AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, pv)
    AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, sv)
    if moved != .success { throw Failure(message: "macOS refused to move that window (\(moved.rawValue)).", code: "refused") }
    return axFrame(w) ?? r
}

// Watching: one observer per watched app; moved/resized events for its focused window.
var observers: [pid_t: AXObserver] = [:]
let observerCallback: AXObserverCallback = { _, element, notification, refcon in
    let pid = pid_t(Int(bitPattern: refcon))
    var frame: [String: Any] = [:]
    if let r = axFrame(element) { frame = frameDict(r) }
    emit(["event": (notification as String) == (kAXWindowMovedNotification as String) ? "moved" : "resized", "pid": Int(pid), "frame": frame])
}

func watch(_ pid: pid_t) throws {
    unwatch(pid)
    let w = try axWindow(pid)
    var observer: AXObserver?
    guard AXObserverCreate(pid, observerCallback, &observer) == .success, let obs = observer else { throw Failure(message: "Could not watch that window.", code: "observe") }
    let ref = UnsafeMutableRawPointer(bitPattern: Int(pid))
    AXObserverAddNotification(obs, w, kAXWindowMovedNotification as CFString, ref)
    AXObserverAddNotification(obs, w, kAXWindowResizedNotification as CFString, ref)
    CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
    observers[pid] = obs
}

func unwatch(_ pid: pid_t) {
    if let obs = observers.removeValue(forKey: pid) {
        CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
    }
}

func handle(_ req: [String: Any]) throws -> [String: Any] {
    let pid = pid_t((req["pid"] as? Int) ?? 0)
    switch req["cmd"] as? String ?? "" {
    case "trusted":
        if (req["prompt"] as? Bool) == true {
            let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
            return ["trusted": AXIsProcessTrustedWithOptions([key: true] as CFDictionary)]
        }
        return ["trusted": AXIsProcessTrusted()]
    case "front":
        guard let app = NSWorkspace.shared.frontmostApplication else { throw Failure(message: "No app is in front.", code: "no-app") }
        var out = appInfo(app)
        out["windows"] = cgWindows(app.processIdentifier)
        return out
    case "appForPid":
        let (app, chain) = appForPid(pid)
        var out: [String: Any] = ["chain": chain]
        if let app = app { out.merge(appInfo(app)) { a, _ in a }; out["windows"] = cgWindows(app.processIdentifier) }
        return out
    case "window":
        let w = try axWindow(pid)
        return ["frame": axFrame(w).map(frameDict) ?? [:], "fullScreen": isFullScreen(w), "title": (axValue(w, kAXTitleAttribute) as String?) ?? ""]
    case "move":
        let r = CGRect(x: req["x"] as? Double ?? 0, y: req["y"] as? Double ?? 0, width: req["w"] as? Double ?? 0, height: req["h"] as? Double ?? 0)
        guard r.width >= 200, r.height >= 150 else { throw Failure(message: "Frame too small", code: "bad-frame") }
        return ["frame": frameDict(try setFrame(try axWindow(pid), r))]
    case "activate":
        guard let app = NSRunningApplication(processIdentifier: pid) else { throw Failure(message: "That app is not running.", code: "no-app") }
        return ["activated": app.activate()]
    case "watch":
        try watch(pid); return ["watching": Int(pid)]
    case "unwatch":
        unwatch(pid); return ["watching": false]
    case "ping":
        return ["pong": true]
    default:
        throw Failure(message: "Unknown command", code: "unknown")
    }
}

@main
struct NamiWindow {
    static func main() {
        // stdin is read on a background thread; every command runs on the main thread, where the
        // run loop also delivers window-moved notifications.
        Thread.detachNewThread {
            while let line = readLine() {
                guard let data = line.data(using: .utf8),
                      let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }
                DispatchQueue.main.async {
                    var out: [String: Any]
                    do { out = try handle(req); out["ok"] = true }
                    catch let f as Failure { out = ["ok": false, "error": f.message, "code": f.code] }
                    catch { out = ["ok": false, "error": "\(error)", "code": "error"] }
                    if let id = req["id"] { out["id"] = id }
                    emit(out)
                }
            }
            // NamiCut closed our stdin: finish the commands already queued, then quit with it.
            DispatchQueue.main.async { exit(0) }
        }
        _ = NSApplication.shared // AX observers and NSWorkspace need an app object; no Dock icon (not activated).
        CFRunLoopRun()
    }
}
