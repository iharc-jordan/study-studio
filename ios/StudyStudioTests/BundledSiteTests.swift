import UserNotifications
import WebKit
import XCTest
@testable import StudyStudio

final class BundledSiteTests: XCTestCase {
    func testOnlyBundledFilesAndSafeLinks() throws {
        let root = try XCTUnwrap(Bundle.main.resourceURL).appending(path: "web")
        let asset = try XCTUnwrap(BundledSite.asset(URL(string: "studio://local/core/engine.mjs?v=2#x")!, in: root))
        XCTAssertEqual(asset.type, "text/javascript; charset=utf-8")
        XCTAssertTrue(FileManager.default.fileExists(atPath: asset.file.path))
        XCTAssertTrue(BundledSite.isEntry(URL(string: "studio://local/#es")))
        XCTAssertTrue(BundledSite.isEntry(URL(string: "studio://local/index.html")))
        XCTAssertFalse(BundledSite.isEntry(URL(string: "studio://local/data/catalog.json")))
        for url in [
            "studio://local/../../settings.json", "studio://local/%2e%2e/hidden.json",
            "studio://local/core%2fsecret.js", "studio://local/.private.js", "studio://local/raw.swift",
            "studio://a@local/module.js", "studio://local:80/module.js", "studio://elsewhere/module.js",
            "https://local/module.js", "file:///private/file.txt"
        ] {
            XCTAssertNil(BundledSite.asset(try XCTUnwrap(URL(string: url)), in: root), url)
        }
        XCTAssertTrue(BundledSite.isReference(URL(string: "https://example.org/source")!))
        for url in ["http://example.org", "data:text/plain,hello", "https://name@example.org", "tel:000"] {
            XCTAssertFalse(BundledSite.isReference(try XCTUnwrap(URL(string: url))))
        }
    }

    func testMediaRanges() {
        XCTAssertEqual(BundledSite.byteRange("bytes=0-1", length: 20), 0..<2)
        XCTAssertEqual(BundledSite.byteRange("bytes=13-", length: 20), 13..<20)
        XCTAssertEqual(BundledSite.byteRange("bytes=-10", length: 20), 10..<20)
        XCTAssertEqual(BundledSite.byteRange("bytes=12-99", length: 20), 12..<20)
        for header in ["bytes=99-100", "bytes=5-1", "bytes=5--", "bytes=-0", "bytes=0-10,12-18", ""] {
            XCTAssertNil(BundledSite.byteRange(header, length: 20))
        }
    }

    @MainActor
    func testReminderInputValidation() async throws {
        XCTAssertNil(StudioController.integer(true))
        XCTAssertNil(StudioController.integer(3.5))
        XCTAssertEqual(StudioController.integer(0), 0)
        let request = try StudyReminder.request(hour: 19, minute: 15)
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        XCTAssertTrue(trigger.repeats)
        XCTAssertEqual(trigger.dateComponents.hour, 19)
        XCTAssertEqual(trigger.dateComponents.minute, 15)
        XCTAssertThrowsError(try StudyReminder.request(hour: 24, minute: 0))
        XCTAssertThrowsError(try StudyReminder.request(hour: 0, minute: -1))
    }

