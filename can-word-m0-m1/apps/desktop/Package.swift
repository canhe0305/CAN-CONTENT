// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CanWord",
    platforms: [.macOS(.v14)],
    targets: [
        // CAN CONTENT in modules, each depending only on those below it:
        // Kit (the look) ← Core (the paper and its slides) ← Word, Slides ← Workspace (the app's window).
        .target(name: "CanContentKit", path: "Sources/CanContent/Kit"),
        .target(name: "CanContentCore", dependencies: ["CCanEngine", "CanContentKit"], path: "Sources/CanContent/Core"),
        .target(name: "CanContentWord", dependencies: ["CanContentKit", "CanContentCore"], path: "Sources/CanContent/Word"),
        .target(name: "CanContentSlides", dependencies: ["CanContentKit", "CanContentCore"], path: "Sources/CanContent/Slides"),
        .target(name: "CanContentWorkspace",
                dependencies: ["CCanEngine", "CanContentKit", "CanContentCore", "CanContentWord", "CanContentSlides"],
                path: "Sources/CanContent/App"),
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
            dependencies: ["CCanEngine", "CanContentCore", "CanContentWorkspace"],
            linkerSettings: [
                .unsafeFlags(["-L../../target/release", "-lcan_engine_ffi", "-Xlinker", "-dead_strip"])
            ]
        )
    ]
)
