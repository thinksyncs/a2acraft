import XCTest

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
        let connect = button(labels: ["Connect", "Connect →"])
        let offline = button(labels: ["Open offline", "接続せずに開く"])
        let usable = NSPredicate(format: "exists == YES AND enabled == YES")
        let connectReady = XCTNSPredicateExpectation(predicate: usable, object: connect)
        let offlineReady = XCTNSPredicateExpectation(predicate: usable, object: offline)

        guard XCTWaiter.wait(for: [connectReady, offlineReady], timeout: 60) == .completed else {
            let diagnostics = testDirectory.appendingPathComponent("hosted-diagnostics")
            if FileManager.default.fileExists(atPath: diagnostics.path) {
                reportFirstLaunchFailure(app, connect: connect, offline: offline, directory: diagnostics)
            }
            XCTFail("Normal startup did not expose enabled Connect and Open offline buttons in the web view.")
            return
        }
    }

    @MainActor
    private func reportFirstLaunchFailure(_ app: XCUIApplication, connect: XCUIElement,
                                          offline: XCUIElement, directory: URL) {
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
                       "Open offline", "接続せずに開く", "Reconnect", "再接続", "準備中"]
        let matches = markers.filter { hierarchy.contains($0) }.joined(separator: " | ")
        print("FIRST_LAUNCH windows=\(app.windows.count) webViews=\(app.webViews.count) alerts=\(app.alerts.count) buttons=\(app.webViews.buttons.count) connect=\(status(connect)) offline=\(status(offline)) markers=[\(matches)]")
        let window = app.windows.firstMatch
        if window.exists, !window.frame.isEmpty {
            do {
                try window.screenshot().pngRepresentation.write(to: directory.appendingPathComponent("window.png"), options: .atomic)
            } catch {
                print("FIRST_LAUNCH window screenshot could not be saved")
            }
        }
    }
}
