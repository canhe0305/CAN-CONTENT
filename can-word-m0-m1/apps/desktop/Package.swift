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
        .executableTarget(
            name: "CanWord",
            dependencies: ["CCanEngine", "CanContentWorkspace"],
            linkerSettings: [
                .unsafeFlags(["-L../../target/release", "-lcan_engine_ffi", "-Xlinker", "-dead_strip"])
            ]
        )
    ]
)
