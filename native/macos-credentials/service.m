#import "Protocol.h"
#import <Security/Security.h>

// This service has no network, arbitrary path, service-name or command API.
// Existing credentials stay in their original Keychain item. First access can
// require the user's normal consent; no ACL is rewritten by this code.
@interface KVService : NSObject <NSXPCListenerDelegate, KVCredentials>
@end
@implementation KVService
- (BOOL)listener:(NSXPCListener *)listener shouldAcceptNewConnection:(NSXPCConnection *)connection {
    if (@available(macOS 13.0, *)) {
        if (connection.effectiveUserIdentifier != geteuid()) return NO;
        [connection setCodeSigningRequirement:KVRequirement(KV_CLIENT_ID)];
        connection.exportedInterface = [NSXPCInterface interfaceWithProtocol:@protocol(KVCredentials)];
        connection.exportedObject = self;
        [connection resume];
        return YES;
    }
    return NO;
}
- (void)request:(NSString *)operation account:(NSString *)account data:(NSData *)data
         reply:(void (^)(int32_t, NSData *))reply {
    if ([operation isEqualToString:@"ping"]) {
        reply(errSecSuccess, [@"credentials-v1" dataUsingEncoding:NSUTF8StringEncoding]);
        return;
    }
    NSCharacterSet *invalid = [[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet];
    if (account.length != 64 || [account rangeOfCharacterFromSet:invalid].location != NSNotFound || data.length > 64) {
        reply(errSecParam, [NSData data]); return;
    }
    SecKeychainRef keychain = NULL;
    OSStatus status = SecKeychainCopyDomainDefault(kSecPreferencesDomainUser, &keychain);
    if (status != errSecSuccess) { reply(status, [NSData data]); return; }
    const char *service = KV_KEYCHAIN_SERVICE.UTF8String;
    const char *accountBytes = account.UTF8String;
    SecKeychainItemRef item = NULL;
    if ([operation isEqualToString:@"read"] && data.length == 0) {
        UInt32 length = 0; void *bytes = NULL;
        status = SecKeychainFindGenericPassword(keychain, (UInt32)strlen(service), service,
            (UInt32)strlen(accountBytes), accountBytes, &length, &bytes, NULL);
        NSData *value = [NSData data];
        if (status == errSecSuccess) {
            if (length == 64 && bytes) value = [NSData dataWithBytes:bytes length:length];
            else status = errSecDecode;
        }
        if (bytes) SecKeychainItemFreeContent(NULL, bytes);
        CFRelease(keychain);
        reply(status, value); return;
    } else if (([operation isEqualToString:@"write"] && data.length == 64) ||
               ([operation isEqualToString:@"delete"] && data.length == 0)) {
        status = SecKeychainFindGenericPassword(keychain, (UInt32)strlen(service), service,
            (UInt32)strlen(accountBytes), accountBytes, NULL, NULL, &item);
        if ([operation isEqualToString:@"write"]) {
            if (status == errSecSuccess) status = SecKeychainItemModifyAttributesAndData(item, NULL, (UInt32)data.length, data.bytes);
            else if (status == errSecItemNotFound) status = SecKeychainAddGenericPassword(keychain,
                (UInt32)strlen(service), service, (UInt32)strlen(accountBytes), accountBytes,
                (UInt32)data.length, data.bytes, NULL);
        } else {
            if (status == errSecSuccess) status = SecKeychainItemDelete(item);
            else if (status == errSecItemNotFound) status = errSecSuccess;
        }
    } else status = errSecParam;
    if (item) CFRelease(item);
    CFRelease(keychain);
    reply(status, [NSData data]);
}
@end
int main(void) {
    @autoreleasepool {
        SecKeychainSetUserInteractionAllowed(true);
        KVService *service = [KVService new];
        NSXPCListener *listener = [NSXPCListener serviceListener];
        listener.delegate = service;
        [listener resume];
    }
    return 0;
}
