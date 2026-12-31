import AppKit
import ApplicationServices
import XCTest
import Vision

final class FirstLaunchTests: XCTestCase {
    private let exploreLabels = ["Explore the island", "島を歩く"]
    private let localModeLabels = ["Local mode · No AI fees", "ローカルモード · AI利用料なし"]
    private let settingsTitles = ["ChatGPT account", "ChatGPT アカウント接続"]
    private let settingsConnectLabels = ["settings-connect-btn", "Connect to Codex", "Codexに接続"]

    private func matchesFixtureLabels(_ names: [String]) -> NSPredicate {
        NSPredicate(format: "identifier IN %@ OR label IN %@ OR title IN %@ OR value IN %@", names, names, names, names)
    }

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

    // Read only the focused control's role and the range length. Direct AX access is
    // optional on hosted runners, while the actual typing and deletion are always tested.
    @MainActor
    private func focusedSelection(in appBundle: URL) -> (role: String, range: CFRange?) {
        func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
            var value: CFTypeRef?
            return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
        }
        guard let bundleID = Bundle(url: appBundle)?.bundleIdentifier,
              let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first(where: { $0.isActive }) else {
            return ("unavailable", nil)
        }
        let application = AXUIElementCreateApplication(running.processIdentifier)
        guard let raw = attribute(application, kAXFocusedUIElementAttribute),
              CFGetTypeID(raw) == AXUIElementGetTypeID() else { return ("unavailable", nil) }
        let focus = raw as! AXUIElement
        let role = attribute(focus, kAXRoleAttribute) as? String ?? "unknown"
        guard role == kAXTextAreaRole || role == kAXTextFieldRole,
              let selection = attribute(focus, kAXSelectedTextRangeAttribute),
              CFGetTypeID(selection) == AXValueGetTypeID() else { return (role, nil) }
        let value = selection as! AXValue
        var range = CFRange(location: 0, length: 0)
        guard AXValueGetType(value) == .cfRange, AXValueGetValue(value, .cfRange, &range) else { return (role, nil) }
        return (role, range)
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
    func testResponsesKeychainLifecycle() throws {
        continueAfterFailure = false
        let app = try launchFixture()
        defer { app.terminate() }

        let hasKey = "A key is saved in Keychain."
        let noKey = "There is no readable key in Keychain."
        let view = app.menuBars.menuBarItems["View"].firstMatch
        let responsesMenu = "Set Responses API Key…"
        let geminiMenu = "Set Gemini API Key…"
        let responsesEntry = app.secureTextFields["responses-key-entry"].firstMatch
        let geminiEntry = app.secureTextFields["gemini-key-entry"].firstMatch
        let save = app.buttons["Save"].firstMatch
        let cancel = app.buttons["Cancel"].firstMatch
        let remove = app.buttons["Remove saved key"].firstMatch

        func showKeyPrompt(_ menuTitle: String, entry: XCUIElement, status: String) {
            let menu = view.menuItems[menuTitle].firstMatch
            XCTAssertTrue(view.waitForExistence(timeout: 30))
            // While a previous save is being delivered, the menu can be closed.
            let deadline = Date().addingTimeInterval(20)
            repeat {
                view.click()
                XCTAssertTrue(menu.waitForExistence(timeout: 5))
                menu.click()
                if entry.waitForExistence(timeout: 2) { break }
            } while Date() < deadline
            XCTAssertTrue(entry.exists, "The native key prompt did not open for \(menuTitle).")
            XCTAssertTrue(app.staticTexts[status].firstMatch.exists, "Unexpected Keychain state for \(menuTitle).")
        }

        func saveSyntheticKey(_ entry: XCUIElement, prefix: String) {
            entry.click()
            entry.typeText(prefix + UUID().uuidString.lowercased())
            save.click()
            XCTAssertTrue(entry.waitForNonExistence(timeout: 5))
        }

        showKeyPrompt(responsesMenu, entry: responsesEntry, status: noKey)
        saveSyntheticKey(responsesEntry, prefix: "sk-fixture-")
        showKeyPrompt(geminiMenu, entry: geminiEntry, status: noKey)
        saveSyntheticKey(geminiEntry, prefix: "gemini-fixture-")

        showKeyPrompt(responsesMenu, entry: responsesEntry, status: hasKey)
        saveSyntheticKey(responsesEntry, prefix: "sk-fixture-")
        showKeyPrompt(geminiMenu, entry: geminiEntry, status: hasKey)
        saveSyntheticKey(geminiEntry, prefix: "gemini-fixture-")

        app.terminate()
        app.launch()
        showKeyPrompt(geminiMenu, entry: geminiEntry, status: hasKey)
        remove.click()
        XCTAssertTrue(geminiEntry.waitForNonExistence(timeout: 5))
        showKeyPrompt(responsesMenu, entry: responsesEntry, status: hasKey)
        remove.click()
        XCTAssertTrue(responsesEntry.waitForNonExistence(timeout: 5))

        app.terminate()
        app.launch()
        showKeyPrompt(responsesMenu, entry: responsesEntry, status: noKey)
        cancel.click()
        showKeyPrompt(geminiMenu, entry: geminiEntry, status: noKey)
        cancel.click()
        let composer = control(.textView, in: app, labels: ["Message", "メッセージ"])
        let localSend = control(.button, in: app, labels: ["Send on this device", "この端末で送信"])
        XCTAssertTrue(composer.waitForExistence(timeout: 30) && composer.isHittable)
        XCTAssertTrue(localSend.waitForExistence(timeout: 5), "Removing the key must preserve on-device chat.")
    }

