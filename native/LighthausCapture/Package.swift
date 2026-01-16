// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "LighthausCapture",
    platforms: [
        .macOS(.v12)  // Requires macOS 12.3+ for ScreenCaptureKit
    ],
    targets: [
        .executableTarget(
            name: "lighthaus-capture-stereo",
            path: ".",
            sources: ["main.swift"]
        )
    ]
)
