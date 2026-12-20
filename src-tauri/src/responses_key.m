#import <AppKit/AppKit.h>
#import <Security/Security.h>
#include <stdint.h>
#include <string.h>

static NSDictionary *credentialQuery(void) {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
             (__bridge id)kSecAttrService:@"com.thinksyncs.chatui.tauri.responses",
             (__bridge id)kSecAttrAccount:@"openai-api"};
}

static BOOL validKey(NSData *data) {
    if (data.length < 8 || data.length > 1024) return NO;
    const unsigned char *bytes = data.bytes;
    if (memcmp(bytes, "sk-", 3) != 0) return NO;
    for (NSUInteger i=0; i<data.length; i++) {
        if (bytes[i] < 33 || bytes[i] > 126) return NO;
    }
    return YES;
}

// Returns byte count; zero means missing, inaccessible or malformed.
size_t a2acraft_responses_key_read(uint8_t *out, size_t capacity) {
    @autoreleasepool {
        NSMutableDictionary *query = [credentialQuery() mutableCopy];
        query[(__bridge id)kSecReturnData] = @YES;
        query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
        query[(__bridge id)kSecUseAuthenticationUI] = (__bridge id)kSecUseAuthenticationUIFail;
        CFTypeRef found = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &found);
        id value = CFBridgingRelease(found);
        if (status != errSecSuccess || ![value isKindOfClass:[NSData class]] ||
            !validKey(value) || [value length] > capacity) return 0;
        memcpy(out, [value bytes], [value length]);
        return [value length];
    }
}

// Only called after the user has explicitly chosen Import. Never update/delete the
// original item or replace an existing A2ACraft item (including a racing add).
static int32_t importCraftCredential(void) {
    NSMutableDictionary *destination = [credentialQuery() mutableCopy];
    destination[(__bridge id)kSecUseAuthenticationUI] = (__bridge id)kSecUseAuthenticationUIFail;
    OSStatus existing = SecItemCopyMatching((__bridge CFDictionaryRef)destination, NULL);
    if (existing == errSecSuccess) return -2;
    if (existing != errSecItemNotFound) return -1;

    NSMutableDictionary *source = [@{
        (__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:@"craft-openai-api",
        (__bridge id)kSecAttrAccount:@"craft",
        (__bridge id)kSecReturnData:@YES,
        (__bridge id)kSecMatchLimit:(__bridge id)kSecMatchLimitOne
    } mutableCopy];
    // Leave authentication UI enabled so macOS may ask before allowing the read.
    CFTypeRef found = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)source, &found);
    id value = CFBridgingRelease(found);
    if (status != errSecSuccess || ![value isKindOfClass:[NSData class]] || !validKey(value)) return -3;
    NSMutableDictionary *item = [credentialQuery() mutableCopy];
    item[(__bridge id)kSecValueData] = value;
    status = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
    if (status == errSecDuplicateItem) return -2;
    return status == errSecSuccess ? 1 : -1;
}

// Main-thread menu only. -1 failure, -2 destination exists, -3 source unavailable,
// 0 cancelled, 1 saved (or imported), 2 removed.
int32_t a2acraft_responses_key_configure(uint8_t japanese) {
    @autoreleasepool {
        if (![NSThread isMainThread]) return -1;
        NSAlert *prompt = [[NSAlert alloc] init];
        prompt.messageText = japanese ? @"Responses API キー" : @"Responses API key";
        uint8_t saved[1024];
        BOOL hasSavedKey = a2acraft_responses_key_read(saved, sizeof saved) != 0;
        memset_s(saved, sizeof saved, 0, sizeof saved);
        if (hasSavedKey) {
            prompt.informativeText = japanese ? @"キーチェーンにキーが保存されています。" : @"A key is saved in Keychain.";
        } else {
            prompt.informativeText = japanese ? @"キーチェーンから読み取れるキーがありません。" : @"There is no readable key in Keychain.";
        }
        [prompt addButtonWithTitle:japanese ? @"保存" : @"Save"];
        [prompt addButtonWithTitle:japanese ? @"キャンセル" : @"Cancel"];
        [prompt addButtonWithTitle:japanese ? @"保存したキーを削除" : @"Remove saved key"];
        [prompt addButtonWithTitle:japanese ? @"保存済みのcraftキーを取り込む" : @"Import Saved craft Key"];
        NSSecureTextField *field = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0,0,320,24)];
        field.placeholderString = @"sk-...";
        field.accessibilityIdentifier = @"responses-key-entry";
        prompt.accessoryView = field;
        prompt.window.initialFirstResponder = field;
        NSModalResponse choice = [prompt runModal];
        if (choice == NSAlertFirstButtonReturn + 3) {
            field.stringValue = @"";
            return importCraftCredential();
        }
        if (choice == NSAlertThirdButtonReturn) {
            field.stringValue = @"";
            OSStatus status = SecItemDelete((__bridge CFDictionaryRef)credentialQuery());
            return status == errSecSuccess || status == errSecItemNotFound ? 2 : -1;
        }
        if (choice != NSAlertFirstButtonReturn) return 0;
        NSData *key = [field.stringValue dataUsingEncoding:NSUTF8StringEncoding];
        field.stringValue = @"";
        if (!validKey(key)) return -1;
        NSDictionary *data = @{(__bridge id)kSecValueData:key};
        OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)credentialQuery(), (__bridge CFDictionaryRef)data);
        if (status == errSecItemNotFound) {
            NSMutableDictionary *item = [credentialQuery() mutableCopy];
            [item addEntriesFromDictionary:data];
            status = SecItemAdd((__bridge CFDictionaryRef)item,NULL);
        }
        return status == errSecSuccess ? 1 : -1;
    }
}