    @MainActor
    func testSettingsOffersCloudConsent() throws {
        continueAfterFailure = false
        let log = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data().write(to: log, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: log) }
        let app = try launchFixture(protocolLog: log)
        defer { app.terminate() }
        let menu = control(.any, in: app, labels: ["Open all features"])
        XCTAssertTrue(menu.waitForExistence(timeout: 45) && menu.isHittable, "The chat did not expose its features menu.")
        guard let settings = openMenuSettingsButton(in: app, opener: menu) else { return }
        settings.click()
        let destination = app.descendants(matching: .any).matching(matchesFixtureLabels(settingsTitles)).firstMatch
        let connect = app.buttons.matching(matchesFixtureLabels(settingsConnectLabels)).firstMatch
        guard destination.waitForExistence(timeout: 10) else {
            reportConsentState(app, stage: "settings title", source: connect)
            XCTFail("Selecting Connection settings must expose the account settings title.")
            return
        }
        guard connect.waitForExistence(timeout: 10) else {
            reportConsentState(app, stage: "settings connection action", source: connect)
            XCTFail("Account settings must expose its Connect to Codex button.")
            return
        }
        let web = app.webViews.firstMatch
        let viewport = app.windows.firstMatch.frame.intersection(web.frame)
        let bounds = connect.frame
        if !viewport.isEmpty, !bounds.isEmpty, !viewport.intersects(bounds) {
            web.scroll(byDeltaX: 0, deltaY: viewport.midY - bounds.midY)
        }
        let usable = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES")
        let ready = XCTNSPredicateExpectation(predicate: usable, object: connect)
        guard XCTWaiter.wait(for: [ready], timeout: 10) == .completed else {
            reportConsentState(app, stage: "settings readiness", source: connect)
            XCTFail("Connect to Codex was not enabled and hittable.")
            return
        }
        connect.click()
        guard let consent = waitForConsent(app, stage: "settings", source: connect) else { return }
        XCTAssertEqual(app.dialogs.count, 0, "Settings must present its cloud choice inline.")
        consent.cancel.click()
        let settingsReady = XCTNSPredicateExpectation(predicate: usable, object: connect)
        guard XCTWaiter.wait(for: [settingsReady], timeout: 10) == .completed else {
            reportConsentState(app, stage: "settings after cancel", source: connect)
            XCTFail("Cancelling cloud access did not restore the actionable Connect to Codex control.")
            return
        }
        let localMode = app.descendants(matching: .any).matching(matchesFixtureLabels(localModeLabels)).firstMatch
        XCTAssertTrue(localMode.waitForExistence(timeout: 5), "Cancelling cloud access must preserve local mode.")
        XCTAssertEqual(app.state, .runningForeground)
        XCTAssertFalse(consent.accept.exists || consent.cancel.exists)
        XCTAssertFalse(control(.link, in: app, labels: ["Reopen browser"], arrow: "↗").exists)
        let protocolLog = try Data(contentsOf: log)
        XCTAssertTrue(protocolLog.isEmpty, "Cancelling cloud access must leave the fixture app-server unused.")
        print("CLOUD_CONSENT cancellation=accessibility")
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
        guard let consent = waitForConsent(app, stage: "chat", source: chatLogin) else { return }
        let beforeConsent = try Data(contentsOf: log)
        XCTAssertTrue(beforeConsent.isEmpty, "The Codex CLI started before the user enabled cloud execution.")
        consent.accept.click()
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
    private func openMenuSettingsButton(in app: XCUIApplication, opener: XCUIElement) -> XCUIElement? {
        let settings = NSPredicate(format: "identifier == %@ OR label == %@ OR title == %@ OR identifier == %@",
                                   "workspace-menu-settings", "Connection settings", "Connection settings", "Connection settings")
        let close = NSPredicate(format: "identifier == %@ OR label == %@ OR title == %@", "workspace-menu-close", "Close", "Close")
        let title = NSPredicate(format: "identifier == %@ OR label == %@ OR title == %@ OR value == %@",
                                "workspace-menu-title", "What would you like to do?", "What would you like to do?", "What would you like to do?")
        let appClose = app.buttons.matching(close)
        let appButtons = app.buttons.matching(settings)
        let settingsAlreadyVisible = appButtons.allElementsBoundByIndex.contains { $0.isEnabled && $0.isHittable }
        opener.click()
        let deadline = Date(timeIntervalSinceNow: 12)
        repeat {
            let visible = appButtons.allElementsBoundByIndex.filter { $0.isEnabled && $0.isHittable }
            let identified = visible.filter { $0.identifier == "workspace-menu-settings" }
            if identified.count == 1 { return identified[0] }
            // Without a DOM identifier, require a single newly exposed actionable Settings button.
            if !settingsAlreadyVisible && visible.count == 1 { return visible[0] }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
        } while Date() < deadline

        let web = app.webViews.firstMatch
        let window = app.windows.firstMatch
        func states(_ query: XCUIElementQuery) -> String {
            let matches = query.allElementsBoundByIndex.prefix(3)
            return matches.map { "type=\($0.elementType.rawValue),enabled=\($0.isEnabled),hittable=\($0.isHittable),frame=\($0.frame)" }.joined(separator: " | ")
        }
        let appAny = app.descendants(matching: .any)
        let webAny = web.descendants(matching: .any)
        print("SETTINGS_MENU sourceExists=\(opener.exists) sourceHittable=\(opener.exists && opener.isHittable) window=\(window.frame) web=\(web.frame)")
        if opener.exists { print("SETTINGS_MENU sourceFrame=\(opener.frame) sourceType=\(opener.elementType.rawValue)") }
        print("SETTINGS_MENU app title=[\(states(appAny.matching(title)))] closeButtons=[\(states(appClose))] closeAny=[\(states(appAny.matching(close)))]")
        print("SETTINGS_MENU app settingsButtons=[\(states(appButtons))] settingsAny=[\(states(appAny.matching(settings)))]")
        print("SETTINGS_MENU web title=[\(states(webAny.matching(title)))] closeButtons=[\(states(web.buttons.matching(close)))] closeAny=[\(states(webAny.matching(close)))]")
        print("SETTINGS_MENU web settingsButtons=[\(states(web.buttons.matching(settings)))] settingsAny=[\(states(webAny.matching(settings)))]")
        reportNavigationOCR(app, stage: "SETTINGS_MENU", markers: ["What would you like to do?", "Close", "Connection settings"])
        XCTFail("The open features menu did not expose a unique actionable Connection settings button.")
        return nil
    }

