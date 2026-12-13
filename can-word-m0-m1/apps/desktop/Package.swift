// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CanWord",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "CanContentWorkspace", dependencies: ["CCanEngine"], path: "Sources/CanContent"),
        .target(
            name: "CCanEngine",
            path: "Sources/CCanEngine",
            publicHeadersPath: "include"
        ),
        // CAN CONTENT: a small app of its own on the content workspace.
        .executableTarget(
            name: "CanContent",
            dependencies: ["CanContentWorkspace"],
            path: "Sources/CanContentApp",
            linkerSettings: [
                .unsafeFlags(["-L../../target/release", "-lcan_engine_ffi", "-Xlinker", "-dead_strip"])
            ]
        ),
        .executableTarget(
            name: "CanWord",
            dependencies: ["CCanEngine", "CanContentWorkspace"],
            linkerSettings: [
                .unsafeFlags(["-L../../target/release", "-lcan_engine_ffi", "-Xlinker", "-dead_strip"])
            ]
        )
    ]
)
