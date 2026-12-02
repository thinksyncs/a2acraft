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

        XCTAssertEqual(XCTWaiter.wait(for: [connectReady, offlineReady], timeout: 60), .completed,
                       "Normal startup did not expose enabled Connect and Open offline buttons in the web view.")
    }
}