    @MainActor
    private func reportNavigationOCR(_ app: XCUIApplication, stage: String, markers: [String]) {
        let window = app.windows.firstMatch
        guard app.state == .runningForeground, window.exists, !window.frame.isEmpty else { return }
        // Emit only known fixture labels. Never use screen text to select or activate a control.
        let recognition = VNRecognizeTextRequest()
        recognition.recognitionLevel = .accurate
        recognition.recognitionLanguages = ["en-US", "ja-JP"]
        do {
            try VNImageRequestHandler(data: window.screenshot().pngRepresentation, options: [:]).perform([recognition])
            let lines = (recognition.results ?? []).compactMap { observation -> (String, CGRect)? in
                guard let candidate = observation.topCandidates(1).first else { return nil }
                return (normalizedFixtureText(candidate.string), observation.boundingBox)
            }
            let fullText = lines.map { $0.0 }.joined()
            for marker in markers {
                let token = normalizedFixtureText(marker)
                guard fullText.contains(token) else { continue }
                // Distinguish an action on its own line from a phrase inside the account description.
                let hits = lines.filter { $0.0.contains(token) }.prefix(3).map { text, box in
                    let kind = text == token ? "exact" : "fragment"
                    return "\(kind)@\(Int(box.midX * 100)),\(Int((1 - box.midY) * 100))"
                }
                let locations = hits.isEmpty ? "wrapped" : hits.joined(separator: " | ")
                print("\(stage) windowOCR marker=\(marker) lineCentersPercent=[\(locations)]")
            }
        } catch {
            print("\(stage) window OCR unavailable")
        }
    }