    /// Exercise a genuine WKWebView, with the production origin, CSP and bridge.
    @MainActor
    func testWebKitModulesDataBridgeAndWebCrypto() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let remote = SimulatedVault()
        let vault = StudyVault { request in try await remote.respond(to: request) }
        let controller = StudioController(record: StudyRecord(file: folder.appending(path: "test.plist")),
                                          pairing: PairingStore(account: UUID().uuidString), vault: vault)
        let browser = controller.makeBrowser()
        browser.frame = CGRect(x: 0, y: 0, width: 390, height: 760)
        for _ in 0..<250 {
            if controller.loading != .opening { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        // An empty, pre-navigation page has no trusted studio origin. If WebKit
        // failed to launch, report that error without running a bridge request.
        guard controller.loading == .ready else {
            return XCTFail("The bundled page did not load (\(controller.loading))")
        }
        let script = """
            const send = body => window.webkit.messageHandlers.studio.postMessage(body)
            const record = await send({action: 'read'})
            if (!Number.isInteger(record.version)) return 'read: ' + record.error
            const stale = await send({action:'write', version:-1, value:'{}'})
            if (stale.error !== 'revision_conflict') return 'stale write'
            const bad = await send({action:'unsupported'})
            if (bad.error !== 'invalid_request') return 'unexpected bridge behavior'
            const clearPairing = await send({action:'getPairing'})
            if (clearPairing.value !== null) return 'new install pairing'
            const invalid = await send({action:'setPairing',value:'too short'})
            if (invalid.error !== 'invalid_request') return 'invalid pairing'
            const model = await send({action:'tutorAvailable'})
            if (typeof model.available !== 'boolean') return 'model availability'
            const engine = await import('/core/engine.mjs')
            if (typeof engine.request !== 'function') return 'engine module'
            const response = await fetch('/data/catalog.json?test=1')
            const catalog = await response.json()
            if (!response.ok || Object.keys(catalog.lessons).length < 100) return 'catalog'
            if (!globalThis.crypto?.getRandomValues) return 'missing randomness'
            const vault = await import('/vault.mjs')
            const keys = await vault.keysFor(vault.newCode())
            const payload = await vault.seal(keys, {note:'studio'}, 1)
            const badTarget = await send({action:'vaultRequest',code,operation:'read',url:'https://example.invalid/'})
            if (badTarget.error !== 'invalid_request') return 'unscoped URL'
            const invalidPatch = await send({action:'vaultRequest',code,operation:'write',revision:1,payload:'{}'})
            if (invalidPatch.error !== 'invalid_request') return 'plaintext patch'
            const demo = await vault.keysFor(vault.displayCode(code).toLowerCase())
            if (demo.hash !== hash || Object.keys(demo).join() !== 'hash') return 'key derivation'
            const {Workspace} = await import('/store.mjs')
            const open = () => {
                let version = 0, value = null, pairing = null
                return new Workspace(catalog, {
                    read: async () => ({version,value}),
                    write: async (_,v) => {value=v; return ++version},
                    getPairing: async () => pairing,
                    setPairing: async v => {pairing=v}
                }, {auto:false}).init()
            }
            const first = await open()
            await first.connect(await first.previewPair(code))
            await first.api('note',{course:'es',kind:'Learning note',text:'¡Qué tal! 🦜'})
            const run = await first.api('begin',{unit:'ES01'})
            if (!run.id || !(await first.sync())) return 'first sync'
            const second = await open()
            await second.connect(await second.previewPair(code))
            if ((await second.api('state')).notes[0].text !== '¡Qué tal! 🦜') return 'second device read'
            const client = new vault.Vault(demo)
            if ((await client.read(1)).document) return 'unchanged record'
            try {
                await client.write(0, {note:'stale'})
                return 'stale write replaced progress'
            } catch (e) { if (e.code !== 'sync_conflict') return 'unexpected conflict' }
            return (await vault.unseal(keys, payload, 1)).note
            """
        // Select the callback explicitly. With a default nil handler the overload
        // can otherwise finish before the asynchronous JavaScript has run.
        let result: String = try await withCheckedThrowingContinuation { continuation in
            browser.callAsyncJavaScript(script, arguments: [
                "code": WebVaultFixture.code, "hash": WebVaultFixture.hash
            ], in: nil, in: .page) { reply in
                switch reply {
                case .success(let value):
                    continuation.resume(returning: value as? String ?? "missing bridge result")
                case .failure(let error):
                    continuation.resume(throwing: error)
                }
            }
        }
        XCTAssertEqual(result, "studio")
    }
}
