#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdbool.h>

bool a2acraft_prefers_japanese(void) {
    @autoreleasepool {
        return [NSLocale.preferredLanguages.firstObject hasPrefix:@"ja"];
    }
}

// The first WebKit frame and the single-use loopback handshake can both be
// empty. Keep this view independent of the web content until the app paints.
@interface A2ACraftStartupCover : NSView
@property(nonatomic, strong) NSImage *landscape;
@property(nonatomic, strong) NSTextField *status;
@end

@implementation A2ACraftStartupCover
- (instancetype)initWithFrame:(NSRect)frame {
    self = [super initWithFrame:frame];
    if (!self) return nil;
    self.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    NSURL *image = [NSBundle.mainBundle.resourceURL
        URLByAppendingPathComponent:@"backend/public/assets/arrival-landscape.png"];
    if (image) _landscape = [[NSImage alloc] initWithContentsOfURL:image];

    NSTextField *title = [NSTextField labelWithString:@"A2ACraft"];
    title.font = [NSFont fontWithName:@"Baskerville" size:86] ?: [NSFont systemFontOfSize:82];
    title.textColor = [NSColor colorWithSRGBRed:0.98 green:0.94 blue:0.85 alpha:1];
    title.translatesAutoresizingMaskIntoConstraints = NO;
    [self addSubview:title];

    _status = [NSTextField labelWithString:@""];
    _status.font = [NSFont systemFontOfSize:16 weight:NSFontWeightMedium];
    _status.textColor = title.textColor;
    _status.translatesAutoresizingMaskIntoConstraints = NO;
    [self addSubview:_status];

    NSProgressIndicator *indicator = [NSProgressIndicator new];
    indicator.style = NSProgressIndicatorStyleSpinning;
    indicator.controlSize = NSControlSizeSmall;
    indicator.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    indicator.translatesAutoresizingMaskIntoConstraints = NO;
    [self addSubview:indicator];
    [NSLayoutConstraint activateConstraints:@[
        [title.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:70],
        [title.centerYAnchor constraintEqualToAnchor:self.centerYAnchor constant:-24],
        [indicator.leadingAnchor constraintEqualToAnchor:title.leadingAnchor constant:4],
        [indicator.centerYAnchor constraintEqualToAnchor:_status.centerYAnchor],
        [_status.leadingAnchor constraintEqualToAnchor:indicator.trailingAnchor constant:10],
        [_status.topAnchor constraintEqualToAnchor:title.bottomAnchor constant:8],
    ]];
    [indicator startAnimation:nil];
    return self;
}

- (void)drawRect:(NSRect)dirtyRect {
    NSRect bounds = self.bounds;
    NSColor *ink = [NSColor colorWithSRGBRed:0.06 green:0.13 blue:0.12 alpha:1];
    [ink setFill];
    NSRectFill(bounds);
    NSSize size = self.landscape.size;
    if (size.width > 0 && size.height > 0) {
        CGFloat scale = MAX(NSWidth(bounds) / size.width, NSHeight(bounds) / size.height);
        NSRect rect = NSMakeRect((NSWidth(bounds) - scale * size.width) * .64,
                                 (NSHeight(bounds) - scale * size.height) * .5,
                                 scale * size.width, scale * size.height);
        [self.landscape drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
                          fraction:1 respectFlipped:YES hints:@{NSImageHintInterpolation: @(NSImageInterpolationNone)}];
        NSGradient *shade = [[NSGradient alloc] initWithStartingColor:ink
            endingColor:[ink colorWithAlphaComponent:0.05]];
        [shade drawInRect:bounds angle:0];
    }
}
@end

// Called on the main thread by Tauri's with_webview. Never inspect other windows.
bool a2acraft_startup_cover(void *view, const char *status) {
    WKWebView *webView = (__bridge WKWebView *)view;
    NSView *content = webView.window.contentView;
    if (!content) return false;
    A2ACraftStartupCover *cover = nil;
    for (NSView *child in content.subviews) {
        if ([child isKindOfClass:A2ACraftStartupCover.class]) {
            cover = (A2ACraftStartupCover *)child;
            break;
        }
    }
    if (!status) {
        [cover removeFromSuperview];
        return true;
    }
    if (!cover) {
        cover = [[A2ACraftStartupCover alloc] initWithFrame:content.bounds];
        [content addSubview:cover positioned:NSWindowAbove relativeTo:nil];
    }
    cover.status.stringValue = [NSString stringWithUTF8String:status];
    return true;
}
