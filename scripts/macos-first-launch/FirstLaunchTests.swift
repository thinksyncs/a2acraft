import XCTest
import Vision

final class FirstLaunchTests: XCTestCase {
    @MainActor
    func testNormalLaunchShowsConnectionChoices() {
        continueAfterFailure = false
        let testDirectory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let bundle = testDirectory.appendingPathComponent("AppUnderTest.app").resolvingSymlinksInPath()
        let app = XCUIApplication(url: bundle)
        app.launch()
        defer { app.terminate() }

        let buttons = app.webViews.descendants(matching: .button)
        func button(labels: [String]) -> XCUIElement {
            buttons.matching(NSPredicate(format: "label IN %@ OR title IN %@ OR identifier IN %@",
                                         labels, labels, labels)).firstMatch
        }
        let connect = button(labels: ["Use Codex", "Codex を使う"])
        let offline = button(labels: ["Open locally (no AI usage)", "Open locally (no AI usage) →",
                                      "ローカルで開く（AI利用料なし）", "ローカルで開く（AI利用料なし） →"])
        let usable = NSPredicate(format: "exists == YES AND enabled == YES")
        let connectReady = XCTNSPredicateExpectation(predicate: usable, object: connect)
        let offlineReady = XCTNSPredicateExpectation(predicate: usable, object: offline)

        guard XCTWaiter.wait(for: [connectReady, offlineReady], timeout: 60) == .completed else {
            let diagnostics = testDirectory.appendingPathComponent("hosted-diagnostics")
            if FileManager.default.fileExists(atPath: diagnostics.path) {
                reportFirstLaunchFailure(app, connect: connect, offline: offline)
            }
            XCTFail("Normal startup did not expose enabled local and Codex choices in the web view.")
            return
        }
        connect.click()
        let enableCloud = button(labels: ["Enable Codex", "Codex を有効にする"])
        XCTAssertTrue(enableCloud.waitForExistence(timeout: 10), "Cloud execution must require its own choice.")
        let cancel = button(labels: ["Cancel", "キャンセル"])
        XCTAssertTrue(cancel.exists)
        cancel.click()
        XCTAssertTrue(offline.exists && offline.isEnabled, "Cancel must preserve the local entry point.")
    }

    @MainActor
    private func reportFirstLaunchFailure(_ app: XCUIApplication, connect: XCUIElement,
                                          offline: XCUIElement) {
        print("FIRST_LAUNCH appState=\(app.state.rawValue)")
        guard app.state == .runningForeground || app.state == .runningBackground else { return }
        func status(_ element: XCUIElement) -> String {
            guard element.exists else { return "absent" }
            return element.isEnabled ? "enabled" : "disabled"
        }
        // Emit only known UI/error markers; the raw accessibility tree can contain URLs and user text.
        let hierarchy = app.debugDescription
        let markers = ["Invalid desktop session", "Invalid host", "Invalid origin",
                       "Could not establish a private connection", "アプリ専用の接続を確認できませんでした",
                       "The app screen did not become ready", "アプリ画面の起動を確認できませんでした",
                       "A2ACraft could not start", "A2ACraft を起動できませんでした",
                       "Open locally (no AI usage)", "ローカルで開く（AI利用料なし）", "Use Codex", "Codex を使う", "Reconnect", "再接続", "準備中",
                       "LaunchRequested", "BootstrapNavigation", "BootstrapLoaded",
                       "AppNavigation", "AppDocumentLoaded", "RendererReady"]
        let matches = markers.filter { hierarchy.contains($0) }.joined(separator: " | ")
        print("FIRST_LAUNCH windows=\(app.windows.count) webViews=\(app.webViews.count) alerts=\(app.alerts.count) buttons=\(app.webViews.buttons.count) connect=\(status(connect)) offline=\(status(offline)) markers=[\(matches)]")
        let window = app.windows.firstMatch
        guard window.exists, !window.frame.isEmpty else { return }
        let png = window.screenshot().pngRepresentation
        let attachment = XCTAttachment(data: png, uniformTypeIdentifier: "public.png")
        attachment.name = "A2ACraftFirstLaunchWindow"
        attachment.lifetime = .keepAlways
        add(attachment)

        // Determine whether the controls are drawn even when WKWebView exposes no AX children.
        // Keep the accessibility assertion; visible text cannot establish that a button is enabled.
        let recognition = VNRecognizeTextRequest()
        recognition.recognitionLevel = .accurate
        recognition.recognitionLanguages = ["en-US", "ja-JP"]
        do {
            try VNImageRequestHandler(data: png, options: [:]).perform([recognition])
            let lines = (recognition.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            func normalized(_ text: String) -> String {
                text.lowercased().filter { !$0.isWhitespace }
            }
            let recognized = normalized(lines.joined())
            let visual = markers.filter { recognized.contains(normalized($0)) }.joined(separator: " | ")
            let connectLabel = lines.contains { ["usecodex", "codexを使う"].contains(normalized($0)) }
            print("FIRST_LAUNCH windowOCR connectLabel=\(connectLabel) markers=[\(visual)]")
        } catch {
            print("FIRST_LAUNCH window OCR unavailable")
        }
    }
}
