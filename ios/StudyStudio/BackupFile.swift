import SwiftUI
import UniformTypeIdentifiers

/// Files presents this copy to the user. The protected on-device store stays private.
struct BackupFile: FileDocument {
    // Read older indented exports up to the same UTF-8 limit as new files.
    static let limit = 32 * 1024 * 1024
    static var readableContentTypes: [UTType] { [.json] }
    let bytes: Data

    init(value: String) throws {
        guard !value.isEmpty else { throw StudyError.invalid }
        guard value.utf8.count <= Self.limit else { throw StudyError.backupTooLarge }
        bytes = Data(value.utf8)
    }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents, !data.isEmpty else { throw StudyError.unreadable }
        guard data.count <= Self.limit else { throw StudyError.backupTooLarge }
        bytes = data
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: bytes)
    }

    static func suggestedName(_ proposed: String?) -> String {
        let fallback = "Study Studio"
        guard let proposed, proposed.hasSuffix(".json") else { return fallback }
        let stem = String(proposed.dropLast(5))
        let permitted = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_"))
        guard !stem.trimmingCharacters(in: .whitespaces).isEmpty, stem.count <= 100,
              stem.unicodeScalars.allSatisfy(permitted.contains)
        else { return fallback }
        return stem
    }

    /// A file provider can block while retrieving an iCloud document. Read off the UI actor.
    static func load(_ url: URL) async throws -> String {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        var coordinationError: NSError?
        var output: Result<String, Error> = .failure(StudyError.unreadable)
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { source in
            output = Result { try boundedText(source) }
        }
        guard coordinationError == nil else { throw StudyError.unreadable }
        return try output.get()
    }

    static func boundedText(_ file: URL, limit: Int = BackupFile.limit) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var data = Data()
        while let block = try handle.read(upToCount: 65_536), !block.isEmpty {
            guard data.count + block.count <= limit else { throw StudyError.backupTooLarge }
            data.append(block)
        }
        guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { throw StudyError.unreadable }
        return text
    }
}
