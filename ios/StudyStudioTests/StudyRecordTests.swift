import XCTest
@testable import StudyStudio

final class StudyRecordTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    private var file: URL { folder.appending(path: "saved.plist") }

    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: folder.path) {
            try FileManager.default.removeItem(at: folder)
        }
    }

    func testRestartAndStaleSave() async throws {
        let record = StudyRecord(file: file)
        let initial = try await record.read()
        XCTAssertEqual(initial, .init(version: 0, value: nil))
        let text = #"{"draft":"¿Cómo estás? 🌴"}"#
        let revision = try await record.write(version: initial.version, value: text)
        XCTAssertEqual(revision, 1)
        let reopened = StudyRecord(file: file)
        let saved = try await reopened.read()
        XCTAssertEqual(saved, .init(version: revision, value: text))
        do {
            _ = try await reopened.write(version: 0, value: "{}")
            XCTFail("A stale revision replaced the saved record")
        } catch StudyError.conflict {}
        let checked = try await reopened.read()
        XCTAssertEqual(checked, saved)
    }

    func testRestoreKeepsRoomForBothLargeCopies() async throws {
        XCTAssertGreaterThan(StudyRecord.limit, 2 * BackupFile.limit)
        let record = StudyRecord(file: file)
        let one = String(repeating: "x", count: 17 * 1024 * 1024)
        let both = #"{"document":"\#(one)","previous":"\#(one)"}"#
        let version = try await record.write(version: 0, value: both)
        let reopened = try await StudyRecord(file: file).read()
        XCTAssertEqual(reopened.version, version)
        XCTAssertEqual(reopened.value, both)
    }

    func testConcurrentWritersMakeOneCommit() async throws {
        let record = StudyRecord(file: file)
        let successes = try await withThrowingTaskGroup(of: Int.self) { group in
            for id in 1...6 {
                group.addTask {
                    do {
                        return try await record.write(version: 0, value: "{\"id\":\(id)}")
                    } catch StudyError.conflict {
                        return 0
                    }
                }
            }
            var count = 0
            for try await result in group { count += result }
            return count
        }
        XCTAssertEqual(successes, 1)
        let stored = try await record.read()
        XCTAssertEqual(stored.version, 1)
    }

    func testCorruptionIsNeverReplacedByAnEmptyRecord() async throws {
        let record = StudyRecord(file: file)
        _ = try await record.write(version: 0, value: "{}")
        let malformed = Data("truncated".utf8)
        try malformed.write(to: file)
        do {
            _ = try await record.write(version: 0, value: "{}")
            XCTFail("A read failure must prevent writes")
        } catch {}
        XCTAssertEqual(try Data(contentsOf: file), malformed)
    }

    func testImportLimitUnicodeAndFilename() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let sample = "¿Cuánto cuesta?"
        XCTAssertEqual(BackupFile.limit, 32 * 1024 * 1024)
        let exported = try BackupFile(value: sample)
        try exported.bytes.write(to: file)
        XCTAssertEqual(try BackupFile.boundedText(file), sample)
        XCTAssertEqual(try BackupFile.boundedText(file, limit: exported.bytes.count), sample)
        XCTAssertThrowsError(try BackupFile.boundedText(file, limit: sample.count)) { error in
            XCTAssertEqual(error as? StudyError, .backupTooLarge)
        }
        try Data([0xFF, 0xFF]).write(to: file)
        XCTAssertThrowsError(try BackupFile.boundedText(file))
        XCTAssertEqual(BackupFile.suggestedName("Session 01.json"), "Session 01")
        XCTAssertEqual(BackupFile.suggestedName("../../escape.json"), "Study Studio")
        XCTAssertEqual(BackupFile.suggestedName("not-a-backup.pdf"), "Study Studio")
    }

    func testPrivatePairingRoundTripAndRemoval() async throws {
        let device = PairingStore(account: "test-\(UUID().uuidString)")
        let first = String(repeating: "a", count: 20)
        let second = String(repeating: "B2", count: 64)
        XCTAssertFalse(PairingStore.valid(String(repeating: "A", count: 19)))
        XCTAssertFalse(PairingStore.valid(String(repeating: "B", count: 129)))
        XCTAssertFalse(PairingStore.valid(first + "\n"))
        let empty = try await device.get()
        XCTAssertNil(empty)
        try await device.set(first)
        let readFirst = try await device.get()
        XCTAssertEqual(readFirst, first)
        try await device.set(second)
        let readSecond = try await device.get()
        XCTAssertEqual(readSecond, second)
        try await device.set(nil)
        try await device.set(nil)
        let final = try await device.get()
        XCTAssertNil(final)
    }

    func testScannerOnlyAcceptsRawStudioCodes() {
        let code = String(repeating: "A", count: 26)
        XCTAssertTrue(PairingScan.valid(code))
        for rejected in [String(code.dropLast()), code + "0", code.lowercased(),
                         "https://example.org/" + code, String(repeating: "I", count: 26), code + "\n"] {
            XCTAssertFalse(PairingScan.valid(rejected))
        }
        XCTAssertTrue(PairingScan.cancelled.response["value"] is NSNull)
        XCTAssertEqual(PairingScan.code(code).response["value"] as? String, code)
    }
}
