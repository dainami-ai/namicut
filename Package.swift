// swift-tools-version: 5.9
import PackageDescription

// CodeQL uses SwiftPM to build both native helpers for analysis.
// Desktop builds still use scripts/build-native.mjs for the packaged paths.
let package = Package(
    name: "NamiCutHelpers",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "NamiCapture", path: "native/capture-macos", sources: ["Capture.swift"]),
        .executableTarget(name: "NamiClone", path: "native/clone-macos", sources: ["Clone.swift"]),
    ]
)
