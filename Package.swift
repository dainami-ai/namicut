// swift-tools-version: 5.9
import PackageDescription

// Let SwiftPM tooling (including CodeQL autobuild) compile both native helpers.
// Desktop builds still use scripts/build-native.mjs for the packaged paths.
let package = Package(
    name: "NamiCutHelpers",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "NamiCapture", path: "native/capture-macos", sources: ["Capture.swift"]),
        .executableTarget(name: "NamiClone", path: "native/clone-macos", sources: ["Clone.swift"]),
    ]
)
