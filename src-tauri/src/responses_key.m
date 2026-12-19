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

// Main-thread menu only. -1 failure, 0 cancelled, 1 saved, 2 removed.
int32_t a2acraft_responses_key_configure(uint8_t japanese) {
    @autoreleasepool {
        if (![NSThread isMainThread]) return -1;
        NSAlert *prompt = [[NSAlert alloc] init];
        prompt.messageText = japanese ? @"Responses API キー" : @"Responses API key";
        prompt.informativeText = japanese
            ? @"保存すると、このMacのキーチェーンにキーが登録されます。削除するとAPI送信が無効になります。"
            : @"Save stores this key in this Mac’s Keychain. Removing it disables Responses API requests.";
        [prompt addButtonWithTitle:japanese ? @"保存" : @"Save"];
        [prompt addButtonWithTitle:japanese ? @"キャンセル" : @"Cancel"];
        [prompt addButtonWithTitle:japanese ? @"保存したキーを削除" : @"Remove saved key"];
        NSSecureTextField *field = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0,0,320,24)];
        field.placeholderString = @"sk-...";
        prompt.accessoryView = field;
        prompt.window.initialFirstResponder = field;
        NSModalResponse choice = [prompt runModal];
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