    private func normalizedFixtureText(_ value: String) -> String {
        value.lowercased().filter { !$0.isWhitespace }
    }

    @MainActor
    private func reportSettingsSnapshot(_ app: XCUIApplication) {
        let elements = app.descendants(matching: .any)
        let local = app.staticTexts[localModeLabels[0]].exists
        let localPredicate = elements.matching(matchesFixtureLabels(localModeLabels)).firstMatch.exists
        // Both the heading and its labelled region can legitimately match the same title.
        let title = elements.matching(identifier: settingsTitles[0]).firstMatch.exists
        let titlePredicate = elements.matching(matchesFixtureLabels(settingsTitles)).firstMatch.exists
        let buttonByName = app.buttons["Connect to Codex"].exists
        let buttonByID = app.buttons["settings-connect-btn"].exists
        let buttonPredicate = app.buttons.matching(matchesFixtureLabels(settingsConnectLabels)).firstMatch.exists
        print("SETTINGS_QUERY localNamed=\(local) localPredicate=\(localPredicate) titleNamed=\(title) titlePredicate=\(titlePredicate) buttonNamed=\(buttonByName) buttonID=\(buttonByID) buttonPredicate=\(buttonPredicate)")

        // Inspect a single snapshot. Only fixed fixture markers and structural metadata leave this function.
        let markers = ["local": localModeLabels, "title": settingsTitles, "connect": settingsConnectLabels,
                       "accountCard": ["Codex App Server"], "readiness": ["codex-readiness-btn", "Check chat and file work"],
                       "nav": ["town-navigation-title", "Town and party"], "signIn": ["Sign in with ChatGPT"],
                       "menu": ["workspace-menu-title", "What would you like to do?"], "composer": ["prompt", "Message"],
                       "cancel": ["inline-cloud-choice-cancel", "Cancel"], "enable": ["inline-cloud-choice-accept", "Enable Codex"]]
        let window = app.windows.firstMatch
        guard app.state == .runningForeground, window.exists, let snapshot = try? window.snapshot() else {
            print("SETTINGS_AX window snapshot unavailable")
            return
        }
        let limit = 256
        var queue: [(any XCUIElementSnapshot, Int)] = [(snapshot, 0)]
        var counts: [UInt: Int] = [:], hits: [String: [String]] = [:]
        var omitted = false, index = 0, deepest = 0
        while index < queue.count {
            let (node, depth) = queue[index]
            index += 1
            deepest = max(deepest, depth)
            let role = UInt(node.elementType.rawValue)
            counts[role, default: 0] += 1
            let attributes = [("id", node.identifier), ("label", node.label), ("title", node.title),
                              ("value", node.elementType == .staticText ? (node.value as? String ?? "") : "")]
            for (name, labels) in markers where (hits[name]?.count ?? 0) < 3 {
                let fields = attributes.compactMap { field, text -> String? in
                    guard !text.isEmpty else { return nil }
                    if labels.contains(text) { return field }
                    if labels.contains(where: { normalizedFixtureText(text).contains(normalizedFixtureText($0)) }) {
                        return "\(field)~"
                    }
                    return nil
                }
                if !fields.isEmpty {
                    hits[name, default: []].append("role=\(role) depth=\(depth) fields=\(fields.joined(separator: ",")) frame=\(node.frame)")
                }
            }
            let remaining = limit - queue.count
            let children = node.children
            if children.count > remaining { omitted = true }
            queue.append(contentsOf: children.prefix(remaining).map { ($0, depth + 1) })
        }
        let roles = counts.keys.sorted().map { "\($0)=\(counts[$0] ?? 0)" }.joined(separator: ",")
        print("SETTINGS_AX nodes=\(index) maxDepth=\(deepest) truncated=\(omitted) roleCounts=[\(roles)]")
        for name in markers.keys.sorted() {
            print("SETTINGS_AX \(name)=[\((hits[name] ?? []).joined(separator: " | "))]")
        }
    }

