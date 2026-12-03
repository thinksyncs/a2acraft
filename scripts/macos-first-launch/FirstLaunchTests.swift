import AppKit
import XCTest
import Vision

final class FirstLaunchTests: XCTestCase {
    private let exploreLabels = ["Explore the island", "島を歩く"]
    private let localModeLabels = ["Local mode · No AI fees", "ローカルモード · AI利用料なし"]

    @MainActor
    private func control(_ type: XCUIElement.ElementType, in app: XCUIApplication,
                         labels: [String], arrow: String? = nil) -> XCUIElement {
        // Different WebKit versions may include the trailing decorative arrow in the AX title.
        let names = labels + (arrow.map { suffix in labels.map { "\($0) \(suffix)" } } ?? [])
        return app.webViews.descendants(matching: type).matching(
            NSPredicate(format: "label IN %@ OR title IN %@ OR identifier IN %@", names, names, names)
        ).firstMatch
    }

    @MainActor
    private func localModeIndicator(in app: XCUIApplication) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(
            NSPredicate(format: "label IN %@ OR title IN %@ OR value IN %@", localModeLabels, localModeLabels, localModeLabels)
        ).firstMatch
    }

    @MainActor
    private func launchFixture(protocolLog: URL? = nil) throws -> XCUIApplication {
        let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let fixtureControl = directory.appendingPathComponent("fixture/control.json")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: fixtureControl.path),
                          "The browser fixture runs only on a fresh GitHub-hosted Mac.")
        let appURL = directory.appendingPathComponent("AppUnderTest.app").resolvingSymlinksInPath()
        let app = XCUIApplication(url: appURL)
        app.launchEnvironment["A2ACRAFT_FIXTURE_CONTROL"] = fixtureControl.path
        if let protocolLog { app.launchEnvironment["A2ACRAFT_FIXTURE_LOG"] = protocolLog.path }
        app.launch()
        return app
    }

    @MainActor
    func testSettingsOffersCloudConsent() throws {
        continueAfterFailure = false
        let log = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data().write(to: log, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: log) }
        let app = try launchFixture(protocolLog: log)
        defer { app.terminate() }
        // WKWebView may expose the chat's dialog opener as a pop-up button.
        let menu = control(.any, in: app, labels: ["Open all features"])
        XCTAssertTrue(menu.waitForExistence(timeout: 45), "The initial chat did not expose its features menu.")
        menu.click()
        let settings = app.webViews.descendants(matching: .button).matching(
            NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@", "Connection settings", "Connection settings")
        ).firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 10), "The menu did not expose Connection settings.")
        settings.click()
        let connect = control(.button, in: app, labels: ["Connect to Codex"])
        XCTAssertTrue(connect.waitForExistence(timeout: 10), "Settings did not expose the optional Codex connection.")
        let web = app.webViews.firstMatch
        let viewport = app.windows.firstMatch.frame.intersection(web.frame)
        let center = CGPoint(x: connect.frame.midX, y: connect.frame.midY)
        if !viewport.isEmpty, !viewport.insetBy(dx: 0, dy: viewport.height * 0.15).contains(center) {
            web.scroll(byDeltaX: 0, deltaY: viewport.midY - center.y)
        }
        let usable = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES")
        let ready = XCTNSPredicateExpectation(predicate: usable, object: connect)
        guard XCTWaiter.wait(for: [ready], timeout: 10) == .completed else {
            reportConsentState(app, stage: "settings readiness", source: connect)
            XCTFail("Connect to Codex was not enabled and hittable.")
            return
        }
        connect.click()
        let accept = app.buttons["Enable Codex"]
        let cancel = app.buttons["Cancel"]
        let window = app.windows.firstMatch
        let usedPointer: Bool
        if accept.waitForExistence(timeout: 12) {
            XCTAssertTrue(accept.isEnabled && accept.isHittable && cancel.exists && cancel.isEnabled && cancel.isHittable)
            cancel.click()
            usedPointer = false
        } else {
            guard ProcessInfo.processInfo.operatingSystemVersion.majorVersion == 26, !cancel.exists,
                  app.state == .runningForeground, window.exists,
                  let coordinate = try visualCancel(in: window, web: web) else {
                reportConsentState(app, stage: "settings", source: connect)
                XCTFail("Settings did not expose identifiable consent and cancel controls.")
                return
            }
            coordinate.click()
            usedPointer = true
        }
        let settingsReady = XCTNSPredicateExpectation(predicate: usable, object: connect)
        XCTAssertEqual(XCTWaiter.wait(for: [settingsReady], timeout: 10), .completed,
                       "Cancelling cloud access did not restore the settings control.")
        let localMode = localModeIndicator(in: app)
        XCTAssertTrue(localMode.waitForExistence(timeout: 5), "Cancelling cloud access must preserve local mode.")
        XCTAssertEqual(app.state, .runningForeground)
        XCTAssertFalse(accept.exists || cancel.exists)
        XCTAssertFalse(control(.link, in: app, labels: ["Reopen browser"], arrow: "↗").exists)
        if usedPointer {
            let remaining = try consentText(in: window)
            XCTAssertNil(remaining["Enable Codex?"], "The consent dialog is still visible.")
            XCTAssertNil(remaining["Enable Codex"], "The consent action is still visible.")
        }
        let requests = try String(contentsOf: log, encoding: .utf8).split(whereSeparator: \.isNewline)
        for line in requests {
            let message = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any]
            XCTAssertFalse(message?["method"] as? String == "account/login/start", "Cancellation started a sign-in.")
        }
        print(usedPointer ? "CLOUD_CONSENT cancellation=visible-pointer axControls=absent" : "CLOUD_CONSENT cancellation=accessibility")
    }

    @MainActor
    private func visualCancel(in window: XCUIElement, web: XCUIElement) throws -> XCUICoordinate? {
        let frame = window.frame
        let text = try consentText(in: window)
        guard let titles = text["Enable Codex?"], titles.count == 1,
              let accepts = text["Enable Codex"], accepts.count == 1,
              let cancels = text["Cancel"], cancels.count == 1 else { return nil }
        let cancel = cancels[0], accept = accepts[0]
        // Vision uses bottom-left normalized coordinates. XCTest's window offset starts at the top left.
        guard frame == window.frame, !frame.isEmpty, cancel.maxX < accept.minX,
              titles[0].midY > max(accept.midY, cancel.midY) else { return nil }
        let offset = CGVector(dx: cancel.midX, dy: 1 - cancel.midY)
        let coordinate = window.coordinate(withNormalizedOffset: offset)
        let label = CGRect(x: frame.minX + cancel.minX * frame.width, y: frame.minY + (1 - cancel.maxY) * frame.height,
                           width: cancel.width * frame.width, height: cancel.height * frame.height)
        guard label.contains(coordinate.screenPoint), web.frame.intersection(frame).contains(coordinate.screenPoint) else { return nil }
        return coordinate
    }

    @MainActor
    private func consentText(in window: XCUIElement) throws -> [String: [CGRect]] {
        let screenshot = window.screenshot()
        let size = screenshot.image.size, frame = window.frame
        guard !frame.isEmpty, size.width > 0, size.height > 0,
              abs((size.width / size.height) / (frame.width / frame.height) - 1) < 0.02 else {
            throw NSError(domain: "FirstLaunchTests.ConsentWindow", code: 1)
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["en-US"]
        try VNImageRequestHandler(data: screenshot.pngRepresentation, options: [:]).perform([request])
        let unit = CGRect(x: 0, y: 0, width: 1, height: 1)
        var text: [String: [CGRect]] = [:]
        for observation in request.results ?? [] {
            let box = observation.boundingBox
            guard let line = observation.topCandidates(1).first?.string,
                  ["Enable Codex?", "Enable Codex", "Cancel"].contains(line), !box.isEmpty, unit.contains(box) else { continue }
            text[line, default: []].append(box)
        }
        return text
    }

    @MainActor
    func testConnectOpensDefaultBrowser() throws {
        continueAfterFailure = false
        let log = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data().write(to: log, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: log) }
        let app = try launchFixture(protocolLog: log)
        defer { app.terminate() }
        // This fixed fixture contains no OAuth state, code, account, or query string.
        let fixture = URL(string: "https://auth.openai.com/fixture-login")!
        let handler = try XCTUnwrap(NSWorkspace.shared.urlForApplication(toOpen: fixture),
                                    "macOS did not resolve a default HTTPS browser.")
        let browser = XCUIApplication(url: handler)
        let composer = control(.textView, in: app, labels: ["Message"])
        let chatLogin = control(.button, in: app, labels: ["Sign in with ChatGPT"])
        XCTAssertTrue(composer.waitForExistence(timeout: 45) && composer.isHittable, "The initial chat composer did not appear.")
        XCTAssertTrue(chatLogin.waitForExistence(timeout: 10) && chatLogin.isHittable, "The initial chat did not expose optional ChatGPT sign-in.")
        chatLogin.click()
        guard let enableCloud = waitForConsent(app, stage: "chat", source: chatLogin) else { return }
        let beforeConsent = try Data(contentsOf: log)
        XCTAssertTrue(beforeConsent.isEmpty, "The Codex CLI started before the user enabled cloud execution.")
        enableCloud.click()
        try checkBrowserAddress(browser, fixture: fixture, action: "Sign in with ChatGPT")

        // Close only the verified synthetic tab. A second activation without opening the
        // fixture URL must not pass by reusing the browser's previous visible address.
        browser.typeKey("w", modifierFlags: .command)
        app.activate()
        let reopen = control(.link, in: app, labels: ["Reopen browser"], arrow: "↗")
        XCTAssertTrue(reopen.waitForExistence(timeout: 15), "The pending sign-in link did not appear.")
        reopen.click()
        try checkBrowserAddress(browser, fixture: fixture, action: "Reopen browser")

        browser.typeKey("w", modifierFlags: .command)
        app.activate()
        let help = control(.any, in: app, labels: ["Browser didn’t open?"])
        let safariButton = control(.button, in: app, labels: ["Open in Safari"])
        XCTAssertTrue(help.waitForExistence(timeout: 15), "The browser troubleshooting disclosure did not appear.")
        XCTAssertFalse(safariButton.exists, "Browser troubleshooting should be collapsed initially.")
        help.click()
        XCTAssertTrue(safariButton.waitForExistence(timeout: 10), "Expanding browser help did not expose Open in Safari.")
        safariButton.click()
        let safari = XCUIApplication(bundleIdentifier: "com.apple.Safari")
        try checkBrowserAddress(safari, fixture: fixture, action: "Open in Safari")
    }

    @MainActor
    private func waitForConsent(_ app: XCUIApplication, stage: String, source: XCUIElement) -> XCUIElement? {
        // WebKit can expose a modal in the application accessibility tree outside its triggering web view.
        let accept = app.buttons["Enable Codex"]
        guard accept.waitForExistence(timeout: 12), accept.isEnabled, accept.isHittable else {
            reportConsentState(app, stage: stage, source: source)
            XCTFail("The \(stage) sign-in action did not expose an actionable Enable Codex confirmation.")
            return nil
        }
        return accept
    }

    @MainActor
    private func reportConsentState(_ app: XCUIApplication, stage: String, source: XCUIElement) {
        func state(_ element: XCUIElement) -> String {
            guard element.exists else { return "absent" }
            return "enabled=\(element.isEnabled),hittable=\(element.isHittable),frame=\(element.frame)"
        }
        let web = app.webViews.firstMatch
        let window = app.windows.firstMatch
        let local = app.staticTexts["Local mode · No AI fees"].exists
        let pending = control(.link, in: app, labels: ["Reopen browser"], arrow: "↗").exists
        print("CLOUD_CONSENT stage=\(stage) source=\(state(source)) window=\(window.frame) web=\(web.frame) local=\(local) pending=\(pending)")
        print("CLOUD_CONSENT acceptApp=\(state(app.buttons["Enable Codex"])) acceptWeb=\(state(web.buttons["Enable Codex"])) cancel=\(state(app.buttons["Cancel"])) dialogs=\(app.dialogs.count)")
        // Compare the drawn dialog to AX only in the dedicated fixture's foreground app window.
        guard app.state == .runningForeground, window.exists, !window.frame.isEmpty else { return }
        do {
            let lines = try consentText(in: window).keys
            print("CLOUD_CONSENT visualTitle=\(lines.contains("Enable Codex?")) visualAccept=\(lines.contains("Enable Codex")) visualCancel=\(lines.contains("Cancel"))")
        } catch {
            print("CLOUD_CONSENT fixture window OCR unavailable")
        }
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
    func testNormalLaunchOpensLocalWorkChat() {
        continueAfterFailure = false
        let testDirectory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let bundle = testDirectory.appendingPathComponent("AppUnderTest.app").resolvingSymlinksInPath()
        let app = XCUIApplication(url: bundle)
        app.launch()
        defer { app.terminate() }

        // No preliminary click, login, or submitted work is needed to start typing locally.
        let composer = control(.textView, in: app, labels: ["Message", "メッセージ"])
        let localSend = control(.button, in: app, labels: ["Send on this device", "この端末で送信"])
        let usable = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES")
        let composerReady = XCTNSPredicateExpectation(predicate: usable, object: composer)
        let sendVisible = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == YES"), object: localSend)
        guard XCTWaiter.wait(for: [composerReady, sendVisible], timeout: 60) == .completed else {
            let diagnostics = testDirectory.appendingPathComponent("hosted-diagnostics")
            if FileManager.default.fileExists(atPath: diagnostics.path) {
                reportFirstLaunchFailure(app, composer: composer, localSend: localSend)
            }
            XCTFail("The fresh app did not open a writable local work chat.")
            return
        }
        let transcripts = app.webViews.descendants(matching: .any).matching(
            NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@ OR label ENDSWITH %@ OR title ENDSWITH %@",
                        "Conversation history for ", "Conversation history for ", "の会話履歴", "の会話履歴")
        )
        XCTAssertEqual(transcripts.count, 1, "The fresh chat should display one conversation history.")
        let draft = "Local draft"
        composer.click()
        composer.typeText(draft)
        XCTAssertEqual(composer.value as? String, draft)
        composer.typeKey("a", modifierFlags: .command)
        composer.typeKey(XCUIKeyboardKey.delete.rawValue, modifierFlags: [])

        let map = control(.any, in: app, labels: ["⌖ Town map", "⌖ 街マップ"])
        XCTAssertTrue(map.waitForExistence(timeout: 10), "The chat did not expose the map tab.")
        map.click()
        let explore = control(.button, in: app, labels: exploreLabels)
        XCTAssertTrue(explore.waitForExistence(timeout: 15) && explore.isHittable,
                      "The map tab did not open the usable village.")
        XCTAssertTrue(localModeIndicator(in: app).exists, "Visiting the village must preserve local mode.")
        explore.click()
        XCTAssertFalse(explore.exists, "The village did not respond to Explore the island.")
    }

    @MainActor
    private func reportFirstLaunchFailure(_ app: XCUIApplication, composer: XCUIElement, localSend: XCUIElement) {
        print("FIRST_LAUNCH stage=localWorkChat appState=\(app.state.rawValue)")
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
                       "Open locally (no AI fees)", "ローカルで開く（AI利用料なし）", "Sign in with ChatGPT", "ChatGPTでログイン", "準備中",
                       "Message", "メッセージ", "Send on this device", "この端末で送信", "Town map", "街マップ",
                       "LaunchRequested", "BootstrapNavigation", "BootstrapLoaded",
                       "AppNavigation", "AppDocumentLoaded", "RendererReady"] + localModeLabels + exploreLabels
        let matches = markers.filter { hierarchy.contains($0) }.joined(separator: " | ")
        print("FIRST_LAUNCH windows=\(app.windows.count) webViews=\(app.webViews.count) alerts=\(app.alerts.count) buttons=\(app.webViews.buttons.count) composer=\(status(composer)) localSend=\(status(localSend)) markers=[\(matches)]")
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
            print("FIRST_LAUNCH windowOCR markers=[\(visual)]")
        } catch {
            print("FIRST_LAUNCH window OCR unavailable")
        }
    }
}
