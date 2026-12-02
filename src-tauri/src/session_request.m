#import <WebKit/WebKit.h>
#include <stdbool.h>

// Start a main-frame HTTP exchange. The proof never enters a URL or a JavaScript context.
bool a2acraft_request_session(void *view, const char *address, const char *proof) {
    WKWebView *webView = (__bridge WKWebView *)view;
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPMethod = @"POST";
    request.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    [request setValue:[NSString stringWithUTF8String:proof] forHTTPHeaderField:@"X-A2ACraft-Launch-Proof"];
    return [webView loadRequest:request] != nil;
}
