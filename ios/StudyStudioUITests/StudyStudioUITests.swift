import UniformTypeIdentifiers
import XCTest

final class StudyStudioUITests: XCTestCase {
    @MainActor
    private func capture(_ name: String) {
        // The accessibility tree can be ahead of the composited WebKit frame
        // during a cold launch. Wait for that frame before saving the image.
        if name != "Failure" {
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.8))
        }
        let image = XCUIScreen.main.screenshot().pngRepresentation
        let attachment = XCTAttachment(data: image, uniformTypeIdentifier: UTType.png.identifier)
        attachment.name = "\(name).png"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func check(_ success: Bool, _ message: String, file: StaticString = #filePath, line: UInt = #line) {
        if !success {
            capture("Failure")
            XCTFail(message, file: file, line: line)
        }
    }

    @MainActor
    private func editor(in page: XCUIElement) -> XCUIElement {
        // WebKit versions expose multiline editors as a text view or a text field.
        let fields = NSPredicate(format: "elementType == %d OR elementType == %d",
                                 Int32(XCUIElement.ElementType.textView.rawValue),
                                 Int32(XCUIElement.ElementType.textField.rawValue))
        return page.descendants(matching: .any).matching(fields).firstMatch
    }

    #if targetEnvironment(simulator)
    @MainActor
    func testPairingWithoutCamera() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["STUDIO_UI_TEST_ID"] = UUID().uuidString
        app.launch()

        let page = app.webViews.firstMatch
        let connect = page.buttons.matching(NSPredicate(
            format: "label CONTAINS[c] %@", "Connect your workspace")).firstMatch
        check(connect.waitForExistence(timeout: 40), "First launch did not offer pairing.")
        connect.tap()
        let scanner = page.buttons.matching(NSPredicate(
            format: "label CONTAINS[c] %@", "Scan QR code")).firstMatch
        check(scanner.waitForExistence(timeout: 10), "The pairing dialog did not open.")
        capture("Pairing")
        scanner.tap()
        let fallback = page.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS[c] %@", "Scanning is unavailable")).firstMatch
        check(fallback.waitForExistence(timeout: 8), "Missing guidance when the camera is unavailable.")
        let manual = editor(in: page)
        check(manual.waitForExistence(timeout: 8), "Manual pairing was unavailable.")
        manual.tap()
        // Only an incomplete, synthetic value is typed. No code is submitted.
        manual.typeText("ABC")
        check((manual.value as? String)?.uppercased() == "ABC", "Manual pairing input was lost.")
        let close = page.buttons.matching(NSPredicate(format: "label ==[c] %@", "Close")).firstMatch
        check(close.waitForExistence(timeout: 8), "No way to leave the pairing dialog.")
        close.tap()
        check(connect.waitForExistence(timeout: 10), "Canceling pairing should preserve the local home page.")
    }
    #endif

    @MainActor
    func testSpanishLessonAndBookmark() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["STUDIO_UI_TEST_ID"] = UUID().uuidString
        app.launch()

        let page = app.webViews.firstMatch
        check(page.waitForExistence(timeout: 35), "The bundled study page did not open.")
        let start = page.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Start lesson")).firstMatch
        check(start.waitForExistence(timeout: 30), "The home page did not offer a Spanish lesson.")
        capture("Today")
        if !start.isHittable { page.swipeUp() }
        start.tap()
        let prediction = page.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] %@", "Predict")).firstMatch
        check(prediction.waitForExistence(timeout: 10), "The lesson did not open at Predict.")
        let answer = editor(in: page)
        check(answer.waitForExistence(timeout: 10), "The prediction editor is missing.")
        capture("Lesson")
        answer.tap()
        answer.typeText("Agua")
        check((answer.value as? String)?.localizedCaseInsensitiveContains("agua") == true,
              "The keyboard did not enter the sample answer.")
        capture("Keyboard")
        let saved = page.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] %@", "Draft saved")).firstMatch
        check(saved.waitForExistence(timeout: 10), "The app did not report Draft saved.")
        app.terminate()

        app.launch()
        let resume = page.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Resume")).firstMatch
        check(resume.waitForExistence(timeout: 35), "The lesson did not offer Resume after relaunch.")
        capture("Resume")
        resume.tap()
        check(answer.waitForExistence(timeout: 10), "Resume did not reopen the prediction editor.")
        check((answer.value as? String)?.localizedCaseInsensitiveContains("agua") == true,
              "The saved draft did not survive app termination.")
    }
}
