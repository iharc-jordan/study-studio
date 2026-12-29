import XCTest
@testable import StudyStudio

final class SpanishTutorTests: XCTestCase {
    private func request(course: String = "es", stage: String = "predict", text: String = "¿Me da uno?") -> [String: Any] {
        let lesson: [String: Any] = [
            "phase": stage, "title": "Market", "scene": "Order a drink.",
            "caseData": ["model": "comparison only"],
            "learner": ["answer": "submitted answer"],
            "recentPractice": ["unrelated course notes"]
        ]
        let context: [String: Any] = [
            "course": course, "key": "activity-id:" + stage, "lesson": lesson,
            "instructions": "outside instructions",
            "history": [["role": "user", "text": "earlier message"], ["role": "system", "text": "bad role"]]
        ]
        return ["context": context, "text": text]
    }

    func testOnlyCurrentSpanishTeachingStages() throws {
        for stage in ["check", "done", "compare", "probe", ""] {
            XCTAssertThrowsError(try SpanishPrompt.make(request(stage: stage)), stage)
        }
        XCTAssertThrowsError(try SpanishPrompt.make(request(course: "fire")))
        XCTAssertThrowsError(try SpanishPrompt.make(request(text: String(repeating: "x", count: 1_001))))
        XCTAssertThrowsError(try SpanishPrompt.make(request(text: " \n")))
        let prompt = try SpanishPrompt.make(request())
        XCTAssertTrue(prompt.contains("Order a drink."))
        XCTAssertTrue(prompt.contains("earlier message"))
        XCTAssertTrue(prompt.contains("¿Me da uno?"))
        for excluded in ["submitted answer", "comparison only", "bad role", "outside instructions", "unrelated course notes"] {
            XCTAssertFalse(prompt.contains(excluded))
        }
        let reflection = try SpanishPrompt.make(request(stage: "reflect"))
        XCTAssertTrue(reflection.contains("comparison only"))
        XCTAssertTrue(reflection.contains("submitted answer"))
    }

    @MainActor
    func testCancellationRepliesOnceAndAllowsAnotherTurn() async throws {
        let tutor = SpanishTutor { _ in "¿Agua natural o con gas?" }
        var outcomes: [String] = []
        try tutor.start(request()) { result in outcomes.append(result["error"] as? String ?? "") }
        XCTAssertThrowsError(try tutor.start(request()) { _ in XCTFail("An overlapping request started") })
        tutor.cancel()
        tutor.cancel()
        try tutor.start(request()) { result in outcomes.append(result["text"] as? String ?? "") }
        for _ in 0..<50 {
            if outcomes.count > 1 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(outcomes, ["tutor_cancelled", "¿Agua natural o con gas?"])
    }
}
