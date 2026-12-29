import Foundation

enum StudyError: Error, Equatable {
    case conflict, invalid, tooLarge, backupTooLarge, storage, unreadable, busy, notificationsDisabled, audioFailed
    case tutorUnavailable, tutorFailed, tutorCancelled

    var response: [String: String] {
        switch self {
        case .conflict:
            return ["error": "revision_conflict", "message": "Another save finished first. Reopen the latest version."]
        case .invalid:
            return ["error": "invalid_request", "message": "Check the selection and try again."]
        case .tooLarge:
            return ["error": "too_large", "message": "This record is too large to save. Your previous copy is intact."]
        case .backupTooLarge:
            return ["error": "too_large", "message": "Backups can be up to 32 MiB."]
        case .storage:
            return ["error": "storage_unavailable", "message": "Unlock the device and check available storage before retrying."]
        case .unreadable:
            return ["error": "file_unavailable", "message": "Choose a readable Study Studio JSON file."]
        case .busy:
            return ["error": "busy", "message": "Finish the current action first."]
        case .notificationsDisabled:
            return ["error": "permission_denied", "message": "Allow notifications for Study Studio in Settings to receive reminders."]
        case .audioFailed:
            return ["error": "speech_unavailable", "message": "Check your audio output and Spanish voice in Settings, then try again."]
        case .tutorUnavailable:
            return ["error": "tutor_unavailable", "message": "The on-device model is unavailable. You can keep practising with the lesson."]
        case .tutorFailed:
            return ["error": "tutor_failed", "message": "The tutor couldn’t answer that. Try a shorter question about this Spanish lesson."]
        case .tutorCancelled:
            return ["error": "tutor_cancelled", "message": "The tutor stopped. You can ask again when you’re ready."]
        }
    }
}

/// The revision and UTF-8 record commit together, even across a process restart.
actor StudyRecord {
    static let shared: StudyRecord = {
        #if DEBUG && targetEnvironment(simulator)
        if let name = ProcessInfo.processInfo.environment["STUDIO_UI_TEST_ID"],
           let id = UUID(uuidString: name) {
            return StudyRecord(file: URL.temporaryDirectory.appending(path: "\(id.uuidString)/record.plist"))
        }
        #endif
        return StudyRecord(file: URL.applicationSupportDirectory.appending(path: "StudyStudio/record.plist"))
    }()
    // An atomic save can contain two complete backups after a transfer.
    // Reserve a further MiB for settings, revision and sync metadata.
    static let limit = 2 * BackupFile.limit + 1024 * 1024

    struct Snapshot: Codable, Equatable {
        let version: Int
        let value: String?
    }

    private let file: URL

    init(file: URL) {
        self.file = file
    }

    func read() throws -> Snapshot {
        let bytes: Data
        do {
            bytes = try Data(contentsOf: file, options: .mappedIfSafe)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            return Snapshot(version: 0, value: nil)
        }
        // A corrupt or locked file must never be treated as a fresh installation.
        let snapshot = try PropertyListDecoder().decode(Snapshot.self, from: bytes)
        guard snapshot.version > 0, snapshot.version <= 9_007_199_254_740_991,
              let value = snapshot.value, !value.isEmpty
        else { throw StudyError.storage }
        return snapshot
    }

    func write(version: Int, value: String) throws -> Int {
        guard version == (try read()).version else { throw StudyError.conflict }
        guard version < 9_007_199_254_740_991, !value.isEmpty else { throw StudyError.invalid }
        guard value.utf8.count <= Self.limit else { throw StudyError.tooLarge }
        let snapshot = Snapshot(version: version + 1, value: value)
        let encoder = PropertyListEncoder()
        encoder.outputFormat = .binary
        let bytes = try encoder.encode(snapshot)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try bytes.write(to: file, options: [.atomic, .completeFileProtection])
        return snapshot.version
    }
}
