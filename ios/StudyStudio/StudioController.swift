import CoreFoundation
import SwiftUI
import UIKit
import WebKit

typealias StudioReply = @MainActor ([String: Any]) -> Void

@MainActor
final class StudioController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    enum Loading { case opening, ready, failed }

    @Published private(set) var loading = Loading.opening
    @Published private(set) var theme: ColorScheme?
    @Published var exporting = false
    @Published var importing = false
    @Published var scanning = false
    private(set) var document: BackupFile?
    private(set) var filename = "Study Studio"
    private var fileReply: StudioReply?
    private var scanReply: StudioReply?
    private weak var browser: WKWebView?
    private let record: StudyRecord
    private let pairing: PairingStore
    private let vault: StudyVault
    private let reminder = StudyReminder()
    private let tutor = SpanishTutor()
    private var watchdog: Task<Void, Never>?
    let speaker = SpanishSpeaker()

    init(record: StudyRecord = .shared, pairing: PairingStore = .shared, vault: StudyVault = StudyVault()) {
        self.record = record
        self.pairing = pairing
        self.vault = vault
        super.init()
    }

    func makeBrowser() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.setURLSchemeHandler(BundledSiteHandler(), forURLScheme: "studio")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "studio")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsLinkPreview = false
        view.allowsBackForwardNavigationGestures = true
        view.isOpaque = false
        view.backgroundColor = UIColor(named: "Canvas")
        view.scrollView.backgroundColor = UIColor(named: "Canvas")
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.keyboardDismissMode = .interactive
        browser = view
        speaker.onStart = { [weak view] in
            view?.evaluateJavaScript("window.dispatchEvent(new Event('studio-speech-start'))", completionHandler: nil)
        }
        open()
        return view
    }

    func open() {
        if loading != .opening { loading = .opening }
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(25))
            guard !Task.isCancelled, let self, self.loading == .opening else { return }
            self.loading = .failed
        }
        browser?.load(URLRequest(url: BundledSite.start, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func pause() {
        speaker.stop()
        tutor.cancel()
        browser?.evaluateJavaScript("window.dispatchEvent(new Event('studio-pause'))", completionHandler: nil)
    }

    func resume() {
        browser?.evaluateJavaScript("window.dispatchEvent(new Event('studio-resume'))", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == true, BundledSite.isEntry(url) {
            decisionHandler(.allow)
            return
        }
        let external = action.navigationType == .linkActivated && action.sourceFrame.isMainFrame
            && BundledSite.isEntry(webView.url) && BundledSite.isReference(url)
        decisionHandler(.cancel)
        if external { UIApplication.shared.open(url) }
    }

    // Camera access is scoped to the native pairing scanner. Web content never
    // gets a live microphone or camera stream.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        watchdog?.cancel()
        loading = .ready
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if loading == .opening, (error as NSError).code != NSURLErrorCancelled { loading = .failed }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if loading == .opening, (error as NSError).code != NSURLErrorCancelled { loading = .failed }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        speaker.stop()
        tutor.cancel()
        finishScan(.cancelled)
        watchdog?.cancel()
        loading = .failed
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.name == "studio", message.frameInfo.isMainFrame,
              message.webView === browser, BundledSite.isEntry(browser?.url),
              origin.protocol == BundledSite.start.scheme, origin.host == BundledSite.start.host,
              let body = message.body as? [String: Any], let action = body["action"] as? String else {
            replyHandler(StudyError.invalid.response, nil)
            return
        }
        Task {
            do {
                try await handle(action, body: body) { result in replyHandler(result, nil) }
            } catch let failure as StudyError {
                replyHandler(failure.response, nil)
            } catch {
                replyHandler(StudyError.storage.response, nil)
            }
        }
    }

    private func handle(_ action: String, body: [String: Any], reply: @escaping StudioReply) async throws {
        switch action {
        case "read":
            let snapshot = try await record.read()
            let value: Any = snapshot.value.map { $0 as Any } ?? NSNull()
            reply(["version": snapshot.version, "value": value])
        case "write":
            guard let version = Self.integer(body["version"]), let value = body["value"] as? String else {
                throw StudyError.invalid
            }
            let newVersion = try await record.write(version: version, value: value)
            reply(["version": newVersion])
        case "getPairing":
            let saved = try await pairing.get()
            let value: Any = saved.map { $0 as Any } ?? NSNull()
            reply(["value": value])
        case "vaultKeys":
            guard body.count == 2, let code = body["code"] as? String else { throw StudyError.invalid }
            reply(["hash": try VaultKeys(code: code).hash])
        case "vaultSeal":
            guard body.count == 4, let code = body["code"] as? String, let value = body["value"] as? String,
                  let revision = Self.integer(body["revision"]) else { throw StudyError.invalid }
            let payload = try await vault.seal(code: code, value: value, revision: revision)
            reply(["payload": payload])
        case "vaultUnseal":
            guard body.count == 4, let code = body["code"] as? String, let payload = body["payload"] as? String,
                  let revision = Self.integer(body["revision"]) else { throw StudyError.invalid }
            let value = try await vault.unseal(code: code, payload: payload, revision: revision)
            reply(["value": value])
        case "vaultRequest":
            guard let code = body["code"] as? String else { throw StudyError.invalid }
            let operation: VaultOperation
            switch body["operation"] as? String {
            case "status" where body.count == 3: operation = .status
            case "read" where body.count == 3: operation = .read
            case "write" where body.count == 5:
                guard let revision = Self.integer(body["revision"]), let payload = body["payload"] as? String
                else { throw StudyError.invalid }
                operation = .write(revision: revision, payload: payload)
            default: throw StudyError.invalid
            }
            do {
                let rows = try await vault.send(operation, code: code)
                reply(["rows": rows.map(\.response)])
            } catch StudyError.invalid {
                throw StudyError.invalid
            } catch {
                reply(["error": "network", "message": "Sync is unavailable. Your work stays on this device."])
            }
        case "scanPairing":
            guard fileReply == nil, scanReply == nil, UIApplication.shared.applicationState == .active else {
                throw StudyError.busy
            }
            #if targetEnvironment(simulator)
            reply(PairingScan.unavailable.response)
            #else
            browser?.endEditing(true)
            scanReply = reply
            scanning = true
            #endif
        case "setPairing":
            if body["value"] is NSNull {
                try await pairing.set(nil)
            } else if let value = body["value"] as? String {
                try await pairing.set(value)
            } else {
                throw StudyError.invalid
            }
            reply(["ok": true])
        case "theme":
            switch body["value"] as? String {
            case "light": theme = .light
            case "dark": theme = .dark
            case "system": theme = nil
            default: throw StudyError.invalid
            }
            reply(["ok": true])
        case "export":
            guard fileReply == nil, scanReply == nil else { throw StudyError.busy }
            guard let value = body["value"] as? String else { throw StudyError.invalid }
            document = try BackupFile(value: value)
            filename = BackupFile.suggestedName(body["filename"] as? String)
            fileReply = reply
            exporting = true
        case "import":
            guard fileReply == nil, scanReply == nil else { throw StudyError.busy }
            fileReply = reply
            importing = true
        case "speak":
            guard let text = body["text"] as? String else { throw StudyError.invalid }
            try speaker.speak(text: text, rate: body["rate"] as? Double ?? 1.0, reply: reply)
        case "stop":
            speaker.stop()
            reply(["stopped": true])
        case "tutorAvailable":
            reply(tutor.status)
        case "tutor":
            guard UIApplication.shared.applicationState == .active else { throw StudyError.tutorCancelled }
            try tutor.start(body, reply: reply)
        case "cancelTutor":
            tutor.cancel()
            reply(["ok": true])
        case "haptic":
            switch body["kind"] as? String {
            case "selection": UISelectionFeedbackGenerator().selectionChanged()
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            default: throw StudyError.invalid
            }
            reply(["ok": true])
        case "getReminder":
            reply(await reminder.current())
        case "setReminder":
            guard let flag = body["enabled"] as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID() else {
                throw StudyError.invalid
            }
            let hour = Self.integer(body["hour"]) ?? -1
            let minute = Self.integer(body["minute"]) ?? -1
            reply(try await reminder.set(enabled: flag.boolValue, hour: hour, minute: minute))
        default:
            throw StudyError.invalid
        }
    }

    static func integer(_ input: Any?) -> Int? {
        guard let number = input as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        return Int(exactly: number.doubleValue)
    }

    func finishScan(_ result: PairingScan) {
        guard let complete = scanReply else { return }
        scanReply = nil
        scanning = false
        complete(result.response)
    }

    private func finishFile(_ result: [String: Any]) {
        let complete = fileReply
        fileReply = nil
        document = nil
        complete?(result)
    }

    func cancelledExport() { finishFile(["saved": false]) }
    func cancelledImport() { finishFile(["value": NSNull()]) }

    func exported(_ result: Result<URL, Error>) {
        switch result {
        case .success: finishFile(["saved": true])
        case .failure: finishFile(StudyError.storage.response)
        }
    }

    func imported(_ result: Result<[URL], Error>) {
        guard case let .success(files) = result, files.count == 1, let url = files.first else {
            finishFile(StudyError.unreadable.response)
            return
        }
        Task {
            do {
                let value = try await BackupFile.load(url)
                finishFile(["value": value])
            } catch let error as StudyError {
                finishFile(error.response)
            } catch {
                finishFile(StudyError.unreadable.response)
            }
        }
    }
}
