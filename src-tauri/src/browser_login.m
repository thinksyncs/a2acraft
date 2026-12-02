#import <AppKit/AppKit.h>
#import <dispatch/dispatch.h>
#include <stdbool.h>

// NSURL receives a serialized URL validated by the native desktop policy.
// Keep the sign-in link in the app and LaunchServices, outside process arguments.
bool a2acraft_open_browser_login(const char *address) {
    @autoreleasepool {
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
        if (url == nil) return false;
        if ([NSThread isMainThread]) return [[NSWorkspace sharedWorkspace] openURL:url];
        __block BOOL opened = NO;
        dispatch_sync(dispatch_get_main_queue(), ^{
            opened = [[NSWorkspace sharedWorkspace] openURL:url];
        });
        return opened;
    }
}
