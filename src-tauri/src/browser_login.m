#import <AppKit/AppKit.h>
#import <dispatch/dispatch.h>
#include <stdbool.h>

// NSURL receives a serialized URL validated by the native desktop policy.
// Keep the sign-in link in the app and LaunchServices, outside process arguments.
void a2acraft_open_browser_login(const char *address, bool useSafari, void (^finished)(int)) {
    @autoreleasepool {
        // Convert before returning to Rust. The queued blocks retain both the URL and completion.
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
        if (url == nil) { finished(0); return; }
        dispatch_async(dispatch_get_main_queue(), ^{
            NSWorkspace *workspace = [NSWorkspace sharedWorkspace];
            NSURL *browser = useSafari
                ? [workspace URLForApplicationWithBundleIdentifier:@"com.apple.Safari"]
                : [workspace URLForApplicationToOpenURL:url];
            if (browser == nil) { finished(0); return; }
            NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
            config.activates = YES;
            [workspace openURLs:@[url] withApplicationAtURL:browser configuration:config
              completionHandler:^(NSRunningApplication *app, NSError *error) {
                finished(app != nil && error == nil);
            }];
        });
    }
}
