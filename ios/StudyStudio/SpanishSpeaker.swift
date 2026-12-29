import AVFoundation
import Foundation

/// One utterance at a time. Each synthesizer owns a single utterance so late
/// delegate callbacks from an interrupted clip cannot complete the next clip.
@MainActor
final class SpanishSpeaker: NSObject, AVSpeechSynthesizerDelegate {
    private var active: AVSpeechSynthesizer?
    private var reply: StudioReply?
    private var didStart = false
    private var timeout: Task<Void, Never>?
    var onStart: (() -> Void)?

    func speak(text: String, rate: Double, reply: @escaping StudioReply) throws {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.count <= 1_500, rate.isFinite else { throw StudyError.invalid }
        guard let voice = AVSpeechSynthesisVoice(language: "es-MX"),
              voice.language.lowercased().hasPrefix("es") else { throw StudyError.audioFailed }
        stop()
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try audio.setActive(true)
        } catch {
            throw StudyError.audioFailed
        }

        let clip = AVSpeechUtterance(string: text)
        clip.voice = voice
        clip.rate = AVSpeechUtteranceDefaultSpeechRate * Float(min(1.2, max(0.8, rate))) * 0.90
        let synth = AVSpeechSynthesizer()
        synth.delegate = self
        active = synth
        self.reply = reply
        didStart = false
        setTimeout(seconds: 12)
        synth.speak(clip)
    }

    func stop() {
        finish(["spoken": false, "cancelled": true])
    }

    private func setTimeout(seconds: Int) {
        timeout?.cancel()
        timeout = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(seconds))
                self?.finish(StudyError.audioFailed.response)
            } catch { /* cancellation is normal after playback */ }
        }
    }

    private func finish(_ result: [String: Any]) {
        guard let synth = active else { return }
        active = nil
        synth.delegate = nil
        timeout?.cancel()
        timeout = nil
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        let complete = reply
        reply = nil
        complete?(result)
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            guard let self, self.active === synthesizer else { return }
            self.didStart = true
            self.setTimeout(seconds: 180)
            self.onStart?()
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            guard let self, self.active === synthesizer else { return }
            guard self.didStart else {
                self.finish(StudyError.audioFailed.response)
                return
            }
            self.finish(["spoken": true, "cancelled": false])
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            guard let self, self.active === synthesizer else { return }
            self.stop()
        }
    }
}
