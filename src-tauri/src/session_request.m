#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdbool.h>

// Start a main-frame HTTP exchange. The proof never enters a URL or a JavaScript context.
bool a2acraft_request_session(void *view, const char *address, const char *proof) {
    WKWebView *webView = (__bridge WKWebView *)view;
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    // A top-level GET keeps WebKit from adding the splash document's opaque
    // Origin. The sidecar requires the one-time header before setting a cookie.
    request.HTTPMethod = @"GET";
    request.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    [request setValue:[NSString stringWithUTF8String:proof] forHTTPHeaderField:@"X-A2ACraft-Launch-Proof"];
    return [webView loadRequest:request] != nil;
}

bool a2acraft_focus_returned_chat(void *view, const char *expectedURL) {
    WKWebView *webView = (__bridge WKWebView *)view;
    NSWindow *window = webView.window;
    if (![webView.URL.absoluteString isEqualToString:[NSString stringWithUTF8String:expectedURL]]
        || !NSApp.isActive || !window.isKeyWindow || !window.isVisible || window.isMiniaturized
        || window.attachedSheet || NSApp.modalWindow) {
        return false;
    }
    return [window makeFirstResponder:webView];
}
