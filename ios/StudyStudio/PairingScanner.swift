import AVFoundation
import SwiftUI
import Vision
import VisionKit

enum PairingScan {
    case cancelled, cameraDenied, unavailable, code(String)

    static func valid(_ payload: String) -> Bool {
        let alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
        return payload.utf8.count == 26 && payload.allSatisfy(alphabet.contains)
    }

    var response: [String: Any] {
        switch self {
        case .cancelled:
            return ["value": NSNull()]
        case .cameraDenied:
            return ["error": "camera_denied", "message": "Camera access is off. Enter the code manually or allow camera access in Settings."]
        case .unavailable:
            return ["error": "scanner_unavailable", "message": "Scanning is unavailable. Enter the pairing code from your other device."]
        case .code(let value):
            return ["value": value]
        }
    }
}

/// Mounted only after the user taps Scan in the pairing screen.
struct PairingScanner: View {
    @Environment(\.scenePhase) private var phase
    @State private var approved = false
    @State private var wrongCode = false
    let finish: (PairingScan) -> Void

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                if approved && phase == .active {
                    QRPreview(finish: finish, rejected: { wrongCode = true })
                } else {
                    ProgressView("Opening scanner…")
                }
            }
            .safeAreaInset(edge: .bottom) {
                Text(wrongCode
                    ? "That code isn’t for Study Studio. Try the code shown on your other device."
                    : "Point the camera at the pairing code in Study Studio on your other device.")
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding()
                    .background(.ultraThinMaterial)
            }
            .navigationTitle("Scan pairing code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { finish(.cancelled) }
                }
            }
        }
        .tint(.white)
        .preferredColorScheme(.dark)
        .onChange(of: phase) { _, new in
            if new == .background { finish(.cancelled) }
        }
        .task {
            guard DataScannerViewController.isSupported else { return finish(.unavailable) }
            let authorized: Bool
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .notDetermined: authorized = await AVCaptureDevice.requestAccess(for: .video)
            case .authorized: authorized = true
            default: authorized = false
            }
            guard !Task.isCancelled else { return }
            guard authorized else { return finish(.cameraDenied) }
            guard DataScannerViewController.isAvailable else { return finish(.unavailable) }
            approved = true
        }
    }
}

private struct QRPreview: UIViewControllerRepresentable {
    let finish: (PairingScan) -> Void
    let rejected: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let camera = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced, recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false, isHighlightingEnabled: true)
        let delegate = context.coordinator
        camera.delegate = delegate
        Task { @MainActor in
            guard !delegate.ended else { return }
            do { try camera.startScanning() }
            catch { delegate.end(camera, .unavailable) }
        }
        return camera
    }

    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}

    static func dismantleUIViewController(_ camera: DataScannerViewController, coordinator: Coordinator) {
        coordinator.ended = true
        camera.delegate = nil
        camera.stopScanning()
    }

    @MainActor
    final class Coordinator: DataScannerViewControllerDelegate {
        let parent: QRPreview
        var ended = false

        init(parent: QRPreview) { self.parent = parent }

        func dataScanner(_ camera: DataScannerViewController, didAdd added: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            inspect(allItems, in: camera)
        }

        func dataScanner(_ camera: DataScannerViewController, didUpdate updated: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            inspect(allItems, in: camera)
        }

        private func inspect(_ items: [RecognizedItem], in camera: DataScannerViewController) {
            guard !ended else { return }
            for item in items {
                guard case .barcode(let code) = item, let value = code.payloadStringValue else { continue }
                if PairingScan.valid(value) {
                    end(camera, .code(value))
                    return
                }
                parent.rejected()
            }
        }

        func dataScanner(_ camera: DataScannerViewController,
                         becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            end(camera, .unavailable)
        }

        func end(_ camera: DataScannerViewController, _ result: PairingScan) {
            guard !ended else { return }
            ended = true
            camera.stopScanning()
            parent.finish(result)
        }
    }
}