    @MainActor
    private func waitForConsent(_ app: XCUIApplication, stage: String, source: XCUIElement)
        -> (accept: XCUIElement, cancel: XCUIElement)? {
        let accept = app.buttons["Enable Codex"], cancel = app.buttons["Cancel"]
        let usable = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES")
        let acceptReady = XCTNSPredicateExpectation(predicate: usable, object: accept)
        let cancelReady = XCTNSPredicateExpectation(predicate: usable, object: cancel)
        guard XCTWaiter.wait(for: [acceptReady, cancelReady], timeout: 12) == .completed else {
            reportConsentState(app, stage: stage, source: source)
            XCTFail("The \(stage) sign-in action did not expose actionable Enable Codex and Cancel buttons.")
            return nil
        }
        return (accept, cancel)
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
        if stage.hasPrefix("settings") {
            reportSettingsSnapshot(app)
            reportNavigationOCR(app, stage: "CLOUD_CONSENT", markers: ["Sign in with ChatGPT", "What would you like to do?",
                "ChatGPT account", "Codex App Server", "Connect to Codex", "Check chat and file work", "Enable Codex", "Cancel"])
        }
        print("CLOUD_CONSENT acceptApp=\(state(app.buttons["Enable Codex"])) acceptWeb=\(state(web.buttons["Enable Codex"])) cancel=\(state(app.buttons["Cancel"])) dialogs=\(app.dialogs.count)")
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
        let hostedDiagnostics = FileManager.default.fileExists(atPath: testDirectory.appendingPathComponent("hosted-diagnostics").path)
        func require(_ condition: Bool, _ stage: String, _ failure: String,
                     file: StaticString = #filePath, line: UInt = #line) -> Bool {
            if condition { return true }
            if hostedDiagnostics { reportFirstLaunchFailure(app, stage: stage, composer: composer, localSend: localSend) }
            XCTFail(failure, file: file, line: line)
            return false
        }
        let usable = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES")
        let composerReady = XCTNSPredicateExpectation(predicate: usable, object: composer)
        let sendVisible = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == YES"), object: localSend)
        guard require(XCTWaiter.wait(for: [composerReady, sendVisible], timeout: 60) == .completed,
                      "localWorkChat", "The fresh app did not open a writable local work chat.") else { return }
        let transcripts = app.webViews.descendants(matching: .any).matching(
            NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@ OR label ENDSWITH %@ OR title ENDSWITH %@",
                        "Conversation history for ", "Conversation history for ", "の会話履歴", "の会話履歴")
        )
        XCTAssertEqual(transcripts.count, 1, "The fresh chat should display one conversation history.")
        // Some WebKit versions expose the placeholder as the AX value of an empty textarea.
        let initialValue = (composer.value as? String) ?? ""
        guard require(initialValue.isEmpty || initialValue == composer.placeholderValue,
                      "emptyStarter", "The initial personal chat already contained a draft.") else { return }
        let emptyComposer = NSPredicate(format: "exists == YES AND enabled == YES AND hittable == YES AND (value == nil OR value == '' OR value == %@)", initialValue)
        let draft = "Local draft"
        composer.click()
        composer.typeText(draft)
        let fullDraft = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", draft), object: composer)
        XCTAssertEqual(XCTWaiter.wait(for: [fullDraft], timeout: 10), .completed,
                       "The composer did not retain the complete typed draft.")
        let sample = control(.button, in: app, labels: ["Visit the sample village", "サンプルの村へ"], arrow: "→")
        guard require(sample.waitForExistence(timeout: 10) && sample.isHittable,
                      "chatSampleAction", "The empty starter chat did not offer the sample village.") else { return }
        sample.click()
        let backToChat = control(.link, in: app, labels: ["Return to my chat", "自分の会話に戻る"])
        guard require(backToChat.waitForExistence(timeout: 60) && backToChat.isHittable,
                      "sampleFromChat", "The sample did not expose a return to the personal chat.") else { return }
        backToChat.click()
        let draftRestored = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", draft), object: composer)
        guard require(XCTWaiter.wait(for: [draftRestored], timeout: 60) == .completed,
                      "returnToChat", "Returning from the sample did not restore the personal draft.") else { return }
        // Click the text line itself, using the accessible textarea's current screen geometry.
        composer.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.5)).click()
        if hostedDiagnostics {
            let focus = focusedSelection(in: bundle)
            print("DRAFT_EDIT focusedRole=\(focus.role) start=\(focus.range?.location ?? -1) length=\(focus.range?.length ?? -1)")
        }
        app.typeText("!")
        let typed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", "!"), object: composer)
        guard require(XCTWaiter.wait(for: [typed], timeout: 10) == .completed,
                      "editRestoredDraft", "Typing in the focused app did not edit the restored draft.") else { return }
        let edited = composer.value as? String ?? ""
        guard require(edited.count == draft.count + 1 && edited.replacingOccurrences(of: "!", with: "") == draft,
                      "editRestoredDraft", "Typing replaced some of the restored draft.") else { return }
        app.typeKey("a", modifierFlags: .command)
        let selection = focusedSelection(in: bundle)
        if hostedDiagnostics {
            print("DRAFT_SELECT focusedRole=\(selection.role) start=\(selection.range?.location ?? -1) length=\(selection.range?.length ?? -1) expected=\(edited.utf16.count)")
        }
        if let range = selection.range {
            guard require(range.location == 0 && range.length == edited.utf16.count,
                          "selectRestoredDraft", "Select All did not select the complete edited draft.") else { return }
        }
        app.typeKey(XCUIKeyboardKey.delete.rawValue, modifierFlags: [])
        let cleared = XCTNSPredicateExpectation(predicate: emptyComposer, object: composer)
        guard require(XCTWaiter.wait(for: [cleared], timeout: 10) == .completed,
                      "clearDraft", "Deleting the restored draft did not leave an empty editable chat on screen.") else { return }

        let mapLabels = ["workspace-map-tab", "Town map", "街マップ"]
        let mapControls = app.descendants(matching: .any).matching(matchesFixtureLabels(mapLabels))
        var map: XCUIElement?
        let deadline = Date(timeIntervalSinceNow: 10)
        repeat {
            let visible = mapControls.allElementsBoundByIndex.filter { $0.elementType != .staticText && $0.isEnabled && $0.isHittable }
            map = visible.first(where: { $0.identifier == "workspace-map-tab" }) ?? visible.first
            if map == nil { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2)) }
        } while map == nil && Date() < deadline
        guard let map else {
            let webMatches = app.webViews.descendants(matching: .any).matching(matchesFixtureLabels(mapLabels))
            print("CHAT_MAP appMatches=\(mapControls.count) webMatches=\(webMatches.count) webViews=\(app.webViews.count)")
            _ = require(false, "chatMapAction", "The returned chat did not expose an actionable Town map tab.")
            return
        }
        map.click()
        let explore = control(.button, in: app, labels: exploreLabels)
        guard require(explore.waitForExistence(timeout: 15) && explore.isHittable,
                      "personalVillage", "The map tab did not open the usable village."),
              require(sample.exists && sample.isHittable, "villageSampleAction", "The empty village did not offer the populated sample.") else { return }
        sample.click()
        let backToVillage = control(.link, in: app, labels: ["Return to my village", "自分の村に戻る"])
        guard require(backToVillage.waitForExistence(timeout: 60) && backToVillage.isHittable,
                      "sampleFromVillage", "The sample did not expose a return to the personal village.") else { return }
        backToVillage.click()
        guard require(explore.waitForExistence(timeout: 60) && explore.isHittable,
                      "returnToVillage", "Returning from the sample should reopen the personal village."),
              require(localModeIndicator(in: app).exists, "localVillage", "Visiting the village must preserve local mode.") else { return }
        explore.click()
        guard require(!explore.exists, "exploreVillage", "The village did not respond to Explore the island.") else { return }
        let chat = control(.button, in: app, labels: ["town-nav-chat", "Chat", "会話"])
        guard require(chat.waitForExistence(timeout: 10) && chat.isHittable,
                      "villageChatAction", "The personal village did not expose the chat navigation button.") else { return }
        chat.click()
        let stillEmpty = XCTNSPredicateExpectation(predicate: emptyComposer, object: composer)
        _ = require(XCTWaiter.wait(for: [stillEmpty], timeout: 15) == .completed,
                    "personalDraft", "The deleted draft reappeared after the village sample round trip.")
    }

    @MainActor
    private func reportFirstLaunchFailure(_ app: XCUIApplication, stage: String, composer: XCUIElement, localSend: XCUIElement) {
        print("FIRST_LAUNCH stage=\(stage) appState=\(app.state.rawValue)")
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
                       "Visit the sample village", "サンプルの村へ", "Return to my chat", "自分の会話に戻る",
                       "Return to my village", "自分の村に戻る", "Welcome your first resident", "最初の村人を迎える",
                       "Open all features", "すべての機能", "Chat 1", "チャット 1", "Local draft",
                       "LaunchRequested", "BootstrapNavigation", "BootstrapLoaded",
                       "AppNavigation", "AppDocumentLoaded", "RendererReady"] + localModeLabels + exploreLabels
        let matches = markers.filter { hierarchy.contains($0) }.joined(separator: " | ")
        print("FIRST_LAUNCH windows=\(app.windows.count) webViews=\(app.webViews.count) alerts=\(app.alerts.count) buttons=\(app.webViews.buttons.count) composer=\(status(composer)) localSend=\(status(localSend)) markers=[\(matches)]")
        let window = app.windows.firstMatch
        guard window.exists, !window.frame.isEmpty else { return }
        print("FIRST_LAUNCH window=\(window.frame) web=\(app.webViews.firstMatch.exists ? app.webViews.firstMatch.frame : .zero) composerFrame=\(composer.exists ? composer.frame : .zero)")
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
