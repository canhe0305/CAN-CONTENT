import Foundation
import CanContentKit

public struct ManagedLayout: Decodable, Sendable {
    public let landscape: Bool?
    public let pageWidthPt: Double?
    public let pageHeightPt: Double?
    public let marginLeftPt: Double?
    public let marginRightPt: Double?
    public let marginTopPt: Double?
    public let marginBottomPt: Double?
    public let headerText: String?
    public let footerText: String?
    public let differentFirstPage: Bool?
    public let docGridLinePitchPt: Double?
}

/// The temporary directory holds render resources only. All saves use an expected content revision.
public final class ManagedProjection: Sendable {
    public let branch: String
    public let revision: String
    public let markdownURL: URL
    public let title: String
    public let layout: ManagedLayout?
    package let workspace: URL
    private let engine: ContentEngine
    private let staging: URL

    init(engine: ContentEngine, branch: String, checkout: ProjectionReport, staging: URL) {
        self.engine = engine
        workspace = engine.workspace
        self.branch = branch
        revision = checkout.revision.id
        markdownURL = URL(fileURLWithPath: checkout.markdown_path)
        title = checkout.managed?.original_name ?? branch
        layout = checkout.managed?.layout
        self.staging = staging
    }

    deinit { try? FileManager.default.removeItem(at: staging) }

    public func commit(markdown: String, expected: String) throws -> String {
        try engine.commitProjection(branch: branch, revision: expected, markdown: markdown,
                                    root: markdownURL.deletingLastPathComponent()).id
    }

    public func exportMarkdown(revision: String, to destination: URL) throws {
        let text = try engine.snapshot(revision: revision).text
        try Data(text.utf8).write(to: destination, options: .withoutOverwriting)
    }

    #if DEBUG
    public func currentMarkdown() throws -> String {
        try engine.inspect(branch: branch).snapshot.text
    }
    #endif

    public func exportDOCX(revision: String, to destination: URL) throws {
        try engine.exportDOCX(revision: revision, to: destination)
    }
}

struct ProjectionReport: Decodable {
    let revision: Revision
    let markdown_path: String
    let managed: Origin?

    struct Origin: Decodable {
        let original_name: String
        let layout: ManagedLayout?
    }
}
