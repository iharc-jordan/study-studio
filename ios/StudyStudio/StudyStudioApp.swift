import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
import WebKit

@main
struct StudyStudioApp: App {
    var body: some Scene {
        WindowGroup { StudyWindow() }
    }
}

private struct StudyWindow: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var controller = StudioController()

    var body: some View {
        ZStack {
            Color("Canvas").ignoresSafeArea()
            StudyBrowser(controller: controller)
                .accessibilityHidden(controller.loading != .ready || phase != .active)
            switch controller.loading {
            case .opening:
                Color("Canvas").ignoresSafeArea()
                ProgressView("Opening Study Studio…")
            case .failed:
                Color("Canvas").ignoresSafeArea()
                ContentUnavailableView {
                    Label("Study Studio paused", systemImage: "book.closed")
                } description: {
                    Text("Reopen the lessons on this device to continue from your last save.")
                } actions: {
                    Button("Reopen", action: controller.open).buttonStyle(.borderedProminent)
                }
            case .ready:
                EmptyView()
            }
            // Cover drafts and pairing codes before iOS takes an app-switcher snapshot.
            if phase != .active {
                Color("Canvas").ignoresSafeArea()
                Label("Study Studio", systemImage: "book.fill").font(.title2.bold())
            }
        }
        .preferredColorScheme(controller.theme)
        .tint(Color(red: 0.07, green: 0.34, blue: 0.30))
        .fileExporter(isPresented: $controller.exporting, document: controller.document, contentTypes: [.json],
                      defaultFilename: controller.filename, onCompletion: controller.exported,
                      onCancellation: controller.cancelledExport)
        .fileImporter(isPresented: $controller.importing, allowedContentTypes: [.json, .plainText],
                      allowsMultipleSelection: false, onCompletion: controller.imported,
                      onCancellation: controller.cancelledImport)
        .fullScreenCover(isPresented: $controller.scanning, onDismiss: { controller.finishScan(.cancelled) }) {
            PairingScanner(finish: controller.finishScan)
        }
        .onChange(of: phase) { old, new in
            if old == .active { controller.pause() }
            if new == .active { controller.resume() }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { event in
            let value = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            if value == AVAudioSession.InterruptionType.began.rawValue { controller.speaker.stop() }
        }
    }
}

private struct StudyBrowser: UIViewRepresentable {
    let controller: StudioController

    func makeUIView(context: Context) -> WKWebView {
        controller.makeBrowser()
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: ()) {
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.stopLoading()
    }
}
