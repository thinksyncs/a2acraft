import AppKit
import XCTest
import Vision

final class FirstLaunchTests: XCTestCase {
    @MainActor
    func testConnectOpensDefaultBrowser() throws {
        continueAfterFailure = false
        let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let control = directory.appendingPathComponent("fixture/control.json")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: control.path),
                          "The browser fixture runs only on a fresh GitHub-hosted Mac.")
        // This fixed fixture contains no OAuth state, code, account, or query string.
        let fixture = URL(string: "https://auth.openai.com/fixture-login")!
        let handler = try XCTUnwrap(NSWorkspace.shared.urlForApplication(toOpen: fixture),
                                    "macOS did not resolve a default HTTPS browser.")
        let browser = XCUIApplication(url: handler)
        let appURL = directory.appendingPathComponent("AppUnderTest.app").resolvingSymlinksInPath()
        let app = XCUIApplication(url: appURL)
        app.launchEnvironment["A2ACRAFT_FIXTURE_CONTROL"] = control.path
        app.launch()
        defer { app.terminate() }

        let webView = app.webViews
        let connect = webView.descendants(matching: .button).matching(
            NSPredicate(format: "label IN %@ OR title IN %@", ["Connect", "Connect →"], ["Connect", "Connect →"])
        ).firstMatch
        let usable = NSPredicate(format: "exists == YES AND enabled == YES")
        let ready = XCTNSPredicateExpectation(predicate: usable, object: connect)
        guard XCTWaiter.wait(for: [ready], timeout: 45) == .completed else {
            XCTFail("The fixture app did not enable Connect.")
            return
        }
        connect.click()
        try checkBrowserAddress(browser, fixture: fixture, action: "Connect")

        // Close only the verified synthetic tab. A second activation without opening the
        // fixture URL must not pass by reusing the browser's previous visible address.
        browser.typeKey("w", modifierFlags: .command)
        app.activate()
        let reopen = webView.descendants(matching: .link).matching(
            NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@",
                        "Continue sign-in in your browser", "Continue sign-in in your browser")
        ).firstMatch
        XCTAssertTrue(reopen.waitForExistence(timeout: 15), "The pending sign-in link did not appear.")
        reopen.click()
        try checkBrowserAddress(browser, fixture: fixture, action: "Continue")
    }

    @MainActor
    private func checkBrowserAddress(_ browser: XCUIApplication, fixture: URL, action: String) throws {
        // Do not launch/activate the browser here: the released app must bring it forward.
        XCTAssertTrue(browser.wait(for: .runningForeground, timeout: 25),
                      "\(action) did not bring the default HTTPS browser to the foreground.")
        browser.typeKey("l", modifierFlags: .command)
        let fields = browser.toolbars.descendants(matching: .any).matching(
            NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.textField.rawValue,
                        XCUIElement.ElementType.searchField.rawValue, XCUIElement.ElementType.comboBox.rawValue])
        )
        // Safari may omit https://. Read only the toolbar; never log its contents or
        // collect browser screenshots, web content, history, or clipboard data.
        let abbreviated = try XCTUnwrap(fixture.host) + fixture.path
        let deadline = Date(timeIntervalSinceNow: 10)
        repeat {
            for field in fields.allElementsBoundByIndex {
                if let address = field.value as? String, address == fixture.absoluteString || address == abbreviated {
                    return
                }
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.25))
        } while Date() < deadline
        XCTFail("\(action) did not deliver the synthetic host and path to the browser's address field.")
    }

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
        let connect = button(labels: ["Connect", "Connect →"])
        let offline = button(labels: ["Open offline", "接続せずに開く"])
        let usable = NSPredicate(format: "exists == YES AND enabled == YES")
        let connectReady = XCTNSPredicateExpectation(predicate: usable, object: connect)
        let offlineReady = XCTNSPredicateExpectation(predicate: usable, object: offline)

        guard XCTWaiter.wait(for: [connectReady, offlineReady], timeout: 60) == .completed else {
            let diagnostics = testDirectory.appendingPathComponent("hosted-diagnostics")
            if FileManager.default.fileExists(atPath: diagnostics.path) {
                reportFirstLaunchFailure(app, connect: connect, offline: offline)
            }
            XCTFail("Normal startup did not expose enabled Connect and Open offline buttons in the web view.")
            return
        }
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
                       "Open offline", "接続せずに開く", "Reconnect", "再接続", "準備中",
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
            let connectLabel = lines.contains { ["connect", "connect→"].contains(normalized($0)) }
            print("FIRST_LAUNCH windowOCR connectLabel=\(connectLabel) markers=[\(visual)]")
        } catch {
            print("FIRST_LAUNCH window OCR unavailable")
        }
    }
}
