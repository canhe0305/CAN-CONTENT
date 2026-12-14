import CCanEngine
import Foundation
import CanContentKit

/// A shared Swift reference owns the opaque Rust workspace and serializes its lifetime.
final class NativeContentSession: @unchecked Sendable {
    private let lock = NSLock()
    private let workspace: URL
    private var handle: OpaquePointer?

    init(workspace: URL) { self.workspace = workspace }

    deinit { close() }

    func close() {
        lock.withLock {
            if let handle {
                can_content_workspace_close(handle)
                self.handle = nil
            }
        }
    }

    func request<T: Decodable>(_ object: [String: Any]) throws -> T {
        try lock.withLock {
            let opened: OpaquePointer
            if let handle {
                opened = handle
            } else {
                var fault: UnsafeMutablePointer<CChar>?
                guard let raw = workspace.path.withCString({ can_content_workspace_open($0, &fault) }) else {
                    if let fault {
                        let _: Empty = try Self.decode(fault)
                    }
                    throw DemoError.missingEngine
                }
                opened = raw
                handle = raw
            }
            let data = try JSONSerialization.data(withJSONObject: object)
            let result = data.withUnsafeBytes {
                can_content_workspace_request(opened, $0.bindMemory(to: UInt8.self).baseAddress, $0.count)
            }
            return try Self.decode(result)
        }
    }

    static func path<T: Decodable>(_ name: String, at location: URL, arguments: [String]) throws -> T {
        let data = try JSONSerialization.data(withJSONObject: [
            "operation": name, "path": location.path, "arguments": arguments
        ])
        let result = data.withUnsafeBytes {
            can_content_path_request($0.bindMemory(to: UInt8.self).baseAddress, $0.count)
        }
        return try decode(result)
    }

    private static func decode<T: Decodable>(_ pointer: UnsafeMutablePointer<CChar>?) throws -> T {
        guard let pointer else { throw DemoError.invalidResponse }
        defer { can_engine_free_string(pointer) }
        let report = try JSONDecoder().decode(Report<T>.self, from: Data(String(cString: pointer).utf8))
        if let error = report.error { throw DemoError.engine(code: error.code, message: error.message) }
        guard report.schemaVersion == 1, let data = report.data else { throw DemoError.invalidResponse }
        return data
    }

    private struct Empty: Decodable {}

    private struct Report<T: Decodable>: Decodable {
        let schemaVersion: Int
        let data: T?
        let error: Problem?

        struct Problem: Decodable {
            let code: String
            let message: String
        }
    }
}
